// Measures CreditAuthorizationV3: artifact sizes, Node single-thread proving (1 warmup + 5 runs), V3
// contract WASM sizes and the resources of the recorded V3 Testnet transactions (v3-evidence.json).
// Read-only on the network: one quote simulation and getTransaction calls. Writes benchmarks/v3.json.
import { execFileSync } from "child_process";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "fs";
import { arch, cpus, platform, totalmem } from "os";
import { resolve } from "path";
import { rpc, xdr } from "@stellar/stellar-sdk";
import { TIERS } from "../sdk/credentials/v3-tiers.js";
import { proveCreditAuthorizationV3 } from "../sdk/prover/v3.js";
import type { LocalBorrowerCredential } from "../apps/issuer/src/roster.js";
import { Client as MarketClient } from "../sdk/bindings/marketV3Usdc/src/index.js";

const DAY = 86_400n;
const UNIT = 10_000_000n;
const pct = (s: number[], p: number) => s[Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))];

async function main() {
  const manifest = JSON.parse(readFileSync(resolve("deployments/testnet/manifest.json"), "utf8"));
  const evidence = JSON.parse(readFileSync(resolve("deployments/testnet/v3-evidence.json"), "utf8"));
  const cred = JSON.parse(readFileSync(resolve(".local/demo-borrower-v3-credential.json"), "utf8")) as LocalBorrowerCredential;
  const server = new rpc.Server(manifest.rpcUrl);
  const net = await server.getNetwork();
  if (!net.passphrase.startsWith("Test SDF Network")) throw new Error(`Refusing to run on "${net.passphrase}"`);

  const art = (f: string) => statSync(resolve("circuits/artifacts-v3", f)).size;
  const wasm = (n: string) => statSync(resolve("target/wasm32v1-none/release", `${n}.wasm`)).size;

  const borrower = execFileSync("stellar", ["keys", "address", "zekcap-borrower"], { encoding: "utf8" }).trim();
  const marketId = manifest.contracts.marketV3Usdc.contractId as string;
  const market = new MarketClient({
    rpcUrl: manifest.rpcUrl,
    networkPassphrase: net.passphrase,
    contractId: marketId,
    publicKey: borrower,
  });
  const principal = 300n * UNIT;
  const duration = 30n * DAY;
  const quote = (await market.quote({ tier_id: 0, principal, duration })).result.unwrap();
  const now = BigInt(Math.floor(Date.now() / 1000));
  const opts = {
    wasm: resolve("circuits/artifacts-v3/credit_authorization_v3.wasm"),
    zkey: resolve("circuits/artifacts-v3/credit_authorization_v3_final.zkey"),
    vkey: resolve("circuits/artifacts-v3/verification_key.json"),
    singleThread: true,
  };
  const prove = (nonce: bigint) =>
    proveCreditAuthorizationV3(
      {
        credential: cred,
        creditDomain: BigInt("0x" + manifest.domains.creditDomainHex),
        borrowerAddress: borrower,
        marketAddress: marketId,
        tierId: 0n,
        policyVersion: BigInt(quote.policy_version),
        terms: TIERS[0].terms,
        principal,
        requestUsd: quote.request_usd,
        priorRiskUsd: 0n,
        duration,
        quoteExpiry: now + 900n,
        nonce,
        epoch: now / DAY,
        historyVersion: 0n,
      },
      opts
    );

  console.log("[bench-v3] 1 warmup + 5 measured single-thread V3 proofs");
  const warm = await prove(990_000n);
  const runs: number[] = [];
  for (let i = 0; i < 5; i++) {
    const r = await prove(990_100n + BigInt(i));
    runs.push(Math.round(r.provingTimeMs));
    console.log(`[bench-v3] run ${i + 1}/5: ${runs[i]} ms`);
  }
  const sorted = [...runs].sort((a, b) => a - b);

  const txs: Record<string, unknown> = {};
  for (const [label, v] of Object.entries(evidence)) {
    const hash = (v as { txHash?: string })?.txHash;
    if (!hash) continue;
    // The parsed response hands back an envelope arm whose class depends on the SDK build; parse the raw base64.
    const res = (await (server as unknown as { _getTransaction(h: string): Promise<rpc.Api.RawGetTransactionResponse> })._getTransaction(hash));
    if (res.status !== rpc.Api.GetTransactionStatus.SUCCESS || !res.envelopeXdr || !res.resultXdr) {
      txs[label] = { txHash: hash, status: res.status };
      continue;
    }
    // This SDK build decodes XDR into objects whose JSON form has snake_case fields.
    type Res = { instructions: number; disk_read_bytes: number; write_bytes: number };
    const plain = (o: unknown) => JSON.parse(JSON.stringify(o, (_k, v) => (typeof v === "bigint" ? v.toString() : v)));
    const env = plain(xdr.TransactionEnvelope.fromXDR(res.envelopeXdr, "base64")) as {
      tx?: { tx?: { ext?: { v1?: { resources: Res; resource_fee: string } } } };
    };
    const soroban = env.tx?.tx?.ext?.v1;
    const result = plain(xdr.TransactionResult.fromXDR(res.resultXdr, "base64")) as { fee_charged: string };
    txs[label] = {
      txHash: hash,
      ledger: res.ledger,
      declaredInstructions: soroban?.resources.instructions ?? null,
      diskReadBytes: soroban?.resources.disk_read_bytes ?? null,
      writeBytes: soroban?.resources.write_bytes ?? null,
      resourceFeeStroops: soroban ? String(soroban.resource_fee) : null,
      feeChargedStroops: String(result.fee_charged),
    };
  }

  const cpu = cpus();
  const out = {
    measuredAt: new Date().toISOString(),
    environment: {
      os: `${platform()} ${arch()}`,
      cpuModel: cpu[0]?.model ?? "unknown",
      cpuCores: cpu.length,
      ramGb: Math.round(totalmem() / 2 ** 30),
      nodeVersion: process.version,
    },
    circuit: {
      name: "CreditAuthorizationV3",
      constraints: manifest.circuitV3?.constraints ?? null,
      publicSignals: manifest.circuitV3?.nPublic ?? null,
      artifactsBytes: {
        wasm: art("credit_authorization_v3.wasm"),
        zkey: art("credit_authorization_v3_final.zkey"),
        verificationKey: art("verification_key.json"),
      },
    },
    provingSingleThreadNodeMs: { warmupMs: Math.round(warm.provingTimeMs), runsMs: runs, p50Ms: pct(sorted, 50), p95Ms: pct(sorted, 95) },
    wasmSizesBytes: Object.fromEntries(
      [
        "asset_registry",
        "oracle_router",
        "tier_policy_registry",
        "zk_verifier_v3",
        "credit_controller_v3",
        "lending_vault",
        "lending_market_v3",
      ].map((n) => [n, wasm(n)])
    ),
    testnetTransactions: txs,
    note: "declaredInstructions are the limits set from simulation for each submitted transaction, not the metered amount.",
  };
  mkdirSync(resolve("benchmarks"), { recursive: true });
  writeFileSync(resolve("benchmarks/v3.json"), JSON.stringify(out, null, 2));
  console.log("[bench-v3] wrote benchmarks/v3.json");
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
