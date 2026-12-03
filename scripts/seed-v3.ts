/**
 * Seeds the V3 deployment (spec sections 5 and 6.2): asset allowlist entries, the five tier
 * policies for each of the four debt markets, and senior plus junior liquidity in every vault.
 * Idempotent: equal configs and policies are skipped, funded vaults are kept.
 *
 *   npx tsx scripts/seed-v3.ts                 seed
 *   npx tsx scripts/seed-v3.ts --pause-legacy  also pause new borrowing on the V1 markets
 */
import { execFileSync } from "child_process";
import { readFileSync, writeFileSync } from "fs";
import { resolve } from "path";
import { Keypair, rpc } from "@stellar/stellar-sdk";
import { basicNodeSigner } from "@stellar/stellar-sdk/contract";
import { Client as AssetRegistryClient } from "../sdk/bindings/assetRegistry/src/index.js";
import { Client as TierRegistryClient } from "../sdk/bindings/tierPolicyRegistry/src/index.js";
import { Client as VaultClient } from "../sdk/bindings/vaultUsdc/src/index.js";
import { Client as MarketV3Client } from "../sdk/bindings/marketV3Usdc/src/index.js";
import { TIERS } from "../sdk/credentials/v3-tiers.js";
import type { TierTermsV3 } from "../sdk/credentials/v3.js";

const RPC_URL = "https://soroban-testnet.stellar.org";
const PASSPHRASE = "Test SDF Network ; September 2015";
const UNIT = 10_000_000n;

type Key = "Usdc" | "Eurc" | "Usdt0" | "Eth";
const MARKETS: Record<
  Key,
  { symbol: string; code: string; feed: string; minLoan: bigint; maxLoan: bigint; senior: bigint; junior: bigint }
> = {
  Usdc: { symbol: "tUSDC", code: "TUSDC", feed: "USDC", minLoan: 10n * UNIT, maxLoan: 10_000n * UNIT, senior: 50_000n * UNIT, junior: 10_000n * UNIT },
  Eurc: { symbol: "tEURC", code: "TEURC", feed: "EURC", minLoan: 10n * UNIT, maxLoan: 10_000n * UNIT, senior: 50_000n * UNIT, junior: 10_000n * UNIT },
  Usdt0: { symbol: "tUSDT0", code: "TUSDT0", feed: "USDT", minLoan: 10n * UNIT, maxLoan: 10_000n * UNIT, senior: 50_000n * UNIT, junior: 10_000n * UNIT },
  Eth: { symbol: "tETH", code: "TETH", feed: "ETH", minLoan: UNIT / 200n, maxLoan: 5n * UNIT, senior: 100n * UNIT, junior: 20n * UNIT },
};

const keypair = (alias: string) =>
  Keypair.fromSecret(
    execFileSync("stellar", ["keys", "secret", alias], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim()
  );

/** Binding struct for `TierTerms` (snake_case fields, u32 as number). */
function chainTerms(t: TierTermsV3) {
  return {
    collateral_bps: Number(t.collateralBps),
    reserve_bps: Number(t.reserveBps),
    maintenance_bps: Number(t.maintenanceBps),
    apr_bps: Number(t.aprBps),
    guarantee_apr_bps: Number(t.guaranteeAprBps),
    min_income: t.minIncome,
    max_dti_bps: Number(t.maxDtiBps),
    min_liquid: t.minLiquid,
    min_net_assets: t.minNetAssets,
    min_relationship_days: t.minRelationshipDays,
    required_flags: Number(t.requiredFlags),
    max_risk_ratio_bps: Number(t.maxRiskRatioBps),
    haircut_bps: Number(t.haircutBps),
    max_loan_usd: t.maxLoanUsd,
    min_duration: t.minDuration,
    max_duration: t.maxDuration,
    min_volume_usd: t.minVolumeUsd,
    min_count: Number(t.minCount),
    history_rule_version: Number(t.historyRuleVersion),
  };
}

const same = (a: Record<string, unknown>, b: Record<string, unknown>) =>
  Object.keys(b).every((k) => String(a[k]) === String(b[k]));

async function main() {
  const server = new rpc.Server(RPC_URL);
  const net = await server.getNetwork();
  if (net.passphrase !== PASSPHRASE) throw new Error(`Refusing to run on "${net.passphrase}"`);
  const artifacts = JSON.parse(readFileSync(resolve("caatinga.artifacts.json"), "utf8"));
  const ids: Record<string, string> = Object.fromEntries(
    Object.entries(artifacts.networks.testnet.contracts as Record<string, { contractId: string }>).map(([k, v]) => [
      k,
      v.contractId,
    ])
  );
  const assets = JSON.parse(readFileSync(resolve("deployments/testnet/v3-assets.json"), "utf8")).assets as {
    assetCode: string;
    sacContractId: string;
  }[];
  const tusdc = JSON.parse(readFileSync(resolve("deployments/testnet/tusdc.json"), "utf8"));
  const sacOf = (code: string) =>
    code === "TUSDC" ? (tusdc.sacContractId as string) : assets.find((a) => a.assetCode === code)!.sacContractId;

  const opts = (kp: Keypair, contractId: string) => ({
    rpcUrl: RPC_URL,
    networkPassphrase: PASSPHRASE,
    contractId,
    publicKey: kp.publicKey(),
    signTransaction: basicNodeSigner(kp, PASSPHRASE).signTransaction,
  });
  const admin = keypair("zekcap-admin");
  const lp = keypair("zekcap-lp");
  // Senior (Lend) and junior (Cover) capital come from different accounts (spec 14).
  const lpJunior = keypair("zekcap-lp-junior");
  const registry = new AssetRegistryClient(opts(admin, ids.assetRegistry));
  const tiers = new TierRegistryClient(opts(admin, ids.tierPolicyRegistry));
  const out: Record<string, unknown> = {};

  for (const [key, m] of Object.entries(MARKETS) as [Key, (typeof MARKETS)[Key]][]) {
    const token = sacOf(m.code);
    const marketId = ids[`marketV3${key}`];
    const vaultId = ids[`vault${key}`];
    const cfg = {
      token,
      symbol: m.symbol,
      decimals: 7,
      oracle_symbol: m.feed,
      max_price_age: 900n,
      min_loan: m.minLoan,
      max_loan: m.maxLoan,
      borrow_enabled: true,
      deposit_enabled: true,
      synthetic: true,
    };
    const existing = (await registry.get_asset({ token })).result;
    if (existing.isOk() && same(existing.unwrap() as unknown as Record<string, unknown>, cfg)) {
      console.log(`[asset] ${m.symbol} configured`);
    } else {
      const tx = await (await registry.set_asset({ cfg })).signAndSend();
      console.log(`[asset] ${m.symbol} set: ${tx.sendTransactionResponse?.hash}`);
    }

    const policies: Record<string, unknown> = {};
    for (const tier of TIERS) {
      const terms = chainTerms(tier.terms);
      const active = (await tiers.get_active({ market: marketId, tier_id: tier.id })).result;
      if (active.isOk() && same(active.unwrap().terms as unknown as Record<string, unknown>, terms)) {
        policies[tier.name] = { version: active.unwrap().version, hash: Buffer.from(active.unwrap().hash).toString("hex") };
        continue;
      }
      const tx = await (await tiers.publish({ market: marketId, tier_id: tier.id, terms })).signAndSend();
      const p = tx.result.unwrap();
      policies[tier.name] = { version: p.version, hash: Buffer.from(p.hash).toString("hex"), tx: tx.sendTransactionResponse?.hash };
      console.log(`[tier] ${m.symbol} ${tier.name} v${p.version}`);
    }

    const state = (await new VaultClient(opts(lp, vaultId)).get_state()).result;
    for (const [tranche, target, field, owner] of [
      [0, m.senior, "senior_cash", lp],
      [1, m.junior, "junior_cash", lpJunior],
    ] as const) {
      const vault = new VaultClient(opts(owner, vaultId));
      const cash = BigInt((state as unknown as Record<string, bigint>)[field]);
      if (cash >= target / 2n) {
        console.log(`[vault] ${m.symbol} ${field} ${cash}`);
        continue;
      }
      const tx = await (await vault.deposit({ owner: owner.publicKey(), tranche, amount: target, min_shares: 0n })).signAndSend();
      console.log(`[vault] ${m.symbol} tranche ${tranche} +${target}: ${tx.sendTransactionResponse?.hash}`);
    }

    const market = new MarketV3Client(opts(lp, marketId));
    const q = (await market.quote({ tier_id: 0, principal: m.minLoan * 10n, duration: 30n * 86_400n })).result;
    out[key] = {
      symbol: m.symbol,
      token,
      market: marketId,
      vault: vaultId,
      policies,
      quote: q.isOk()
        ? Object.fromEntries(Object.entries(q.unwrap()).map(([k, v]) => [k, typeof v === "bigint" ? v.toString() : v]))
        : `quote failed: ${JSON.stringify(q)}`,
    };
  }

  if (process.argv.includes("--pause-legacy")) {
    for (const legacy of ["marketA", "marketB", "xlmMarketQ", "xlmMarketO"]) {
      execFileSync(
        "stellar",
        ["contract", "invoke", "--id", ids[legacy], "--source-account", "zekcap-admin", "--network", "testnet", "--send=yes", "--", "set_paused", "--paused", "true"],
        { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }
      );
      console.log(`[legacy] ${legacy} paused for new borrows (repay and settle stay open)`);
    }
  }

  writeFileSync(resolve("deployments/testnet/v3-markets.json"), JSON.stringify(out, null, 2) + "\n");
  console.log("[seed-v3] wrote deployments/testnet/v3-markets.json");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
