/**
 * Issues the synthetic tUSDC test asset (ADR 0004), deploys its Stellar Asset Contract, funds the
 * LP, borrower and liquidation-buyer test accounts, and keeps a small sell offer on the Testnet
 * order book so visitors can buy tUSDC for interest with test XLM. tUSDC is not Circle USDC.
 */
import { execFileSync } from "child_process";
import { mkdirSync, readFileSync, writeFileSync } from "fs";
import { resolve } from "path";
import { Asset, BASE_FEE, Horizon, Keypair, Operation, TransactionBuilder } from "@stellar/stellar-sdk";

const HORIZON_URL = "https://horizon-testnet.stellar.org";
const PASSPHRASE = "Test SDF Network ; September 2015";
const CODE = "TUSDC";
// Visitors buy tUSDC with test XLM at 9 XLM per tUSDC, close to the live XLM/USD rate.
const OFFER_PRICE = { n: 9, d: 1 };
const OFFER_AMOUNT = "200000";
const FUNDING: Record<string, string> = {
  "zekcap-lp": "500000",
  "zekcap-borrower": "10000",
  "zekcap-deployer": "50000",
};

const stellar = (args: string[]) =>
  execFileSync("stellar", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const keypair = (alias: string) => Keypair.fromSecret(stellar(["keys", "secret", alias]));

async function main() {
  const horizon = new Horizon.Server(HORIZON_URL);
  if ((await horizon.root()).network_passphrase !== PASSPHRASE) throw new Error("Not Stellar Testnet");
  const admin = keypair("zekcap-admin");
  const asset = new Asset(CODE, admin.publicKey());
  const line = `${CODE}:${admin.publicKey()}`;

  const sacId = stellar(["contract", "id", "asset", "--asset", line, "--network", "testnet"]);
  try {
    stellar(["contract", "invoke", "--id", sacId, "--source-account", "zekcap-deployer", "--network", "testnet", "--", "decimals"]);
    console.log(`[sac] ${CODE} SAC exists: ${sacId}`);
  } catch {
    stellar(["contract", "asset", "deploy", "--asset", line, "--source-account", "zekcap-deployer", "--network", "testnet"]);
    console.log(`[sac] deployed ${CODE} SAC: ${sacId}`);
  }

  const issuerAccount = await horizon.loadAccount(admin.publicKey());
  if (issuerAccount.flags.auth_required || issuerAccount.flags.auth_clawback_enabled) {
    throw new Error("Issuer flags would let it freeze or claw back tUSDC");
  }

  for (const [alias, amount] of Object.entries(FUNDING)) {
    const holder = keypair(alias);
    const account = await horizon.loadAccount(holder.publicKey());
    const bal = account.balances.find(
      (b) => "asset_code" in b && b.asset_code === CODE && b.asset_issuer === admin.publicKey()
    );
    if (!bal) {
      const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
        .addOperation(Operation.changeTrust({ asset }))
        .setTimeout(60)
        .build();
      tx.sign(holder);
      await horizon.submitTransaction(tx);
      console.log(`[trustline] ${alias}`);
    }
    if (!bal || Number(bal.balance) < Number(amount) / 2) {
      const src = await horizon.loadAccount(admin.publicKey());
      const tx = new TransactionBuilder(src, { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
        .addOperation(Operation.payment({ destination: holder.publicKey(), asset, amount }))
        .setTimeout(60)
        .build();
      tx.sign(admin);
      const res = await horizon.submitTransaction(tx);
      console.log(`[fund] ${amount} ${CODE} to ${alias}: ${res.hash}`);
    }
  }

  const offers = (await horizon.offers().seller(admin.publicKey()).selling(asset).call()).records;
  const open = offers.find((o) => o.price_r.n === OFFER_PRICE.n && o.price_r.d === OFFER_PRICE.d);
  if (!open || Number(open.amount) < Number(OFFER_AMOUNT) / 2) {
    const src = await horizon.loadAccount(admin.publicKey());
    const tx = new TransactionBuilder(src, { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
      .addOperation(
        Operation.manageSellOffer({
          selling: asset,
          buying: Asset.native(),
          amount: OFFER_AMOUNT,
          price: OFFER_PRICE,
          offerId: open ? String(open.id) : "0",
        })
      )
      .setTimeout(60)
      .build();
    tx.sign(admin);
    const res = await horizon.submitTransaction(tx);
    console.log(`[offer] ${OFFER_AMOUNT} ${CODE} at 9 XLM each: ${res.hash}`);
  } else {
    console.log(`[offer] open: ${open.amount} ${CODE} (id ${open.id})`);
  }

  const xlmSac = stellar(["contract", "id", "asset", "--asset", "native", "--network", "testnet"]);
  // The oracle address lives in caatinga.config.ts; read it back from a deployed market when present.
  let oracleId: string | null = null;
  try {
    const artifacts = JSON.parse(readFileSync(resolve("caatinga.artifacts.json"), "utf8"));
    const market = artifacts.networks?.testnet?.contracts?.xlmMarketO?.contractId;
    if (market) {
      oracleId = JSON.parse(
        stellar(["contract", "invoke", "--id", market, "--source-account", "zekcap-deployer", "--network", "testnet", "--", "oracle"])
      );
    }
  } catch {
    oracleId = null;
  }
  mkdirSync(resolve("deployments/testnet"), { recursive: true });
  writeFileSync(
    resolve("deployments/testnet/tusdc.json"),
    JSON.stringify(
      {
        network: "testnet",
        assetCode: CODE,
        issuer: admin.publicKey(),
        decimals: 7,
        synthetic: true,
        note: "Project-issued test token. Not Circle USDC and not redeemable for it.",
        sacContractId: sacId,
        xlmSacContractId: xlmSac,
        oracle: {
          contractId: oracleId,
          provider: "Reflector External CEX & DEX (Testnet)",
          base: "USD",
          decimals: 14,
          resolutionSeconds: 300,
          feeds: { collateral: "XLM", debt: "USDC" },
        },
        offer: { pricePerTusdcXlm: OFFER_PRICE.n / OFFER_PRICE.d },
        updatedAt: new Date().toISOString(),
      },
      null,
      2
    ) + "\n"
  );
  console.log("[tusdc] wrote deployments/testnet/tusdc.json");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
