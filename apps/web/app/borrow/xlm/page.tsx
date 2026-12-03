"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, Lock, RefreshCw, Wallet } from "lucide-react";
import { useAppContext } from "@/components/WalletContext";
import { buildBrowserWitnessInput, deriveCreditIdHex, randomNonceDecimal } from "@/lib/passport";
import { createProtocolClients, type Policy } from "@/lib/rpc";
import { hexToBytes, toSorobanProofAndSignals } from "@/lib/proof-codec";
import { formatProtocolError } from "@/lib/errors";
import { safeRandomId } from "@/lib/crypto-safe";
import {
  LIVE_TIERS,
  LOCKED_TIERS,
  UNIT,
  XlmLoanStatus,
  fetchBalances,
  fmt7,
  fmtUsdPrice,
  hasXlmMarkets,
  liquidationPrice,
  loadTusdcInfo,
  parseTusdcInput,
  setupTusdc,
  xlmMarketClient,
  type Balances,
  type TierKey,
  type TusdcInfo,
  type XlmLoan,
  type XlmQuote,
} from "@/lib/xlm";
import type { ProverWorkerError, ProverWorkerProgress, ProverWorkerSuccess } from "@/workers/prover.worker";

/** XLM kept aside for fees and the account reserve. */
const XLM_RESERVE = 5n * UNIT;

interface OpenLoan {
  tier: TierKey;
  loan: XlmLoan;
  ratioBps: bigint | null;
  debtPrice: bigint | null;
}

const date = (sec: number | bigint) =>
  new Date(Number(sec) * 1000).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

export default function XlmBorrowPage() {
  const { manifest, wallet, walletBusy, connectWallet, passport, ledgerEpoch } = useAppContext();
  const [tusdc, setTusdc] = useState<TusdcInfo | null>(null);
  const [tier, setTier] = useState<TierKey>("Q");
  const [amountInput, setAmountInput] = useState("300");
  const [policy, setPolicy] = useState<Policy | null>(null);
  const [quote, setQuote] = useState<XlmQuote | null>(null);
  const [liquidity, setLiquidity] = useState<bigint | null>(null);
  const [balances, setBalances] = useState<Balances | null>(null);
  const [exposure, setExposure] = useState<bigint>(0n);
  const [loans, setLoans] = useState<OpenLoan[]>([]);
  const [proving, setProving] = useState(false);
  const [stage, setStage] = useState<string | null>(null);
  const [proof, setProof] = useState<(ProverWorkerSuccess & { key: string }) | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [done, setDone] = useState<{ text: string; txHash: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [topUp, setTopUp] = useState<Record<string, string>>({});

  const amount = useMemo(() => parseTusdcInput(amountInput), [amountInput]);
  const tierInfo = LIVE_TIERS.find((t) => t.key === tier)!;
  const ready = hasXlmMarkets(manifest);

  useEffect(() => {
    loadTusdcInfo().then(setTusdc);
  }, []);

  const loadQuote = useCallback(async () => {
    if (!manifest || !ready) return;
    const m = xlmMarketClient(manifest, tier);
    const clients = createProtocolClients(manifest);
    const marketId = manifest.contracts[tierInfo.contract].contractId;
    const [pol, pool] = await Promise.all([
      clients.policyRegistry.get_active_policy({ market: marketId }),
      m.get_pool(),
    ]);
    setPolicy(pol.result.unwrap());
    setLiquidity(pool.result.unwrap().available_liquidity);
    if (amount && amount > 0n) {
      const q = (await m.quote({ amount })).result;
      setQuote(q.isOk() ? q.unwrap() : null);
      if (!q.isOk()) setErr("The price feed is stale or unavailable right now. New loans are paused until it updates.");
    } else {
      setQuote(null);
    }
  }, [manifest, ready, tier, tierInfo.contract, amount]);

  const loadAccount = useCallback(async () => {
    if (!manifest || !wallet || !tusdc || !ready) return;
    setBalances(await fetchBalances(wallet.address, tusdc));
    if (passport) {
      const cid = await deriveCreditIdHex(passport, manifest.domains.creditDomainHex);
      const clients = createProtocolClients(manifest);
      setExposure((await clients.creditController.get_exposure({ credit_id: hexToBytes(cid) })).result);
    }
    const open: OpenLoan[] = [];
    for (const t of LIVE_TIERS) {
      const m = xlmMarketClient(manifest, t.key);
      const next = Number((await m.next_loan_id()).result);
      const ids = Array.from({ length: Math.min(next - 1, 60) }, (_, i) => BigInt(next - 1 - i));
      const found = await Promise.all(ids.map((id) => m.get_loan({ loan_id: id }).then((r) => r.result)));
      for (const r of found) {
        if (!r.isOk()) continue;
        const loan = r.unwrap();
        if (loan.borrower !== wallet.address || loan.status !== XlmLoanStatus.Active) continue;
        const h = (await m.health({ loan_id: loan.id })).result;
        open.push({
          tier: t.key,
          loan,
          ratioBps: h.isOk() ? h.unwrap().ratio_bps : null,
          debtPrice: h.isOk() ? h.unwrap().debt_price : null,
        });
      }
    }
    setLoans(open);
  }, [manifest, wallet, tusdc, ready, passport]);

  useEffect(() => {
    setErr(null);
    loadQuote().catch((e: unknown) => setErr(formatProtocolError(e)));
    const t = setInterval(() => loadQuote().catch(() => undefined), 30_000);
    return () => clearInterval(t);
  }, [loadQuote]);

  useEffect(() => {
    loadAccount().catch((e: unknown) => setErr(formatProtocolError(e)));
  }, [loadAccount]);

  const proofKey = `${tier}:${amount?.toString()}:${wallet?.address}:${policy?.version}:${ledgerEpoch}`;
  const validProof = proof && proof.key === proofKey ? proof : null;

  const failed = useMemo(() => {
    if (!passport || !policy || !amount) return [] as string[];
    const a = passport.envelope.attributes;
    const out: string[] = [];
    if (BigInt(a.income) < policy.min_income) out.push(`Income below ${fmt7(policy.min_income, 0)}`);
    if (BigInt(a.monthlyDebt) * 10_000n > BigInt(a.income) * BigInt(policy.max_dti_bps)) out.push("Debt above the allowed share of income");
    if (BigInt(a.assets) < policy.min_assets) out.push(`Assets below ${fmt7(policy.min_assets, 0)}`);
    if (amount > policy.max_principal) out.push(`Amount above ${fmt7(policy.max_principal, 0)}`);
    if (exposure + amount > BigInt(a.allowance)) out.push("Over your shared credit limit");
    if (ledgerEpoch > BigInt(a.expiryEpoch)) out.push("Passport expired");
    return out;
  }, [passport, policy, amount, exposure, ledgerEpoch]);

  const shortXlm = quote && balances ? balances.xlm < quote.collateral_xlm + XLM_RESERVE : false;
  const noTrustline = balances !== null && balances.tusdc === null;
  const shortLiquidity = amount !== null && liquidity !== null && amount > liquidity;

  const prove = async () => {
    if (!manifest || !passport || !policy || !amount || !wallet) return;
    setErr(null);
    setProving(true);
    setStage("Starting...");
    try {
      const marketId = manifest.contracts[tierInfo.contract].contractId;
      const witnessInput = await buildBrowserWitnessInput({
        cred: passport,
        creditDomainHex: manifest.domains.creditDomainHex,
        borrowerAddress: wallet.address,
        policy: {
          marketAddress: marketId,
          version: policy.version,
          minIncome: policy.min_income,
          maxDtiBps: policy.max_dti_bps,
          minAssets: policy.min_assets,
          collateralBps: policy.collateral_bps,
          aprBps: policy.apr_bps,
          durationSeconds: policy.duration_seconds,
          maxPrincipal: policy.max_principal,
        },
        amount,
        nonce: randomNonceDecimal(),
        epoch: ledgerEpoch,
      });
      const worker = new Worker(new URL("../../../workers/prover.worker.ts", import.meta.url));
      const reqId = safeRandomId();
      const res = await new Promise<ProverWorkerSuccess>((resolve, reject) => {
        worker.onmessage = (e: MessageEvent<ProverWorkerProgress | ProverWorkerSuccess | ProverWorkerError>) => {
          if (e.data.requestId !== reqId) return;
          if (e.data.type === "progress") setStage(e.data.message);
          else if (e.data.type === "success") {
            worker.terminate();
            resolve(e.data);
          } else {
            worker.terminate();
            reject(new Error(e.data.error));
          }
        };
        worker.onerror = (e) => {
          worker.terminate();
          reject(new Error(e.message || "The proof worker crashed."));
        };
        worker.postMessage({ requestId: reqId, witnessInput });
      });
      setProof({ ...res, key: proofKey });
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setStage(null);
      setProving(false);
    }
  };

  const borrow = async () => {
    if (!manifest || !wallet || !validProof || !amount || !quote) return;
    setBusy("borrow");
    setErr(null);
    try {
      const payload = toSorobanProofAndSignals(validProof.proof, validProof.publicSignals);
      const m = xlmMarketClient(manifest, tier, wallet.address);
      // 2% headroom for one oracle update between quote and inclusion
      const tx = await m.borrow({
        borrower: wallet.address,
        amount,
        max_collateral_xlm: (quote.collateral_xlm * 102n) / 100n,
        max_interest: quote.interest,
        proof: payload.proof,
        signals: payload.signals,
      });
      const sent = await tx.signAndSend();
      const loan = sent.result.unwrap();
      setDone({
        text: `You received ${fmt7(loan.principal)} tUSDC and locked ${fmt7(loan.collateral_xlm)} XLM`,
        txHash: sent.sendTransactionResponse?.hash ?? "",
      });
      setProof(null);
      await Promise.all([loadQuote(), loadAccount()]);
    } catch (e: unknown) {
      setErr(formatProtocolError(e));
    } finally {
      setBusy(null);
    }
  };

  const repay = async (o: OpenLoan) => {
    if (!manifest || !wallet) return;
    setBusy(`repay-${o.tier}-${o.loan.id}`);
    setErr(null);
    try {
      const sent = await (await xlmMarketClient(manifest, o.tier, wallet.address).repay({ borrower: wallet.address, loan_id: o.loan.id })).signAndSend();
      sent.result.unwrap();
      setDone({ text: `Repaid. ${fmt7(o.loan.collateral_xlm)} XLM is back in your wallet`, txHash: sent.sendTransactionResponse?.hash ?? "" });
      await Promise.all([loadQuote(), loadAccount()]);
    } catch (e: unknown) {
      setErr(formatProtocolError(e));
    } finally {
      setBusy(null);
    }
  };

  const addCollateral = async (o: OpenLoan) => {
    const extra = parseTusdcInput(topUp[`${o.tier}-${o.loan.id}`] ?? "");
    if (!manifest || !wallet || !extra || extra <= 0n) return;
    setBusy(`top-${o.tier}-${o.loan.id}`);
    setErr(null);
    try {
      const sent = await (await xlmMarketClient(manifest, o.tier, wallet.address).add_collateral({ borrower: wallet.address, loan_id: o.loan.id, amount: extra })).signAndSend();
      sent.result.unwrap();
      await loadAccount();
    } catch (e: unknown) {
      setErr(formatProtocolError(e));
    } finally {
      setBusy(null);
    }
  };

  const tusdcSetup = async (buy: string | null) => {
    if (!manifest || !wallet || !tusdc || !balances) return;
    setBusy("tusdc");
    setErr(null);
    try {
      await setupTusdc(manifest, tusdc, wallet.address, buy, balances.tusdc !== null);
      await loadAccount();
    } catch (e: unknown) {
      setErr(formatProtocolError(e));
    } finally {
      setBusy(null);
    }
  };

  const liqPrice =
    quote && amount ? liquidationPrice(amount, quote.collateral_xlm, quote.debt_price, quote.maintenance_bps) : null;
  const xlmUsd = quote ? Number(quote.xlm_price) / 1e14 : null;

  return (
    <div className="max-w-4xl mx-auto space-y-8">
      <header>
        <p className="font-mono text-xs uppercase tracking-[0.12em] text-[#86E8B7]">Borrow against XLM</p>
        <h1 className="mt-2 font-display text-3xl sm:text-4xl font-semibold text-[#DCD8B1]">
          Keep your XLM. Borrow tUSDC.
        </h1>
        <p className="mt-3 max-w-2xl text-sm leading-relaxed text-[#b5b08f]">
          Lock XLM as collateral and receive tUSDC. Your passport proves you qualify without showing your
          income. Repay on time and the same XLM comes back. If XLM falls too far before you repay or add
          more, anyone can buy your collateral at a 5% discount to close the loan.
        </p>
        <p className="mt-3 text-xs text-[#8a8569]">
          Stellar Testnet. tUSDC is a test token, not Circle USDC. Prices come live from the Reflector
          oracle; tUSDC uses the USDC feed.
        </p>
      </header>

      {!ready && (
        <div className="rounded-xl border border-[#4D1212] p-5 text-sm text-[#b5b08f]">
          The XLM markets are not in this deployment yet.
        </div>
      )}

      {err && (
        <div role="alert" className="flex gap-2 rounded-lg border border-rose-500/40 bg-rose-950/30 p-3 text-sm text-rose-200">
          <AlertTriangle aria-hidden="true" className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{err}</span>
        </div>
      )}

      {done && (
        <div className="rounded-xl border border-[#86E8B7]/35 bg-[#86E8B7]/[0.08] p-5">
          <CheckCircle2 aria-hidden="true" className="h-6 w-6 text-[#86E8B7]" />
          <p className="mt-2 text-[#DCD8B1]">{done.text}.</p>
          {done.txHash && (
            <a className="mt-2 inline-block text-sm text-[#86E8B7] underline underline-offset-4" target="_blank" rel="noopener noreferrer" href={`https://stellar.expert/explorer/testnet/tx/${done.txHash}`}>
              View transaction
            </a>
          )}
        </div>
      )}

      <section aria-labelledby="tier-title" className="space-y-3">
        <h2 id="tier-title" className="text-sm font-medium text-[#DCD8B1]">Choose a tier</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {LIVE_TIERS.map((t) => (
            <button
              key={t.key}
              onClick={() => setTier(t.key)}
              aria-pressed={tier === t.key}
              className={`rounded-xl border p-4 text-left transition-colors ${tier === t.key ? "border-[#86E8B7] bg-[#86E8B7]/[0.07]" : "border-[#4D1212] hover:border-[#6e2121]"}`}
            >
              <div className="text-sm font-semibold text-[#DCD8B1]">{t.name}</div>
              <div className="mt-1 font-mono text-2xl text-[#DCD8B1]">{t.collateralPct}%</div>
              <div className="text-xs text-[#8a8569]">collateral, open to new borrowers</div>
            </button>
          ))}
          {LOCKED_TIERS.map((t) => (
            <div key={t.name} className="rounded-xl border border-dashed border-[#4D1212] p-4 opacity-70">
              <div className="flex items-center gap-1.5 text-sm font-semibold text-[#b5b08f]">
                <Lock aria-hidden="true" className="h-3.5 w-3.5" /> {t.name}
              </div>
              <div className="mt-1 font-mono text-2xl text-[#8a8569]">{t.collateralPct}%</div>
              <div className="text-xs text-[#8a8569]">{t.rule}. Not live yet.</div>
            </div>
          ))}
        </div>
      </section>

      <section className="rounded-2xl border border-[#4D1212] bg-[#4D1212]/20 p-5 sm:p-7 space-y-5">
        <label className="block">
          <span className="text-sm text-[#DCD8B1]">Amount, tUSDC</span>
          <input
            value={amountInput}
            onChange={(e) => setAmountInput(e.target.value)}
            inputMode="decimal"
            className="mt-2 w-full rounded-lg border border-[#4D1212] bg-[#140708] px-4 py-3 font-mono text-lg text-[#DCD8B1] focus:border-[#86E8B7] focus:outline-none"
          />
        </label>

        <dl className="grid gap-x-8 gap-y-3 text-sm sm:grid-cols-2">
          <div className="flex justify-between"><dt className="text-[#8a8569]">You receive</dt><dd className="font-mono text-[#DCD8B1]">{amount ? `${fmt7(amount)} tUSDC` : "-"}</dd></div>
          <div className="flex justify-between"><dt className="text-[#8a8569]">You lock</dt><dd className="font-mono text-[#DCD8B1]">{quote ? `${fmt7(quote.collateral_xlm)} XLM` : "-"}</dd></div>
          <div className="flex justify-between"><dt className="text-[#8a8569]">Fixed interest ({policy ? (policy.apr_bps / 100).toFixed(0) : "-"}% a year)</dt><dd className="font-mono text-[#DCD8B1]">{quote ? `${fmt7(quote.interest)} tUSDC` : "-"}</dd></div>
          <div className="flex justify-between"><dt className="text-[#8a8569]">Repay by</dt><dd className="font-mono text-[#DCD8B1]">{policy ? date(Math.floor(Date.now() / 1000) + Number(policy.duration_seconds)) : "-"}</dd></div>
          <div className="flex justify-between"><dt className="text-[#8a8569]">Total to repay</dt><dd className="font-mono text-[#DCD8B1]">{quote && amount ? `${fmt7(amount + quote.interest)} tUSDC` : "-"}</dd></div>
          <div className="flex justify-between"><dt className="text-[#8a8569]">Liquidation if XLM falls below</dt><dd className="font-mono text-amber-200">{liqPrice ? `$${liqPrice.toFixed(4)}` : "-"}</dd></div>
        </dl>
        <p className="flex items-center gap-2 text-xs text-[#8a8569]">
          <RefreshCw aria-hidden="true" className="h-3 w-3" />
          {quote
            ? `XLM $${fmtUsdPrice(quote.xlm_price)}, tUSDC $${fmtUsdPrice(quote.debt_price)}, Reflector update ${new Date(Number(quote.price_timestamp) * 1000).toLocaleTimeString()}. Refreshes every 30 s. Liquidation at ${tierInfo.maintenancePct}% of the loan value.`
            : "Waiting for a live quote..."}
        </p>

        {!wallet ? (
          <button onClick={connectWallet} disabled={walletBusy} className="w-full rounded-lg bg-[#86E8B7] px-5 py-3 text-sm font-semibold text-[#140708] inline-flex items-center justify-center gap-2">
            <Wallet aria-hidden="true" className="h-4 w-4" /> Connect wallet
          </button>
        ) : !passport ? (
          <Link href="/passport" className="block w-full rounded-lg bg-[#86E8B7] px-5 py-3 text-center text-sm font-semibold text-[#140708]">
            Load a passport first
          </Link>
        ) : (
          <div className="space-y-3">
            {failed.length > 0 && <p className="text-sm text-amber-200">Not eligible: {failed.join("; ")}.</p>}
            {shortXlm && quote && <p className="text-sm text-amber-200">You need {fmt7(quote.collateral_xlm + XLM_RESERVE - (balances?.xlm ?? 0n))} more XLM (5 XLM stays for fees). Try a smaller amount.</p>}
            {shortLiquidity && <p className="text-sm text-amber-200">The {tierInfo.name} pool has {fmt7(liquidity ?? 0n, 0)} tUSDC free.</p>}
            {noTrustline && (
              <button onClick={() => tusdcSetup(null)} disabled={busy !== null} className="w-full rounded-lg border border-[#86E8B7]/60 px-5 py-3 text-sm text-[#86E8B7]">
                {busy === "tusdc" ? "Waiting for signature..." : "Add the tUSDC trustline (one signature)"}
              </button>
            )}
            {!validProof ? (
              <button
                onClick={prove}
                disabled={proving || busy !== null || !quote || failed.length > 0 || shortXlm || shortLiquidity || noTrustline}
                className="w-full rounded-lg bg-[#86E8B7] hover:bg-[#9ef0c6] disabled:opacity-40 px-5 py-3 text-sm font-semibold text-[#140708]"
              >
                {proving ? stage ?? "Proving..." : "Prove that I qualify"}
              </button>
            ) : (
              <button onClick={borrow} disabled={busy !== null} className="w-full rounded-lg bg-[#86E8B7] hover:bg-[#9ef0c6] disabled:opacity-40 px-5 py-3 text-sm font-semibold text-[#140708]">
                {busy === "borrow" ? "Waiting for signature..." : `Sign: lock XLM, get ${amount ? fmt7(amount) : ""} tUSDC`}
              </button>
            )}
            <p className="text-xs text-[#8a8569]">
              The proof is made in your browser; income, debt and assets are not sent anywhere. The contract
              recomputes the XLM amount at execution and refuses if it is more than 2% above this quote.
            </p>
          </div>
        )}
      </section>

      {wallet && (
        <section aria-labelledby="loans-title" className="space-y-3">
          <div className="flex items-baseline justify-between">
            <h2 id="loans-title" className="font-display text-xl font-semibold text-[#DCD8B1]">Your XLM loans</h2>
            {balances && (
              <span className="text-xs text-[#8a8569] font-mono">
                {fmt7(balances.xlm)} XLM · {balances.tusdc === null ? "no tUSDC trustline" : `${fmt7(balances.tusdc)} tUSDC`}
              </span>
            )}
          </div>
          {loans.length === 0 ? (
            <p className="text-sm text-[#8a8569]">No open XLM loans for this wallet.</p>
          ) : (
            <ul className="space-y-3">
              {loans.map((o) => {
                const due = o.loan.principal + o.loan.interest;
                const short = balances && balances.tusdc !== null && balances.tusdc < due ? due - balances.tusdc : 0n;
                const t = LIVE_TIERS.find((x) => x.key === o.tier)!;
                const liq = o.debtPrice ? liquidationPrice(o.loan.principal, o.loan.collateral_xlm, o.debtPrice, t.maintenancePct * 100) : null;
                const key = `${o.tier}-${o.loan.id}`;
                return (
                  <li key={key} className="rounded-xl border border-[#4D1212] p-4 sm:p-5 space-y-3">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <span className="text-[#DCD8B1]">{t.name} #{o.loan.id.toString()}: {fmt7(o.loan.principal)} tUSDC</span>
                      <span className={`font-mono text-sm ${o.ratioBps !== null && o.ratioBps < BigInt(t.maintenancePct * 100 + 1000) ? "text-amber-200" : "text-[#86E8B7]"}`}>
                        Health {o.ratioBps !== null ? `${(Number(o.ratioBps) / 100).toFixed(1)}%` : "unavailable"}
                      </span>
                    </div>
                    <dl className="grid gap-2 text-xs sm:grid-cols-4">
                      <div><dt className="text-[#8a8569]">Locked</dt><dd className="font-mono text-[#DCD8B1]">{fmt7(o.loan.collateral_xlm)} XLM</dd></div>
                      <div><dt className="text-[#8a8569]">To repay</dt><dd className="font-mono text-[#DCD8B1]">{fmt7(due)} tUSDC</dd></div>
                      <div><dt className="text-[#8a8569]">Due</dt><dd className="font-mono text-[#DCD8B1]">{date(o.loan.due_at)}</dd></div>
                      <div><dt className="text-[#8a8569]">Liquidation below</dt><dd className="font-mono text-amber-200">{liq ? `$${liq.toFixed(4)}` : "-"}</dd></div>
                    </dl>
                    <div className="flex flex-wrap items-center gap-2">
                      {short > 0n ? (
                        <button onClick={() => tusdcSetup(fmt7(short + UNIT, 7).replace(/,/g, ""))} disabled={busy !== null} className="rounded-lg border border-[#86E8B7]/60 px-4 py-2 text-sm text-[#86E8B7]">
                          {busy === "tusdc" ? "Waiting..." : `Buy ${fmt7(short + UNIT)} tUSDC with test XLM`}
                        </button>
                      ) : (
                        <button onClick={() => repay(o)} disabled={busy !== null} className="rounded-lg bg-[#86E8B7] px-4 py-2 text-sm font-semibold text-[#140708]">
                          {busy === `repay-${key}` ? "Waiting for signature..." : "Repay and get XLM back"}
                        </button>
                      )}
                      <input
                        aria-label="XLM to add"
                        placeholder="XLM to add"
                        value={topUp[key] ?? ""}
                        onChange={(e) => setTopUp({ ...topUp, [key]: e.target.value })}
                        className="w-32 rounded-lg border border-[#4D1212] bg-[#140708] px-3 py-2 font-mono text-sm text-[#DCD8B1]"
                      />
                      <button onClick={() => addCollateral(o)} disabled={busy !== null} className="rounded-lg border border-[#4D1212] px-4 py-2 text-sm text-[#DCD8B1]">
                        {busy === `top-${key}` ? "Waiting..." : "Add collateral"}
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          {xlmUsd !== null && <p className="text-xs text-[#8a8569]">XLM now ${xlmUsd.toFixed(4)} (Reflector, Testnet).</p>}
        </section>
      )}
    </div>
  );
}
