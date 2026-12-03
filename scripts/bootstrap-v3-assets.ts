/**
 * Issues the synthetic V3 debt assets tEURC, tUSDT0 and tETH next to the existing tUSDC (spec 5.1).
 * Each is a classic asset from the admin issuer with its Stellar Asset Contract deployed, test
 * balances for the LP, borrower and deployer accounts, and a small XLM sell offer so visitors can
 * get some. None of them is redeemable for the real asset it imitates.
 */
import { execFileSync } from "child_process";
import { mkdirSync, writeFileSync } from "fs";
import { resolve } from "path";
import { Asset, BASE_FEE, Horizon, Keypair, Operation, TransactionBuilder } from "@stellar/stellar-sdk";

const HORIZON_URL = "https://horizon-testnet.stellar.org";
const PASSPHRASE = "Test SDF Network ; September 2015";

type Def = {
  code: string;
  feed: string;
  funding: Record<string, string>;
  offer: { price: { n: number; d: number }; amount: string };
};

const ASSETS: Def[] = [
  {
    code: "TEURC",
    feed: "EURC",
    funding: { "zekcap-lp": "500000", "zekcap-borrower": "10000", "zekcap-deployer": "50000" },
    offer: { price: { n: 10, d: 1 }, amount: "100000" },
  },
  {
    code: "TUSDT0",
    feed: "USDT",
    funding: { "zekcap-lp": "500000", "zekcap-borrower": "10000", "zekcap-deployer": "50000" },
    offer: { price: { n: 9, d: 1 }, amount: "100000" },
  },
  {
    code: "TETH",
    feed: "ETH",
    funding: { "zekcap-lp": "200", "zekcap-borrower": "5", "zekcap-deployer": "20" },
    offer: { price: { n: 30000, d: 1 }, amount: "5" },
  },
];

const stellar = (args: string[]) =>
  execFileSync("stellar", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const keypair = (alias: string) => Keypair.fromSecret(stellar(["keys", "secret", alias]));

async function bootstrap(horizon: Horizon.Server, admin: Keypair, def: Def) {
  const asset = new Asset(def.code, admin.publicKey());
  const line = `${def.code}:${admin.publicKey()}`;
  const sacId = stellar(["contract", "id", "asset", "--asset", line, "--network", "testnet"]);
  try {
    stellar(["contract", "invoke", "--id", sacId, "--source-account", "zekcap-deployer", "--network", "testnet", "--", "decimals"]);
    console.log(`[sac] ${def.code} SAC exists: ${sacId}`);
  } catch {
    stellar(["contract", "asset", "deploy", "--asset", line, "--source-account", "zekcap-deployer", "--network", "testnet"]);
    console.log(`[sac] deployed ${def.code} SAC: ${sacId}`);
  }

  for (const [alias, amount] of Object.entries(def.funding)) {
    const holder = keypair(alias);
    const account = await horizon.loadAccount(holder.publicKey());
    const bal = account.balances.find(
      (b) => "asset_code" in b && b.asset_code === def.code && b.asset_issuer === admin.publicKey()
    );
    if (!bal) {
      const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
        .addOperation(Operation.changeTrust({ asset }))
        .setTimeout(60)
        .build();
      tx.sign(holder);
      await horizon.submitTransaction(tx);
      console.log(`[trustline] ${def.code} ${alias}`);
    }
    if (!bal || Number(bal.balance) < Number(amount) / 2) {
      const src = await horizon.loadAccount(admin.publicKey());
      const tx = new TransactionBuilder(src, { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
        .addOperation(Operation.payment({ destination: holder.publicKey(), asset, amount }))
        .setTimeout(60)
        .build();
      tx.sign(admin);
      const res = await horizon.submitTransaction(tx);
      console.log(`[fund] ${amount} ${def.code} to ${alias}: ${res.hash}`);
    }
  }

  const offers = (await horizon.offers().seller(admin.publicKey()).selling(asset).call()).records;
  const open = offers.find((o) => o.price_r.n === def.offer.price.n && o.price_r.d === def.offer.price.d);
  if (!open || Number(open.amount) < Number(def.offer.amount) / 2) {
    const src = await horizon.loadAccount(admin.publicKey());
    const tx = new TransactionBuilder(src, { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
      .addOperation(
        Operation.manageSellOffer({
          selling: asset,
          buying: Asset.native(),
          amount: def.offer.amount,
          price: def.offer.price,
          offerId: open ? String(open.id) : "0",
        })
      )
      .setTimeout(60)
      .build();
    tx.sign(admin);
    const res = await horizon.submitTransaction(tx);
    console.log(`[offer] ${def.offer.amount} ${def.code}: ${res.hash}`);
  }
  return {
    assetCode: def.code,
    issuer: admin.publicKey(),
    decimals: 7,
    synthetic: true,
    oracleFeed: def.feed,
    sacContractId: sacId,
    offerPriceXlm: def.offer.price.n / def.offer.price.d,
  };
}

async function main() {
  const horizon = new Horizon.Server(HORIZON_URL);
  if ((await horizon.root()).network_passphrase !== PASSPHRASE) throw new Error("Not Stellar Testnet");
  const admin = keypair("zekcap-admin");
  const issuer = await horizon.loadAccount(admin.publicKey());
  if (issuer.flags.auth_required || issuer.flags.auth_clawback_enabled) {
    throw new Error("Issuer flags would let it freeze or claw back the test assets");
  }
  const out = [];
  for (const def of ASSETS) out.push(await bootstrap(horizon, admin, def));
  mkdirSync(resolve("deployments/testnet"), { recursive: true });
  writeFileSync(
    resolve("deployments/testnet/v3-assets.json"),
    JSON.stringify(
      {
        network: "testnet",
        note: "Project-issued test tokens. Not Circle EURC, not USDT0, not ETH, and not redeemable for them.",
        assets: out,
        updatedAt: new Date().toISOString(),
      },
      null,
      2
    ) + "\n"
  );
  console.log("[v3-assets] wrote deployments/testnet/v3-assets.json");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
