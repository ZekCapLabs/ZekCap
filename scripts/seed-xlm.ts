/**
 * Publishes the Quartz and Onyx policies for the two XLM-collateral markets and funds each pool
 * with tUSDC from the LP account (ADR 0004). Idempotent: active policies and funded pools are kept.
 */
import { execFileSync } from "child_process";
import { readFileSync, writeFileSync } from "fs";
import { resolve } from "path";
import { Keypair, rpc } from "@stellar/stellar-sdk";
import { basicNodeSigner } from "@stellar/stellar-sdk/contract";
import { Client as PolicyRegistryClient } from "../sdk/bindings/policyRegistry/src/index.js";
import { Client as XlmMarketClient } from "../sdk/bindings/xlmMarketO/src/index.js";

const UNIT = 10_000_000n;
const DAY = 86_400n;
const POOL_TARGET = 50_000n * UNIT;

// Spec section 6.2 thresholds for the two base tiers, in 7-decimal USD units.
const TIERS = {
  xlmMarketQ: {
    label: "Quartz (150%)",
    terms: {
      min_income: 500n * UNIT,
      max_dti_bps: 5000,
      min_assets: 500n * UNIT,
      collateral_bps: 15000,
      apr_bps: 800,
      duration_seconds: 30n * DAY,
      max_principal: 10_000n * UNIT,
    },
  },
  xlmMarketO: {
    label: "Onyx (130%)",
    terms: {
      min_income: 750n * UNIT,
      max_dti_bps: 4500,
      min_assets: 1000n * UNIT,
      collateral_bps: 13000,
      apr_bps: 900,
      duration_seconds: 30n * DAY,
      max_principal: 10_000n * UNIT,
    },
  },
} as const;

const keypair = (alias: string) =>
  Keypair.fromSecret(
    execFileSync("stellar", ["keys", "secret", alias], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim()
  );

async function main() {
  const manifest = JSON.parse(readFileSync(resolve("deployments/testnet/manifest.json"), "utf8"));
  const server = new rpc.Server(manifest.rpcUrl);
  const net = await server.getNetwork();
  if (net.passphrase !== manifest.networkPassphrase || !net.passphrase.startsWith("Test SDF Network")) {
    throw new Error(`Refusing to run on "${net.passphrase}"`);
  }
  const opts = (kp: Keypair, contractId: string) => ({
    rpcUrl: manifest.rpcUrl as string,
    networkPassphrase: net.passphrase,
    contractId,
    publicKey: kp.publicKey(),
    signTransaction: basicNodeSigner(kp, net.passphrase).signTransaction,
  });
  const admin = keypair("zekcap-admin");
  const lp = keypair("zekcap-lp");
  const policies = new PolicyRegistryClient(opts(admin, manifest.contracts.policyRegistry.contractId));
  const out: Record<string, unknown> = {};

  for (const [key, tier] of Object.entries(TIERS)) {
    const marketId: string = manifest.contracts[key].contractId;
    const current = (await policies.get_active_policy({ market: marketId })).result;
    const same =
      current.isOk() &&
      current.unwrap().collateral_bps === tier.terms.collateral_bps &&
      current.unwrap().apr_bps === tier.terms.apr_bps;
    let version: number;
    if (same) {
      version = current.unwrap().version;
      console.log(`[policy] ${tier.label} already active (v${version})`);
    } else {
      const pub = await policies.publish_policy({ market: marketId, terms: tier.terms });
      version = pub.result.unwrap().version;
      await pub.signAndSend();
      await (await policies.activate_policy({ market: marketId, version })).signAndSend();
      console.log(`[policy] ${tier.label} published and activated (v${version})`);
    }

    const market = new XlmMarketClient(opts(lp, marketId));
    const pool = (await market.get_pool()).result.unwrap();
    if (pool.available_liquidity < POOL_TARGET / 2n) {
      const sent = await (
        await market.deposit({ lp: lp.publicKey(), amount: POOL_TARGET, min_shares: 0n })
      ).signAndSend();
      console.log(`[liquidity] ${tier.label}: 50,000 tUSDC deposited (${sent.sendTransactionResponse?.hash})`);
    } else {
      console.log(`[liquidity] ${tier.label}: ${pool.available_liquidity / UNIT} tUSDC available`);
    }
    const quote = (await market.quote({ amount: 500n * UNIT })).result;
    out[key] = {
      contractId: marketId,
      tier: tier.label,
      policyVersion: version,
      quote500: quote.isOk()
        ? {
            collateralXlm: quote.unwrap().collateral_xlm.toString(),
            interest: quote.unwrap().interest.toString(),
            xlmPrice: quote.unwrap().xlm_price.toString(),
            priceTimestamp: Number(quote.unwrap().price_timestamp),
          }
        : `quote failed: ${String(quote.unwrapErr?.() ?? "")}`,
    };
  }
  writeFileSync(resolve("deployments/testnet/xlm-markets.json"), JSON.stringify(out, null, 2) + "\n");
  console.log("[seed-xlm] wrote deployments/testnet/xlm-markets.json");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
