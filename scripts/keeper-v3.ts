// Liquidation and TTL keeper for the V3 markets (spec section 12). Testnet only.
//
//   npx tsx scripts/keeper-v3.ts                 dry run: reads every loan, simulates each action
//   npx tsx scripts/keeper-v3.ts --execute       submits start/cancel liquidation and TTL bumps
//   npx tsx scripts/keeper-v3.ts --execute --settle
//                                                also buys due lots with the keeper's debt tokens
//   --interval 300                               repeat every N seconds instead of one pass
//   --keeper zekcap-buyer                        Stellar CLI identity that signs and buys (default)
//
// Every action is permissionless on-chain; the keeper holds no special role. A sale needs the
// keeper to hold the market's debt token, so --settle is opt-in.
import { execFileSync } from "child_process";
import { readFileSync } from "fs";
import { resolve } from "path";
import { Keypair, rpc } from "@stellar/stellar-sdk";
import { basicNodeSigner } from "@stellar/stellar-sdk/contract";
import { Client as MarketClient } from "../sdk/bindings/marketV3Usdc/src/index.js";
import { Client as VaultClient } from "../sdk/bindings/vaultUsdc/src/index.js";
import { Client as ControllerClient } from "../sdk/bindings/creditControllerV3/src/index.js";

const MARKETS = ["marketV3Usdc", "marketV3Eurc", "marketV3Usdt0", "marketV3Eth"];
const TTL_CONTRACTS = [
  "assetRegistry",
  "oracleRouter",
  "tierPolicyRegistry",
  "zkVerifierV3",
  "creditControllerV3",
  "vaultUsdc",
  "vaultEurc",
  "vaultUsdt0",
  "vaultEth",
  ...MARKETS,
];
// LoanState: 0 Active, 1 Liquidating, 2 Repaid, 3 Defaulted, 4 Liquidated.
const ACTIVE = 0;
const LIQUIDATING = 1;

const arg = (name: string) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const execute = process.argv.includes("--execute");
const settle = process.argv.includes("--settle");
const interval = Number(arg("--interval") ?? 0);
const keeperAlias = arg("--keeper") ?? "zekcap-buyer";

const simError = (tx: { simulation?: unknown }) =>
  tx.simulation && typeof tx.simulation === "object" && "error" in tx.simulation ? String((tx.simulation as { error: unknown }).error) : "";
const code = (e: string) => e.match(/#(\d+)/)?.[0] ?? e.slice(0, 80);

async function pass() {
  const manifest = JSON.parse(readFileSync(resolve("deployments/testnet/manifest.json"), "utf8"));
  const server = new rpc.Server(manifest.rpcUrl);
  const net = await server.getNetwork();
  if (net.passphrase !== manifest.networkPassphrase || !net.passphrase.startsWith("Test SDF Network")) {
    throw new Error(`Refusing to run on "${net.passphrase}"`);
  }
  const kp = Keypair.fromSecret(
    execFileSync("stellar", ["keys", "secret", keeperAlias], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim()
  );
  const opts = (contractId: string) => ({
    rpcUrl: manifest.rpcUrl as string,
    networkPassphrase: net.passphrase,
    contractId,
    publicKey: kp.publicKey(),
    signTransaction: basicNodeSigner(kp, net.passphrase).signTransaction,
  });
  const id = (k: string) => manifest.contracts[k].contractId as string;
  const now = BigInt(Math.floor(Date.now() / 1000));
  const summary = { scanned: 0, started: 0, cancelled: 0, settled: 0, skipped: 0, ttl: 0 };

  const act = async (label: string, tx: { simulation?: unknown; signAndSend: (o?: { force?: boolean }) => Promise<{ sendTransactionResponse?: { hash: string } }> }) => {
    const err = simError(tx);
    if (err) {
      console.log(`[keeper] ${label}: refused in simulation ${code(err)}`);
      return false;
    }
    if (!execute) {
      console.log(`[keeper] ${label}: would submit (dry run)`);
      return false;
    }
    const sent = await tx.signAndSend({ force: true });
    console.log(`[keeper] ${label}: ${sent.sendTransactionResponse?.hash}`);
    return true;
  };

  for (const key of MARKETS) {
    const market = new MarketClient(opts(id(key)));
    const next = (await market.next_loan_id()).result;
    const cfg = (await market.get_config()).result.unwrap();
    for (let i = 1n; i < next; i++) {
      const r = (await market.get_loan({ loan_id: i })).result;
      if (!r.isOk()) continue;
      const loan = r.unwrap();
      if (loan.state !== ACTIVE && loan.state !== LIQUIDATING) continue;
      summary.scanned++;
      const hr = (await market.health({ loan_id: i })).result;
      if (!hr.isOk()) {
        console.log(`[keeper] ${key}#${i}: health unavailable (${hr.unwrapErr().message}), skipped`);
        summary.skipped++;
        continue;
      }
      const h = hr.unwrap();
      const overdue = now > loan.due_at;
      if (loan.state === ACTIVE) {
        if (h.liquidatable || overdue) {
          if (await act(`${key}#${i} start_liquidation (${overdue ? "overdue" : `health ${h.health_bps} bps`})`, await market.start_liquidation({ loan_id: i })))
            summary.started++;
        }
        continue;
      }
      if (!h.liquidatable && !overdue) {
        if (await act(`${key}#${i} cancel_liquidation (health ${h.health_bps} bps)`, await market.cancel_liquidation({ loan_id: i })))
          summary.cancelled++;
        continue;
      }
      const ready = overdue || now >= loan.liquidation_started_at + cfg.cure_seconds;
      if (!ready) {
        console.log(`[keeper] ${key}#${i}: in cure window until ${new Date(Number(loan.liquidation_started_at + cfg.cure_seconds) * 1000).toISOString()}`);
        continue;
      }
      if (!settle) {
        console.log(`[keeper] ${key}#${i}: ready for sale; run with --settle to buy the lot`);
        continue;
      }
      // The contract computes the bid from fresh prices; the cap here only guards against a jump
      // between simulation and inclusion. The vault pays the debt down from the bid.
      const maxPayment = (loan.principal + loan.interest) * 2n;
      if (
        await act(
          `${key}#${i} settle_liquidation`,
          await market.settle_liquidation({ buyer: kp.publicKey(), loan_id: i, max_payment: maxPayment, min_xlm: loan.locked_xlm })
        )
      )
        summary.settled++;
    }
  }

  for (const key of TTL_CONTRACTS) {
    const c = key.startsWith("vault")
      ? new VaultClient(opts(id(key)))
      : key.startsWith("market")
        ? new MarketClient(opts(id(key)))
        : key === "creditControllerV3"
          ? new ControllerClient(opts(id(key)))
          : null;
    // Clients for the other contracts share the same zero-argument extend_ttl; any typed client
    // with that method builds the same invocation.
    const tx = await (c ?? new VaultClient(opts(id(key)))).extend_ttl();
    if (await act(`${key} extend_ttl`, tx)) summary.ttl++;
  }
  console.log(`[keeper] ${new Date().toISOString()} ${JSON.stringify(summary)}${execute ? "" : " (dry run)"}`);
}

async function main() {
  do {
    await pass();
    if (interval > 0) await new Promise((r) => setTimeout(r, interval * 1000));
  } while (interval > 0);
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
