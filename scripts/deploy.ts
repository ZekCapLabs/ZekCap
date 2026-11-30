import { createHash } from "crypto";
import { execFileSync } from "child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import { resolve } from "path";
import { rpc as SorobanRpc } from "@stellar/stellar-sdk";
import {
  CIRCUIT_VERSION_V1_NUM,
  computeCreditDomain,
  hex32FromScalar,
  proofDomainFromCreditDomain,
} from "../sdk/credentials/codec.js";

const RPC_URL = "https://soroban-testnet.stellar.org";
const EXPECTED_PASSPHRASE = "Test SDF Network ; September 2015";
const isWin = process.platform === "win32";

function runCtg(args: string[]): string {
  const cmd = isWin ? "ctg.cmd" : "ctg";
  console.log(`\n> ctg ${args.join(" ")}`);
  const out = execFileSync(cmd, args, {
    encoding: "utf8",
    shell: isWin,
    stdio: ["ignore", "pipe", "pipe"],
  });
  console.log(out.trim());
  return out;
}

function stellar(args: string[]): string {
  return execFileSync("stellar", args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function tryStellar(args: string[]): { ok: boolean; out: string } {
  try {
    return {
      ok: true,
      out: execFileSync("stellar", args, {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      }).trim(),
    };
  } catch (err: unknown) {
    const e = err as { stdout?: string; stderr?: string };
    return { ok: false, out: `${e.stdout || ""}\n${e.stderr || ""}`.trim() };
  }
}

function sha256File(pathStr: string): string {
  return createHash("sha256").update(readFileSync(pathStr)).digest("hex");
}

async function main() {
  const cleanMode = process.argv.includes("--clean");
  const startAll = performance.now();

  const server = new SorobanRpc.Server(RPC_URL);
  const net = await server.getNetwork();
  if (net.passphrase !== EXPECTED_PASSPHRASE) {
    throw new Error(`Unexpected Testnet passphrase: ${net.passphrase}`);
  }

  if (cleanMode) {
    console.log("[clean-room] Resetting caatinga.artifacts.json for clean-room Testnet deployment...");
    writeFileSync(
      resolve("caatinga.artifacts.json"),
      JSON.stringify(
        {
          version: 2,
          project: "zekcap",
          networks: {
            testnet: {
              contracts: {},
              dependencyGraph: {},
            },
          },
        },
        null,
        2
      )
    );
  }

  runCtg(["build"]);
  runCtg(["deploy", "--network", "testnet", "--source", "zekcap-deployer"]);

  // If invoked with --upgrade on an existing deployment, upgrade changed contracts individually
  if (!cleanMode && process.argv.includes("--upgrade")) {
    for (const name of [
      "credentialRegistry",
      "policyRegistry",
      "zkVerifier",
      "creditController",
      "marketA",
      "marketB",
    ]) {
      runCtg([
        "upgrade",
        name,
        "--if-changed",
        "--no-build",
        "--network",
        "testnet",
        "--source",
        "zekcap-admin",
      ]);
    }
  }

  const ctgArtifacts = JSON.parse(readFileSync(resolve("caatinga.artifacts.json"), "utf8"));
  const contracts = ctgArtifacts?.networks?.testnet?.contracts;
  if (!contracts?.creditController?.contractId) {
    throw new Error("Missing creditController in caatinga.artifacts.json after deploy!");
  }
  const ctrlId: string = contracts.creditController.contractId;

  // Bind deterministic creditDomain + proofDomain (once, idempotently)
  const existingProofDom = tryStellar([
    "contract",
    "invoke",
    "--id",
    ctrlId,
    "--source-account",
    "zekcap-deployer",
    "--network",
    "testnet",
    "--",
    "get_proof_domain",
  ]);
  const creditDom = await computeCreditDomain(EXPECTED_PASSPHRASE, ctrlId);
  const proofDom = await proofDomainFromCreditDomain(creditDom, CIRCUIT_VERSION_V1_NUM);
  const creditDomHex = hex32FromScalar(creditDom);
  const proofDomHex = hex32FromScalar(proofDom);

  if (!existingProofDom.ok) {
    console.log(`[controller] Configuring canonical domains on ${ctrlId}...`);
    stellar([
      "contract",
      "invoke",
      "--id",
      ctrlId,
      "--source-account",
      "zekcap-admin",
      "--network",
      "testnet",
      "--send=yes",
      "--",
      "configure_domains",
      "--credit_domain",
      creditDomHex,
      "--proof_domain",
      proofDomHex,
    ]);
  } else {
    const onChainProofDom = JSON.parse(existingProofDom.out) as string;
    if (onChainProofDom !== proofDomHex) {
      throw new Error(`Controller proof_domain mismatch: on-chain=${onChainProofDom}, expected=${proofDomHex}`);
    }
    console.log(`[controller] Domains already bound cleanly (proofDomain=${proofDomHex.slice(0, 12)}...).`);
  }

  // Wire contract dependencies & roles via Caatinga
  runCtg(["wire", "--network", "testnet", "--source", "zekcap-admin"]);

  // Generate fresh TypeScript bindings into sdk/bindings
  runCtg(["generate", "--network", "testnet"]);

  // Strict status & smoke verification
  const statusOut = runCtg(["status", "--network", "testnet", "--strict"]);
  runCtg(["smoke", "--network", "testnet", "--source", "zekcap-deployer"]);

  const assetInfo = existsSync(resolve("deployments/testnet/asset.json"))
    ? JSON.parse(readFileSync(resolve("deployments/testnet/asset.json"), "utf8"))
    : {};
  const circuitManifest = JSON.parse(
    readFileSync(resolve("circuits/artifacts/manifest.json"), "utf8")
  );

  const deploymentManifest = {
    network: "testnet",
    networkPassphrase: EXPECTED_PASSPHRASE,
    rpcUrl: RPC_URL,
    protocolVersion: net.protocolVersion,
    deployedAt: new Date().toISOString(),
    deployDurationMs: Math.round(performance.now() - startAll),
    asset: {
      code: assetInfo.assetCode ?? "ZUSD",
      issuer: assetInfo.issuer ?? stellar(["keys", "address", "zekcap-admin"]),
      sacContractId: assetInfo.sacContractId ?? null,
      decimals: 7,
    },
    domains: {
      creditDomainHex: creditDomHex,
      proofDomainHex: proofDomHex,
      circuitVersion: 1,
    },
    circuit: {
      name: circuitManifest.circuitName,
      r1csSha256: circuitManifest.artifacts.r1cs.sha256,
      vkSha256: circuitManifest.artifacts.verificationKey.sha256,
      wasmSha256: circuitManifest.artifacts.wasm.sha256,
      zkeySha256: circuitManifest.artifacts.zkey.sha256,
    },
    contracts: Object.fromEntries(
      Object.entries(contracts).map(([name, c]: [string, unknown]) => {
        const entry = c as Record<string, unknown>;
        return [
          name,
          {
            contractId: entry.contractId,
            wasmHash: entry.wasmHash,
            deployTxHash: entry.txHash ?? entry.transactionHash ?? null,
            dependsOn: ctgArtifacts.networks.testnet.dependencyGraph?.[name] ?? [],
          },
        ];
      })
    ),
    localWasmChecksums: {
      credentialRegistry: sha256File(resolve("target/wasm32v1-none/release/credential_registry.wasm")),
      policyRegistry: sha256File(resolve("target/wasm32v1-none/release/policy_registry.wasm")),
      zkVerifier: sha256File(resolve("target/wasm32v1-none/release/zk_verifier.wasm")),
      creditController: sha256File(resolve("target/wasm32v1-none/release/credit_controller.wasm")),
      lendingMarket: sha256File(resolve("target/wasm32v1-none/release/lending_market.wasm")),
    },
    caatingaStatusRaw: statusOut.trim(),
  };

  mkdirSync(resolve("deployments/testnet"), { recursive: true });
  const manifestJson = JSON.stringify(deploymentManifest, null, 2);
  writeFileSync(resolve("deployments/testnet/manifest.json"), manifestJson);
  mkdirSync(resolve("apps/web/public/deployments"), { recursive: true });
  copyFileSync(
    resolve("deployments/testnet/manifest.json"),
    resolve("apps/web/public/deployments/manifest.json")
  );
  copyFileSync(
    resolve("caatinga.artifacts.json"),
    resolve("apps/web/public/deployments/caatinga.artifacts.json")
  );

  console.log("\n[deploy] Written deployments/testnet/manifest.json cleanly.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
