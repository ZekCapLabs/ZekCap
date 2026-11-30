import { execFileSync } from "child_process";
import { cpus, platform, arch, totalmem } from "os";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "fs";
import { resolve } from "path";
import { proveCreditAuthorizationV1, type ProvingPolicyParams } from "../sdk/prover/index.js";
import type { LocalBorrowerCredential } from "../apps/issuer/src/roster.js";

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return Math.round(sorted[idx]);
}

async function main() {
  const manifest = JSON.parse(readFileSync(resolve("deployments/testnet/manifest.json"), "utf8"));
  const circuitManifest = JSON.parse(readFileSync(resolve("circuits/artifacts/manifest.json"), "utf8"));
  const demoEvidence = JSON.parse(readFileSync(resolve("deployments/testnet/demo-evidence.json"), "utf8"));
  const cred = JSON.parse(
    readFileSync(resolve(".local/demo-borrower-credential.json"), "utf8")
  ) as LocalBorrowerCredential;

  const wasmSizes = {
    credentialRegistryBytes: statSync(resolve("target/wasm32v1-none/release/credential_registry.wasm")).size,
    policyRegistryBytes: statSync(resolve("target/wasm32v1-none/release/policy_registry.wasm")).size,
    zkVerifierBytes: statSync(resolve("target/wasm32v1-none/release/zk_verifier.wasm")).size,
    creditControllerBytes: statSync(resolve("target/wasm32v1-none/release/credit_controller.wasm")).size,
    lendingMarketBytes: statSync(resolve("target/wasm32v1-none/release/lending_market.wasm")).size,
  };

  // Real Node single-thread proving benchmark (1 warmup + 5 measured runs)
  const WASM_PATH = resolve("circuits/artifacts/credit_authorization.wasm");
  const ZKEY_PATH = resolve("circuits/artifacts/credit_authorization_final.zkey");
  const VKEY_PATH = resolve("circuits/artifacts/verification_key.json");
  const proveOpts = { wasm: WASM_PATH, zkey: ZKEY_PATH, vkey: VKEY_PATH, singleThread: true };
  const policyA: ProvingPolicyParams = {
    marketAddress: manifest.contracts.marketA.contractId,
    version: 1n,
    minIncome: 50_000_000_000n,
    maxDtiBps: 2000n,
    minAssets: 200_000_000_000n,
    collateralBps: 13000n,
    aprBps: 500n,
    durationSeconds: 7_776_000n,
    maxPrincipal: 100_000_000_000n,
  };
  const creditDomain = BigInt("0x" + manifest.domains.creditDomainHex);
  const borrowerAddr = execFileSync("stellar", ["keys", "address", "zekcap-borrower"], {
    encoding: "utf8",
  }).trim();
  const epoch = BigInt(demoEvidence.epoch);

  console.log("[benchmark] Running 1 warmup + 5 measured single-thread Groth16 proofs...");
  const warmup = await proveCreditAuthorizationV1(
    {
      credential: cred,
      creditDomain,
      borrowerAddress: borrowerAddr,
      policy: policyA,
      amount: 30_000_000_000n,
      nonce: 900_001n,
      epoch,
    },
    proveOpts
  );

  const timings: number[] = [];
  for (let i = 0; i < 5; i++) {
    const res = await proveCreditAuthorizationV1(
      {
        credential: cred,
        creditDomain,
        borrowerAddress: borrowerAddr,
        policy: policyA,
        amount: 30_000_000_000n,
        nonce: BigInt(900_100 + i),
        epoch,
      },
      proveOpts
    );
    timings.push(Math.round(res.provingTimeMs));
    console.log(`[benchmark] Run ${i + 1}/5: ${Math.round(res.provingTimeMs)} ms`);
  }
  const sortedTimings = [...timings].sort((a, b) => a - b);

  // Measure Soroban host unit test memory + CPU directly
  const verifierBudgetRaw = execFileSync(
    "cargo",
    ["test", "-p", "zk-verifier", "v1_verifier_accepts_real_credit_auth_proofs_and_reports_budget", "--", "--nocapture"],
    { encoding: "utf8" }
  );
  const marketBudgetRaw = execFileSync(
    "cargo",
    ["test", "-p", "lending-market", "executes_10_step_cross_market_sac_borrow_repay_and_policy_v2_upgrade", "--", "--nocapture"],
    { encoding: "utf8" }
  );

  const verMatch = verifierBudgetRaw.match(/CPU=(\d+),\s*MEM=(\d+)/);
  const mktMatch = marketBudgetRaw.match(/CPU=(\d+),\s*MEM=(\d+)/);

  const cpuInfo = cpus();
  const benchmarkData = {
    measuredAt: new Date().toISOString(),
    environment: {
      os: `${platform()} ${arch()}`,
      cpuModel: cpuInfo[0]?.model ?? "unknown",
      cpuCores: cpuInfo.length,
      ramGb: Math.round(totalmem() / (1024 * 1024 * 1024)),
      nodeVersion: process.version,
      rustcVersion: execFileSync("rustc", ["--version"], { encoding: "utf8" }).trim(),
      stellarCliVersion: execFileSync("stellar", ["--version"], { encoding: "utf8" }).split("\n")[0].trim(),
    },
    circuit: {
      name: circuitManifest.circuitName,
      merkleDepth: circuitManifest.merkleDepth,
      nonLinearConstraints: circuitManifest.nonLinearConstraints,
      publicInputs: circuitManifest.nPublic,
      artifactsBytes: {
        r1cs: circuitManifest.artifacts.r1cs?.bytes ?? 0,
        wasm: circuitManifest.artifacts.wasm.bytes,
        zkey: circuitManifest.artifacts.zkey.bytes,
        verificationKey: circuitManifest.artifacts.verificationKey.bytes,
      },
    },
    provingSingleThreadMs: {
      warmupMs: Math.round(warmup.provingTimeMs),
      runsMs: timings,
      minMs: sortedTimings[0],
      p50Ms: percentile(sortedTimings, 50),
      p95Ms: percentile(sortedTimings, 95),
      maxMs: sortedTimings[sortedTimings.length - 1],
    },
    wasmSizesBytes: wasmSizes,
    sorobanHostBudgets: {
      zkVerifierVerify: verMatch
        ? { cpuInsns: Number(verMatch[1]), memBytes: Number(verMatch[2]) }
        : null,
      fullCrossContractBorrowMarketA: mktMatch
        ? { cpuInsns: Number(mktMatch[1]), memBytes: Number(mktMatch[2]) }
        : null,
    },
    liveTestnetTransactions: {
      deployDurationMs: manifest.deployDurationMs,
      steps: demoEvidence.steps,
    },
  };

  mkdirSync(resolve("benchmarks"), { recursive: true });
  writeFileSync(resolve("benchmarks/latest.json"), JSON.stringify(benchmarkData, null, 2));
  console.log("[benchmark] Saved real measurements to benchmarks/latest.json");
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
