/**
 * Separates the V3 testnet roles (spec section 14): the junior (Cover) tranche of every vault is
 * owned by `zekcap-lp-junior`, not by the senior LP, and liquidation purchases use `zekcap-buyer`.
 * Idempotent:
 *   1. trustlines and test balances for both accounts on tUSDC, tEURC, tUSDT0 and tETH;
 *   2. per vault, while no cover cash is reserved, `zekcap-lp` redeems its junior shares and
 *      `zekcap-lp-junior` deposits the junior target.
 * Testnet only; moves project-issued test tokens, nothing else.
 *
 *   npx tsx scripts/setup-v3-roles.ts
 */
import { execFileSync } from "child_process";
import { readFileSync } from "fs";
import { resolve } from "path";
import { Asset, BASE_FEE, Horizon, Keypair, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { basicNodeSigner } from "@stellar/stellar-sdk/contract";
import { Client as VaultClient } from "../sdk/bindings/vaultUsdc/src/index.js";

const HORIZON_URL = "https://horizon-testnet.stellar.org";
const RPC_URL = "https://soroban-testnet.stellar.org";
const PASSPHRASE = "Test SDF Network ; September 2015";
const UNIT = 10_000_000n;
const SENIOR = 0;
const JUNIOR = 1;

const ROLES: Record<string, { code: string; vault: string; junior: bigint; buyer: string; junior7: string }> = {
  Usdc: { code: "TUSDC", vault: "vaultUsdc", junior: 10_000n * UNIT, junior7: "10000", buyer: "20000" },
  Eurc: { code: "TEURC", vault: "vaultEurc", junior: 10_000n * UNIT, junior7: "10000", buyer: "20000" },
  Usdt0: { code: "TUSDT0", vault: "vaultUsdt0", junior: 10_000n * UNIT, junior7: "10000", buyer: "20000" },
  Eth: { code: "TETH", vault: "vaultEth", junior: 20n * UNIT, junior7: "20", buyer: "10" },
};

const stellar = (args: string[]) => execFileSync("stellar", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const keypair = (alias: string) => Keypair.fromSecret(stellar(["keys", "secret", alias]));

async function fund(horizon: Horizon.Server, issuer: Keypair, holder: Keypair, alias: string, code: string, amount: string) {
  const asset = new Asset(code, issuer.publicKey());
  const account = await horizon.loadAccount(holder.publicKey());
  const bal = account.balances.find((b) => "asset_code" in b && b.asset_code === code && b.asset_issuer === issuer.publicKey());
  if (!bal) {
    const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
      .addOperation(Operation.changeTrust({ asset }))
      .setTimeout(60)
      .build();
    tx.sign(holder);
    await horizon.submitTransaction(tx);
    console.log(`[trustline] ${code} ${alias}`);
  }
  if (!bal || Number(bal.balance) < Number(amount) / 2) {
    const src = await horizon.loadAccount(issuer.publicKey());
    const tx = new TransactionBuilder(src, { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
      .addOperation(Operation.payment({ destination: holder.publicKey(), asset, amount }))
      .setTimeout(60)
      .build();
    tx.sign(issuer);
    const res = await horizon.submitTransaction(tx);
    console.log(`[fund] ${amount} ${code} to ${alias}: ${res.hash}`);
  }
}

async function main() {
  const horizon = new Horizon.Server(HORIZON_URL);
  if ((await horizon.root()).network_passphrase !== PASSPHRASE) throw new Error("Not Stellar Testnet");
  const manifest = JSON.parse(readFileSync(resolve("deployments/testnet/manifest.json"), "utf8"));
  const issuer = keypair("zekcap-admin");
  const lp = keypair("zekcap-lp");
  const junior = keypair("zekcap-lp-junior");
  const buyer = keypair("zekcap-buyer");
  const opts = (kp: Keypair, contractId: string) => ({
    rpcUrl: RPC_URL,
    networkPassphrase: PASSPHRASE,
    contractId,
    publicKey: kp.publicKey(),
    signTransaction: basicNodeSigner(kp, PASSPHRASE).signTransaction,
  });

  for (const r of Object.values(ROLES)) {
    await fund(horizon, issuer, junior, "zekcap-lp-junior", r.code, r.junior7);
    await fund(horizon, issuer, buyer, "zekcap-buyer", r.code, r.buyer);

    const id = manifest.contracts[r.vault].contractId as string;
    const asLp = new VaultClient(opts(lp, id));
    const state = (await asLp.get_state()).result;
    const lpJunior = (await asLp.get_position({ owner: lp.publicKey(), tranche: JUNIOR })).result;
    if (lpJunior > 0n) {
      if (state.junior_reserved > 0n) {
        console.log(`[move] ${r.code}: ${state.junior_reserved} cover cash reserved by open loans; leaving zekcap-lp junior shares in place`);
      } else {
        const out = (await asLp.preview_redeem({ tranche: JUNIOR, shares: lpJunior })).result.unwrap();
        const tx = await asLp.redeem({ owner: lp.publicKey(), tranche: JUNIOR, shares: lpJunior, min_assets: (out * 9_950n) / 10_000n });
        const sent = await tx.signAndSend();
        console.log(`[move] ${r.code}: zekcap-lp redeemed ${lpJunior} junior shares for ${sent.result.unwrap()}: ${sent.sendTransactionResponse?.hash}`);
      }
    }
    const asJunior = new VaultClient(opts(junior, id));
    const held = (await asJunior.get_position({ owner: junior.publicKey(), tranche: JUNIOR })).result;
    if (held === 0n) {
      const tx = await asJunior.deposit({ owner: junior.publicKey(), tranche: JUNIOR, amount: r.junior, min_shares: 0n });
      const sent = await tx.signAndSend();
      console.log(`[junior] ${r.code}: zekcap-lp-junior deposited ${r.junior}: ${sent.sendTransactionResponse?.hash}`);
    } else {
      console.log(`[junior] ${r.code}: zekcap-lp-junior holds ${held} shares`);
    }
    const after = (await asJunior.get_state()).result;
    const lpSenior = (await asLp.get_position({ owner: lp.publicKey(), tranche: SENIOR })).result;
    console.log(`[state] ${r.code}: senior_shares ${after.senior_shares} (zekcap-lp ${lpSenior}), junior_shares ${after.junior_shares}, junior_cash ${after.junior_cash}`);
  }
  console.log(`[roles] senior LP ${lp.publicKey()}, junior LP ${junior.publicKey()}, buyer ${buyer.publicKey()}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
