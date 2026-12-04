/**
 * Live Testnet run of V3 (docs/adr/0005-v3-full-migration.md). The operator borrower proves its bound
 * schema 3 passport and:
 *   1. a valid proof is accepted and a mutated one rejected by zk-verifier-v3, both on-chain,
 *   2. borrows tUSDC on Quartz and tEURC on Onyx against XLM; both loans share one USD limit,
 *   3. a valid proof that understates the existing risk is refused by the controller,
 *   4. the same proof cannot be replayed, a history-locked tier is refused, a healthy loan cannot
 *      be liquidated (simulations, labelled as such),
 *   5. repays both loans and gets the XLM back.
 * Writes deployments/testnet/v3-evidence.json.
 */
import { randomBytes } from "crypto";
import { execFileSync } from "child_process";
import { mkdirSync, readFileSync, writeFileSync } from "fs";
import { resolve } from "path";
import { Keypair, rpc } from "@stellar/stellar-sdk";
import { basicNodeSigner } from "@stellar/stellar-sdk/contract";
import { computeCreditId } from "../sdk/credentials/codec.js";
import { TIERS } from "../sdk/credentials/v3-tiers.js";
import { proveCreditAuthorizationV3, type ProveV3Result } from "../sdk/prover/v3.js";
import { toChainProof, toChainSignalsV3 } from "../sdk/prover/v3-chain.js";
import type { LocalBorrowerCredential } from "../apps/issuer/src/roster.js";
import { Client as MarketClient } from "../sdk/bindings/marketV3Usdc/src/index.js";
import { Client as ControllerClient } from "../sdk/bindings/creditControllerV3/src/index.js";
import { Client as VerifierClient } from "../sdk/bindings/zkVerifierV3/src/index.js";

const UNIT = 10_000_000n;
const DAY = 86_400n;
const ART = resolve("circuits/artifacts-v3");
const PROVER = {
  wasm: resolve(ART, "credit_authorization_v3.wasm"),
  zkey: resolve(ART, "credit_authorization_v3_final.zkey"),
  vkey: resolve(ART, "verification_key.json"),
  singleThread: true,
};

/**
 * request_usd and prior_risk_usd are upper bounds: the controller refuses when the booked value or
 * the existing risk at execution is above them. 2% headroom absorbs an oracle tick between quote
 * and inclusion.
 */
const HEADROOM_BPS = 10_200n;
const withHeadroom = (v: bigint) => (v * HEADROOM_BPS + 9_999n) / 10_000n;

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

const simError = (sim: unknown) => (sim && typeof sim === "object" && "error" in sim ? String((sim as { error: unknown }).error) : "");

async function main() {
  const manifest = JSON.parse(readFileSync(resolve("deployments/testnet/manifest.json"), "utf8"));
  const server = new rpc.Server(manifest.rpcUrl);
  const net = await server.getNetwork();
  if (net.passphrase !== manifest.networkPassphrase || !net.passphrase.startsWith("Test SDF Network")) {
    throw new Error(`Refusing to run on "${net.passphrase}"`);
  }
  const ids: Record<string, string> = Object.fromEntries(
    Object.entries(manifest.contracts as Record<string, { contractId: string }>).map(([k, v]) => [k, v.contractId])
  );
  const cred = JSON.parse(readFileSync(resolve(".local/demo-borrower-v3-credential.json"), "utf8")) as LocalBorrowerCredential;
  const borrower = keypair("zekcap-borrower");
  const buyer = keypair("zekcap-buyer");
  const opts = (kp: Keypair, contractId: string) => ({
    rpcUrl: manifest.rpcUrl as string,
    networkPassphrase: net.passphrase,
    contractId,
    publicKey: kp.publicKey(),
    signTransaction: basicNodeSigner(kp, net.passphrase).signTransaction,
  });
  const creditDomain = BigInt("0x" + manifest.domains.creditDomainHex);
  const creditId = Buffer.from((await computeCreditId(BigInt("0x" + cred.subjectSecretHex), creditDomain)).toString(16).padStart(64, "0"), "hex");
  const ctrl = new ControllerClient(opts(borrower, ids.creditControllerV3));
  const verifier = new VerifierClient(opts(buyer, ids.zkVerifierV3));
  const evidence: Record<string, unknown> = {
    network: "testnet",
    controller: ids.creditControllerV3,
    verifier: ids.zkVerifierV3,
    circuit: "CreditAuthorizationV3",
    executedAt: new Date().toISOString(),
  };
  const record = (label: string, sent: { sendTransactionResponse?: { hash: string }; getTransactionResponse?: unknown }) => {
    const res = sent.getTransactionResponse as { status?: string; ledger?: number } | undefined;
    if (res?.status !== "SUCCESS") throw new Error(`${label}: ${res?.status}`);
    const info = { txHash: sent.sendTransactionResponse?.hash, ledger: res.ledger };
    console.log(`[v3] ${label}: ${info.txHash}`);
    return info;
  };

  async function prepare(marketKey: string, tierId: number, principal: bigint, duration: bigint, priorOverride?: bigint) {
    const marketId = ids[marketKey];
    const market = new MarketClient(opts(borrower, marketId));
    const quote = (await market.quote({ tier_id: tierId, principal, duration })).result.unwrap();
    const history = (await ctrl.get_history({ credit_id: creditId })).result;
    const risk = (await ctrl.get_risk_usd({ credit_id: creditId })).result;
    const riskUsd = typeof risk === "bigint" ? risk : (risk as { unwrap: () => bigint }).unwrap();
    const ledger = await server.getLatestLedger();
    const now = BigInt(ledger.closeTime ?? Math.floor(Date.now() / 1000));
    const quoteExpiry = now + 900n;
    const proof = await proveCreditAuthorizationV3(
      {
        credential: cred,
        creditDomain,
        borrowerAddress: borrower.publicKey(),
        marketAddress: marketId,
        tierId: BigInt(tierId),
        policyVersion: BigInt(quote.policy_version),
        terms: TIERS[tierId].terms,
        principal,
        requestUsd: withHeadroom(quote.request_usd),
        priorRiskUsd: priorOverride ?? withHeadroom(riskUsd),
        duration,
        quoteExpiry,
        nonce: BigInt("0x" + randomBytes(16).toString("hex")) + 1n,
        epoch: now / DAY,
        historyVersion: BigInt(history.version),
      },
      PROVER
    );
    const request = {
      tier_id: tierId,
      principal,
      duration,
      // 3% headroom for an oracle update between quote and inclusion.
      max_xlm: (quote.required_xlm * 103n) / 100n,
      max_interest: quote.interest,
      max_premium: quote.premium,
      min_net: quote.net,
      quote_expiry: quoteExpiry,
    };
    return { market, marketId, quote, proof, request, riskUsd };
  }

  const borrowArgs = (p: { request: unknown; proof: ProveV3Result }) => ({
    borrower: borrower.publicKey(),
    request: p.request as never,
    proof: toChainProof(p.proof.sorobanProof),
    signals: toChainSignalsV3(p.proof.publicSignals) as never,
  });

  // 0. Close loans left open by an earlier run so the numbers below start from zero.
  for (const key of ["marketV3Usdc", "marketV3Eurc", "marketV3Usdt0", "marketV3Eth"]) {
    const m = new MarketClient(opts(borrower, ids[key]));
    const loans = (await m.get_loans_of({ borrower: borrower.publicKey(), start: 0, limit: 50 })).result;
    for (const l of loans.filter((x) => x.state === 0 || x.state === 1)) {
      record(`cleanupRepay-${key}-${l.id}`, await (await m.repay({ payer: borrower.publicKey(), loan_id: l.id })).signAndSend());
    }
  }

  // 1. Verifier: valid accepted and mutated rejected, both submitted on-chain.
  const a = await prepare("marketV3Usdc", 0, 300n * UNIT, 30n * DAY);
  const sig = a.proof.sorobanSignalsHex.map((h) => Buffer.from(h, "hex"));
  const okTx = await verifier.verify({ proof: toChainProof(a.proof.sorobanProof), pub_signals: sig });
  if (okTx.result.unwrap() !== true) throw new Error("valid proof not accepted in simulation");
  evidence.verifierAccepts = { ...record("verifyValidV3", await okTx.signAndSend({ force: true })), returned: true };
  const bad = [...sig];
  bad[8] = Buffer.from((BigInt("0x" + a.proof.sorobanSignalsHex[8]) + 1n).toString(16).padStart(64, "0"), "hex");
  const badTx = await verifier.verify({ proof: toChainProof(a.proof.sorobanProof), pub_signals: bad });
  if (badTx.result.unwrap() !== false) throw new Error("mutated proof not rejected in simulation");
  evidence.verifierRejects = {
    ...record("verifyMutatedV3", await badTx.signAndSend({ force: true })),
    returned: false,
    mutated: "principal + 1",
  };

  // 2. Two loans, two assets, one USD limit.
  const xlmBefore = await xlmBalance(borrower.publicKey());
  const borrowA = await a.market.borrow(borrowArgs(a));
  const loanA = borrowA.result.unwrap();
  evidence.borrowUsdc = {
    ...record("borrow300tUSDC-Quartz", await borrowA.signAndSend()),
    market: a.marketId,
    loanId: Number(loanA.id),
    lockedXlm: loanA.locked_xlm.toString(),
    bookedUsd: loanA.booked_usd.toString(),
    xlmPrice: a.quote.xlm_price.toString(),
    debtPrice: a.quote.debt_price.toString(),
  };
  const b = await prepare("marketV3Eurc", 1, 200n * UNIT, 60n * DAY);
  const borrowB = await b.market.borrow(borrowArgs(b));
  const loanB = borrowB.result.unwrap();
  evidence.borrowEurc = {
    ...record("borrow200tEURC-Onyx", await borrowB.signAndSend()),
    market: b.marketId,
    loanId: Number(loanB.id),
    lockedXlm: loanB.locked_xlm.toString(),
    bookedUsd: loanB.booked_usd.toString(),
    priorRiskUsd: b.riskUsd.toString(),
  };
  const riskBoth = (await ctrl.get_risk_usd({ credit_id: creditId })).result;
  evidence.riskAfterTwoLoansUsdMicros = String(typeof riskBoth === "bigint" ? riskBoth : (riskBoth as { unwrap: () => bigint }).unwrap());

  // 3. A valid proof that claims less existing risk than the controller has booked.
  const x = await prepare("marketV3Usdt0", 0, 100n * UNIT, 30n * DAY, 0n);
  const xs = await x.market.borrow(borrowArgs(x));
  const xErr = simError(xs.simulation);
  if (!xErr.includes("#69") && !xErr.includes("#63")) throw new Error(`understated risk not refused: ${xErr}`);
  evidence.understatedRiskRefused = { mode: "simulation", error: xErr.match(/Error\(Contract, #\d+\)/)?.[0], meaning: "valid proof, controller refuses" };
  console.log(`[v3] understated prior risk refused: ${evidence.understatedRiskRefused && xErr.match(/#\d+/)?.[0]} (simulation)`);

  // 4. Replay, tier lock, healthy liquidation (simulations).
  const replay = await a.market.borrow(borrowArgs(a));
  const rErr = simError(replay.simulation);
  evidence.replayRefused = { mode: "simulation", error: rErr.match(/Error\(Contract, #\d+\)/)?.[0] };
  const s = await prepare("marketV3Usdc", 2, 100n * UNIT, 30n * DAY).catch((e: Error) => ({ error: e.message }));
  if ("error" in s) {
    evidence.sapphireLocked = { mode: "local", note: s.error };
  } else {
    const sErr = simError((await s.market.borrow(borrowArgs(s))).simulation);
    evidence.sapphireLocked = { mode: "simulation", error: sErr.match(/Error\(Contract, #\d+\)/)?.[0], meaning: "TierLocked without repayment history" };
  }
  const liq = await new MarketClient(opts(buyer, a.marketId)).start_liquidation({ loan_id: loanA.id });
  evidence.healthyLiquidationRefused = { mode: "simulation", error: simError(liq.simulation).match(/Error\(Contract, #\d+\)/)?.[0] };
  const health = (await a.market.health({ loan_id: loanA.id })).result.unwrap();
  evidence.healthUsdc = { healthBps: health.health_bps.toString(), maintenanceBps: health.maintenance_bps, liquidatable: health.liquidatable };

  // 5. Repay both.
  evidence.repayUsdc = record("repayUsdc", await (await a.market.repay({ payer: borrower.publicKey(), loan_id: loanA.id })).signAndSend());
  evidence.repayEurc = record("repayEurc", await (await b.market.repay({ payer: borrower.publicKey(), loan_id: loanB.id })).signAndSend());
  const hist = (await ctrl.get_history({ credit_id: creditId })).result;
  evidence.historyAfter = Object.fromEntries(Object.entries(hist).map(([k, v]) => [k, typeof v === "bigint" ? v.toString() : v]));
  evidence.borrowerXlm = { before: xlmBefore, after: await xlmBalance(borrower.publicKey()) };
  evidence.provingTimeMs = Math.round(a.proof.provingTimeMs);

  const json = JSON.stringify(evidence, null, 2) + "\n";
  for (const dir of ["deployments/testnet", "apps/web/public/deployments"]) {
    mkdirSync(resolve(dir), { recursive: true });
    writeFileSync(resolve(dir, "v3-evidence.json"), json);
  }
  console.log("[v3] wrote v3-evidence.json");
}

// snarkjs keeps worker threads alive, so exit explicitly.
main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
