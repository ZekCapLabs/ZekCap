/**
 * Live Testnet run of the XLM-collateral slice (ADR 0004): the demo borrower proves its bound
 * passport, locks XLM on the Onyx market, receives tUSDC, reads health from the Reflector price,
 * shows that a healthy loan cannot be liquidated, and repays to get the XLM back.
 */
import { randomBytes } from "crypto";
import { execFileSync } from "child_process";
import { mkdirSync, readFileSync, writeFileSync } from "fs";
import { resolve } from "path";
import { Keypair, rpc } from "@stellar/stellar-sdk";
import { basicNodeSigner } from "@stellar/stellar-sdk/contract";
import { hexToBytes } from "../sdk/credentials/codec.js";
import { proveCreditAuthorizationV1, type ProvingPolicyParams } from "../sdk/prover/index.js";
import type { LocalBorrowerCredential } from "../apps/issuer/src/roster.js";
import { Client as PolicyRegistryClient } from "../sdk/bindings/policyRegistry/src/index.js";
import { Client as CreditControllerClient } from "../sdk/bindings/creditController/src/index.js";
import { Client as XlmMarketClient } from "../sdk/bindings/xlmMarketO/src/index.js";

const UNIT = 10_000_000n;

const keypair = (alias: string) =>
  Keypair.fromSecret(
    execFileSync("stellar", ["keys", "secret", alias], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim()
  );

async function xlmBalance(account: string): Promise<string> {
  const res = (await (await fetch(`https://horizon-testnet.stellar.org/accounts/${account}`)).json()) as {
    balances: { asset_type: string; balance: string }[];
  };
  return res.balances.find((b) => b.asset_type === "native")?.balance ?? "0";
}

async function main() {
  const manifest = JSON.parse(readFileSync(resolve("deployments/testnet/manifest.json"), "utf8"));
  const server = new rpc.Server(manifest.rpcUrl);
  const net = await server.getNetwork();
  if (net.passphrase !== manifest.networkPassphrase || !net.passphrase.startsWith("Test SDF Network")) {
    throw new Error(`Refusing to run on "${net.passphrase}"`);
  }
  const cred = JSON.parse(readFileSync(resolve(".local/demo-borrower-credential.json"), "utf8")) as LocalBorrowerCredential;
  const borrower = keypair("zekcap-borrower");
  const buyer = keypair("zekcap-deployer");
  const opts = (kp: Keypair, contractId: string) => ({
    rpcUrl: manifest.rpcUrl as string,
    networkPassphrase: net.passphrase,
    contractId,
    publicKey: kp.publicKey(),
    signTransaction: basicNodeSigner(kp, net.passphrase).signTransaction,
  });
  const marketId: string = manifest.contracts.xlmMarketO.contractId;
  const market = new XlmMarketClient(opts(borrower, marketId));
  const ctrl = new CreditControllerClient(opts(borrower, manifest.contracts.creditController.contractId));
  const policies = new PolicyRegistryClient(opts(borrower, manifest.contracts.policyRegistry.contractId));
  const evidence: Record<string, unknown> = { network: "testnet", market: marketId, tier: "Onyx (130%)", executedAt: new Date().toISOString() };
  const record = (label: string, sent: { sendTransactionResponse?: { hash: string }; getTransactionResponse?: unknown }) => {
    const res = sent.getTransactionResponse as { status?: string; ledger?: number } | undefined;
    if (res?.status !== "SUCCESS") throw new Error(`${label}: ${res?.status}`);
    const info = { txHash: sent.sendTransactionResponse?.hash, ledger: res.ledger };
    console.log(`[xlm] ${label}: ${info.txHash}`);
    return info;
  };

  const p = (await policies.get_active_policy({ market: marketId })).result.unwrap();
  const policy: ProvingPolicyParams = {
    marketAddress: marketId,
    version: BigInt(p.version),
    minIncome: p.min_income,
    maxDtiBps: BigInt(p.max_dti_bps),
    minAssets: p.min_assets,
    collateralBps: BigInt(p.collateral_bps),
    aprBps: BigInt(p.apr_bps),
    durationSeconds: BigInt(p.duration_seconds),
    maxPrincipal: p.max_principal,
  };
  const ledger = await server.getLatestLedger();
  const amount = 500n * UNIT;
  const proof = await proveCreditAuthorizationV1(
    {
      credential: cred,
      creditDomain: BigInt("0x" + manifest.domains.creditDomainHex),
      borrowerAddress: borrower.publicKey(),
      policy,
      amount,
      nonce: BigInt("0x" + randomBytes(8).toString("hex")) + 10_000n,
      epoch: BigInt(Math.floor(Number(ledger.closeTime) / 86400)),
    },
    {
      wasm: resolve("circuits/artifacts/credit_authorization.wasm"),
      zkey: resolve("circuits/artifacts/credit_authorization_final.zkey"),
      vkey: resolve("circuits/artifacts/verification_key.json"),
      singleThread: true,
    }
  );
  const b = (hex: string) => Buffer.from(hexToBytes(hex));
  const s = proof.sorobanSignalsHex;

  const quote = (await market.quote({ amount })).result.unwrap();
  evidence.quote = {
    collateralXlm: quote.collateral_xlm.toString(),
    interest: quote.interest.toString(),
    xlmPriceUsd: Number(quote.xlm_price) / 1e14,
    tusdcPriceUsd: Number(quote.debt_price) / 1e14,
    priceTimestamp: Number(quote.price_timestamp),
  };
  const xlmBefore = await xlmBalance(borrower.publicKey());
  // 2% headroom for a price update between quote and inclusion
  const borrowTx = await market.borrow({
    borrower: borrower.publicKey(),
    amount,
    max_collateral_xlm: (quote.collateral_xlm * 102n) / 100n,
    max_interest: quote.interest,
    proof: { a: b(proof.sorobanProof.a), b: b(proof.sorobanProof.b), c: b(proof.sorobanProof.c) },
    signals: {
      root: b(s[0]),
      credit_id: b(s[1]),
      allowance: BigInt(proof.publicSignals[2]),
      policy_hash: b(s[3]),
      amount: BigInt(proof.publicSignals[4]),
      market_binding: b(s[5]),
      borrower_binding: b(s[6]),
      nonce: b(s[7]),
      nullifier: b(s[8]),
      epoch: BigInt(proof.publicSignals[9]),
      domain: b(s[10]),
      owner: b(s[11]),
    },
  });
  const loan = borrowTx.result.unwrap();
  evidence.borrow = { ...record("borrow500Onyx", await borrowTx.signAndSend()), loanId: Number(loan.id), collateralXlm: loan.collateral_xlm.toString() };
  evidence.exposureAfterBorrow = (await ctrl.get_exposure({ credit_id: b(s[1]) })).result.toString();

  const health = (await market.health({ loan_id: loan.id })).result.unwrap();
  evidence.health = { ratioBps: health.ratio_bps.toString(), maintenanceBps: health.maintenance_bps, liquidatable: health.liquidatable };
  const liq = (await new XlmMarketClient(opts(buyer, marketId)).liquidate({
    buyer: buyer.publicKey(),
    loan_id: loan.id,
    max_payment: 10_000n * UNIT,
  })).simulation;
  const simError = liq && "error" in liq ? String(liq.error) : "";
  if (!simError.includes("Error(Contract, #32)")) throw new Error(`Healthy loan liquidation was not refused: ${simError}`);
  evidence.healthyLiquidationRefused = { simulation: "Error(Contract, #32) NotLiquidatable" };
  console.log("[xlm] liquidation of a healthy loan refused with #32 NotLiquidatable (simulation)");

  evidence.repay = record("repay500Onyx", await (await market.repay({ borrower: borrower.publicKey(), loan_id: loan.id })).signAndSend());
  evidence.exposureAfterRepay = (await ctrl.get_exposure({ credit_id: b(s[1]) })).result.toString();
  evidence.borrowerXlm = { before: xlmBefore, after: await xlmBalance(borrower.publicKey()) };
  const pool = (await market.get_pool()).result.unwrap();
  evidence.poolAfter = { available: pool.available_liquidity.toString(), lockedXlm: pool.locked_xlm_total.toString(), outstanding: pool.outstanding_principal.toString() };
  if (pool.locked_xlm_total !== 0n || pool.outstanding_principal !== 0n) throw new Error("pool not back to zero");

  const json = JSON.stringify(evidence, null, 2) + "\n";
  for (const dir of ["deployments/testnet", "apps/web/public/deployments"]) {
    mkdirSync(resolve(dir), { recursive: true });
    writeFileSync(resolve(dir, "xlm-evidence.json"), json);
  }
  console.log("[xlm] wrote xlm-evidence.json");
}

// snarkjs keeps worker threads alive, so exit explicitly.
main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
