"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, Lock, RefreshCw, Wallet } from "lucide-react";
import { useAppContext } from "@/components/WalletContext";
import { usePassportV3, screenTier, SCREEN_LABELS } from "@/lib/passport-v3";
import { useV3Account } from "@/lib/v3-account";
import { proveV3InWorker, type ProofV3 } from "@/lib/prove-v3";
import { randomNonceDecimal } from "@/lib/passport";
import {
  DAY,
  TIERS,
  UNIT,
  V3_ASSETS,
  explainV3Error,
  explorerTx,
  fmtDate,
  formatUnits,
  formatUsd,
  hasV3,
  liquidationXlmPrice,
  marketClient,
  parseUnits,
  setupAsset,
  tierGates,
  tierRegistryClient,
  vaultClient,
  type QuoteV3,
  type TierPolicy,
  type V3AssetInfo,
  type VaultState,
} from "@/lib/v3";
import { buildCreditAuthV3Witness } from "../../../../../sdk/prover/v3-witness";
import { toChainProof, toChainSignalsV3 } from "../../../../../sdk/prover/v3-chain";
import type { TierTermsV3 } from "../../../../../sdk/credentials/v3";

/** XLM kept aside for fees on top of the account reserve. */
const FEE_BUFFER = 3n * UNIT;
/** The contract recomputes collateral at execution; accept up to 3% more XLM than quoted. */
const XLM_SLIPPAGE_PCT = 103n;
const QUOTE_TTL = 900n;
/**
 * request_usd and prior_risk_usd in the proof are upper bounds checked at execution. 2% headroom
 * absorbs an oracle tick between the quote and inclusion.
 */
const HEADROOM_BPS = 10_200n;
const withHeadroom = (v: bigint) => (v * HEADROOM_BPS + 9_999n) / 10_000n;

function termsFromChain(p: TierPolicy): TierTermsV3 {
  const t = p.terms;
  return {
    collateralBps: BigInt(t.collateral_bps),
    reserveBps: BigInt(t.reserve_bps),
    maintenanceBps: BigInt(t.maintenance_bps),
    aprBps: BigInt(t.apr_bps),
    guaranteeAprBps: BigInt(t.guarantee_apr_bps),
    minIncome: t.min_income,
    maxDtiBps: BigInt(t.max_dti_bps),
    minLiquid: t.min_liquid,
    minNetAssets: t.min_net_assets,
    minRelationshipDays: t.min_relationship_days,
    requiredFlags: BigInt(t.required_flags),
    maxRiskRatioBps: BigInt(t.max_risk_ratio_bps),
    haircutBps: BigInt(t.haircut_bps),
    maxLoanUsd: t.max_loan_usd,
    minDuration: t.min_duration,
    maxDuration: t.max_duration,
    minVolumeUsd: t.min_volume_usd,
    minCount: BigInt(t.min_count),
    historyRuleVersion: BigInt(t.history_rule_version),
  };
}

export default function BorrowV3Page() {
  const { manifest, wallet, walletBusy, connectWallet, ledgerEpoch, ledgerTimestampSec } = useAppContext();
  const passport = usePassportV3();
  const account = useV3Account(manifest, wallet?.address ?? null, passport);
  const [asset, setAsset] = useState<V3AssetInfo>(V3_ASSETS[0]);
  const [tierId, setTierId] = useState(0);
  const [amountInput, setAmountInput] = useState("100");
  const [days, setDays] = useState(30);
  const [policies, setPolicies] = useState<(TierPolicy | null)[]>([]);
  const [quote, setQuote] = useState<QuoteV3 | null>(null);
  const [vault, setVault] = useState<VaultState | null>(null);
  const [stage, setStage] = useState<string | null>(null);
  const [proof, setProof] = useState<(ProofV3 & { key: string; expiry: bigint }) | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [done, setDone] = useState<{ text: string; txHash: string; loanId?: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const ready = hasV3(manifest);
  const amount = useMemo(() => {
    try {
      return parseUnits(amountInput, asset.decimals);
    } catch {
      return null;
    }
  }, [amountInput, asset.decimals]);
  const duration = BigInt(days) * DAY;

  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get("asset");
    const a = V3_ASSETS.find((x) => x.slug === q);
    if (a) {
      setAsset(a);
      setAmountInput(formatUnits(a.sample, 7, 7).replace(/,/g, ""));
    }
  }, []);

  const loadMarket = useCallback(async () => {
    if (!ready) return;
    const reg = tierRegistryClient(manifest);
    const marketId = manifest.contracts[asset.market].contractId;
    const [pols, st] = await Promise.all([
      Promise.all(TIERS.map((t) => reg.get_active({ market: marketId, tier_id: t.id }).then((r) => (r.result.isOk() ? r.result.unwrap() : null)))),
      vaultClient(manifest, asset).get_state().then((r) => r.result),
    ]);
    setPolicies(pols);
    setVault(st);
    if (amount && amount > 0n) {
      const q = (await marketClient(manifest, asset).quote({ tier_id: tierId, principal: amount, duration })).result;
      if (q.isOk()) {
        setQuote(q.unwrap());
        setErr(null);
      } else {
        setQuote(null);
        setErr(explainV3Error(q.unwrapErr?.() ?? q));
      }
    } else setQuote(null);
  }, [ready, manifest, asset, tierId, amount, duration]);

  useEffect(() => {
    loadMarket().catch((e) => setErr(explainV3Error(e)));
    const t = setInterval(() => loadMarket().catch(() => undefined), 30_000);
    return () => clearInterval(t);
  }, [loadMarket]);

  const gates = useMemo(() => tierGates(account.history, policies), [account.history, policies]);
  const policy = policies[tierId] ?? null;
  const terms = policy ? termsFromChain(policy) : null;
  const openCount = account.loans.filter((l) => l.loan.state === 0 || l.loan.state === 1).length;

  const screen = useMemo(() => {
    if (!passport || !terms || !quote || account.riskUsd === null) return [] as string[];
    return screenTier(passport, terms, {
      requestUsd: withHeadroom(quote.request_usd),
      priorRiskUsd: withHeadroom(account.riskUsd),
      duration,
      epoch: ledgerEpoch,
    });
  }, [passport, terms, quote, account.riskUsd, duration, ledgerEpoch]);

  const bal = account.balances;
  const assetBal = bal?.assets[asset.key];
  const needXlm = quote ? (quote.required_xlm * XLM_SLIPPAGE_PCT) / 100n : 0n;
  const shortXlm = quote && bal ? bal.xlm < needXlm + bal.xlmReserve + FEE_BUFFER : false;
  const noTrustline = bal !== null && assetBal !== undefined && !assetBal.trustline;
  const seniorFree = vault ? vault.senior_cash : null;
  const juniorFree = vault ? vault.junior_cash - vault.junior_reserved : null;
  const shortLiquidity = amount !== null && seniorFree !== null && amount > seniorFree;
  const shortReserve = quote !== null && juniorFree !== null && quote.reserve > juniorFree;
  const gate = gates[tierId];
  const usdLimitLeft =
    passport && account.riskUsd !== null ? BigInt(passport.envelope.attributes.allowance) - account.riskUsd : null;

  const proofKey = [
    asset.key,
    tierId,
    amount?.toString(),
    days,
    wallet?.address,
    policy?.version,
    account.history?.version,
    account.riskUsd?.toString(),
    ledgerEpoch.toString(),
    passport?.envelope.rootHex,
  ].join(":");
  const nowSec = BigInt(ledgerTimestampSec);
  const validProof = proof && proof.key === proofKey && proof.expiry > nowSec + 60n ? proof : null;

  const prove = async () => {
    if (!ready || !passport || !terms || !policy || !amount || !wallet || !quote || account.riskUsd === null) return;
    setErr(null);
    setDone(null);
    setStage("Building the witness in your browser...");
    try {
      const expiry = BigInt(Math.floor(Date.now() / 1000)) + QUOTE_TTL;
      const witness = await buildCreditAuthV3Witness({
        credential: passport,
        creditDomain: BigInt("0x" + manifest.domains.creditDomainHex),
        borrowerAddress: wallet.address,
        marketAddress: manifest.contracts[asset.market].contractId,
        tierId: BigInt(tierId),
        policyVersion: BigInt(policy.version),
        terms,
        principal: amount,
        requestUsd: withHeadroom(quote.request_usd),
        priorRiskUsd: withHeadroom(account.riskUsd),
        duration,
        quoteExpiry: expiry,
        nonce: randomNonceDecimal(),
        epoch: ledgerEpoch,
        historyVersion: BigInt(account.history?.version ?? 0),
      });
      const res = await proveV3InWorker(witness as Record<string, string | string[] | number[]>, setStage);
      setProof({ ...res, key: proofKey, expiry });
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setStage(null);
    }
  };

  const borrow = async () => {
    if (!ready || !wallet || !validProof || !amount || !quote) return;
    setBusy("borrow");
    setErr(null);
    try {
      const m = marketClient(manifest, asset, wallet.address);
      const tx = await m.borrow({
        borrower: wallet.address,
        request: {
          tier_id: tierId,
          principal: amount,
          duration,
          max_xlm: needXlm,
          max_interest: quote.interest,
          max_premium: quote.premium,
          min_net: quote.net,
          quote_expiry: validProof.expiry,
        },
        proof: toChainProof(validProof.sorobanProofHex),
        signals: toChainSignalsV3(validProof.publicSignals),
      });
      if (tx.simulation && "error" in tx.simulation) throw new Error(String(tx.simulation.error));
      const sent = await tx.signAndSend();
      const loan = sent.result.unwrap();
      setDone({
        text: `You received ${formatUnits(loan.net_received)} ${asset.symbol} and locked ${formatUnits(loan.locked_xlm)} XLM`,
        txHash: sent.sendTransactionResponse?.hash ?? "",
        loanId: `${asset.slug}-${loan.id}`,
      });
      setProof(null);
      await Promise.all([loadMarket(), account.refresh()]);
    } catch (e) {
      setErr(explainV3Error(e));
    } finally {
      setBusy(null);
    }
  };

  const trust = async () => {
    if (!ready || !wallet || !assetBal) return;
    setBusy("trust");
    setErr(null);
    try {
      await setupAsset(manifest, asset, wallet.address, null, assetBal.trustline);
      await account.refresh();
    } catch (e) {
      setErr(explainV3Error(e));
    } finally {
      setBusy(null);
    }
  };

  const liq = quote ? liquidationXlmPrice(quote.total_due, quote.debt_price, quote.required_xlm, quote.maintenance_bps) : null;
  const stale = quote ? nowSec - quote.price_timestamp > 900n : false;

  return (
    <div className="max-w-5xl mx-auto space-y-8">
      <header>
        <p className="font-mono text-xs uppercase tracking-[0.12em] text-[#86E8B7]">Borrow against XLM</p>
        <h1 className="mt-2 font-display text-3xl sm:text-4xl font-semibold text-[#DCD8B1]">Take a loan</h1>
        <p className="mt-3 max-w-2xl text-sm leading-relaxed text-[#b5b08f]">
          Lock XLM and borrow one of four test assets. Your passport proves you pass the tier screen without
          showing your numbers. All loans of one passport share one USD credit limit across assets.
        </p>
        <p className="mt-2 text-xs text-[#8a8569]">
          Stellar Testnet. tUSDC, tEURC, tUSDT0 and tETH are project-issued test tokens, not the real assets.
          Prices come live from the Reflector oracle.
        </p>
      </header>

      {!ready && <div className="rounded-xl border border-[#4D1212] p-5 text-sm text-[#b5b08f]">V3 markets are not in this deployment.</div>}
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
          <div className="mt-2 flex gap-4 text-sm">
            {done.txHash && (
              <a className="text-[#86E8B7] underline underline-offset-4" target="_blank" rel="noopener noreferrer" href={explorerTx(done.txHash)}>
                View transaction
              </a>
            )}
            {done.loanId && (
              <Link className="text-[#86E8B7] underline underline-offset-4" href={`/dashboard/loans/${done.loanId}`}>
                Open the loan
              </Link>
            )}
          </div>
        </div>
      )}

      <section aria-labelledby="asset-title" className="space-y-3">
        <h2 id="asset-title" className="text-sm font-medium text-[#DCD8B1]">1. Asset</h2>
        <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
          {V3_ASSETS.map((a) => (
            <button
              key={a.key}
              onClick={() => {
                setAsset(a);
                setAmountInput(formatUnits(a.sample, 7, 7).replace(/,/g, ""));
              }}
              aria-pressed={asset.key === a.key}
              className={`rounded-xl border p-4 text-left transition-colors ${asset.key === a.key ? "border-[#86E8B7] bg-[#86E8B7]/[0.07]" : "border-[#4D1212] hover:border-[#6e2121]"}`}
            >
              <div className="font-mono text-lg text-[#DCD8B1]">{a.symbol}</div>
              <div className="text-xs text-[#8a8569]">{a.name}, test token</div>
              {bal && (
                <div className="mt-1 text-xs text-[#b5b08f] font-mono">
                  {bal.assets[a.key].trustline ? `${formatUnits(bal.assets[a.key].balance)} held` : "no trustline"}
                </div>
              )}
            </button>
          ))}
        </div>
      </section>

      <section aria-labelledby="tier-title" className="space-y-3">
        <h2 id="tier-title" className="text-sm font-medium text-[#DCD8B1]">2. Tier</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {gates.map((g, i) => {
            const t = policies[i]?.terms;
            const coll = t ? t.collateral_bps / 100 : Number(g.tier.terms.collateralBps) / 100;
            const apr = t ? t.apr_bps / 100 : Number(g.tier.terms.aprBps) / 100;
            const prem = t ? t.guarantee_apr_bps / 100 : Number(g.tier.terms.guaranteeAprBps) / 100;
            return (
              <button
                key={g.tier.id}
                onClick={() => g.unlocked && setTierId(i)}
                aria-pressed={tierId === i}
                aria-disabled={!g.unlocked}
                className={`rounded-xl border p-4 text-left transition-colors ${tierId === i ? "border-[#86E8B7] bg-[#86E8B7]/[0.07]" : g.unlocked ? "border-[#4D1212] hover:border-[#6e2121]" : "border-dashed border-[#4D1212] opacity-70 cursor-not-allowed"}`}
              >
                <div className="flex items-center gap-1.5 text-sm font-semibold text-[#DCD8B1]">
                  {!g.unlocked && <Lock aria-hidden="true" className="h-3.5 w-3.5" />} {g.tier.name}
                </div>
                <div className="mt-1 font-mono text-2xl text-[#DCD8B1]">{coll}%</div>
                <div className="text-xs text-[#8a8569]">
                  collateral, {apr}% APR{prem > 0 ? ` + ${prem}% cover` : ""}
                </div>
                {!g.unlocked && g.reason && <div className="mt-2 text-xs text-amber-200/90">{g.reason}</div>}
              </button>
            );
          })}
        </div>
        <p className="text-xs text-[#8a8569]">
          Tiers unlock from on-chain repayment history of your passport. History opens a tier; the passport screen
          and the shared credit limit still apply to each loan.
        </p>
      </section>

      <section className="rounded-2xl border border-[#4D1212] bg-[#4D1212]/20 p-5 sm:p-7 space-y-5">
        <h2 className="text-sm font-medium text-[#DCD8B1]">3. Amount and term</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block">
            <span className="text-sm text-[#DCD8B1]">Amount, {asset.symbol}</span>
            <input
              value={amountInput}
              onChange={(e) => setAmountInput(e.target.value)}
              inputMode="decimal"
              className="mt-2 w-full rounded-lg border border-[#4D1212] bg-[#140708] px-4 py-3 font-mono text-lg text-[#DCD8B1] focus:border-[#86E8B7] focus:outline-none"
            />
          </label>
          <label className="block">
            <span className="text-sm text-[#DCD8B1]">Term: {days} days</span>
            <input
              type="range"
              min={7}
              max={180}
              value={days}
              onChange={(e) => setDays(Number(e.target.value))}
              className="mt-5 w-full accent-[#86E8B7]"
            />
          </label>
        </div>

        <dl className="grid gap-x-8 gap-y-3 text-sm sm:grid-cols-2">
          <Row k="Loan value" v={quote ? formatUsd(quote.request_usd) : "-"} />
          <Row k="You lock" v={quote ? `${formatUnits(quote.required_xlm)} XLM` : "-"} />
          <Row k="You receive" v={quote ? `${formatUnits(quote.net)} ${asset.symbol}` : "-"} />
          <Row k="Reserve held in the vault" v={quote ? `${formatUnits(quote.reserve)} ${asset.symbol}` : "-"} />
          <Row k="Fixed interest" v={quote ? `${formatUnits(quote.interest)} ${asset.symbol}` : "-"} />
          <Row k="First-loss cover premium" v={quote ? `${formatUnits(quote.premium)} ${asset.symbol}` : "-"} />
          <Row k="Total to repay" v={quote ? `${formatUnits(quote.total_due)} ${asset.symbol}` : "-"} />
          <Row k="Repay by" v={fmtDate(ledgerTimestampSec + days * 86400)} />
          <Row k="Collateral / liquidation at" v={quote ? `${quote.collateral_bps / 100}% / ${quote.maintenance_bps / 100}%` : "-"} />
          <Row k="Liquidation if XLM falls below" v={liq ? `$${liq.toFixed(4)}` : "-"} warn />
        </dl>
        <p className="flex items-center gap-2 text-xs text-[#8a8569]">
          <RefreshCw aria-hidden="true" className="h-3 w-3" />
          {quote
            ? `XLM ${formatUsd(quote.xlm_price, 4)}, ${asset.symbol} ${formatUsd(quote.debt_price, 4)}, oracle time ${new Date(Number(quote.price_timestamp) * 1000).toLocaleTimeString()}${stale ? " (stale)" : ""}. Quote refreshes every 30 s.`
            : "Waiting for a live quote..."}
        </p>

        {!wallet ? (
          <button onClick={connectWallet} disabled={walletBusy} className="w-full rounded-lg bg-[#86E8B7] px-5 py-3 text-sm font-semibold text-[#140708] inline-flex items-center justify-center gap-2">
            <Wallet aria-hidden="true" className="h-4 w-4" /> Connect wallet
          </button>
        ) : !passport ? (
          <Link href="/onboarding?next=/dashboard/borrow" className="block w-full rounded-lg bg-[#86E8B7] px-5 py-3 text-center text-sm font-semibold text-[#140708]">
            Import a schema 3 passport first
          </Link>
        ) : (
          <div className="space-y-3">
            {usdLimitLeft !== null && (
              <p className="text-xs text-[#8a8569]">
                Credit limit left across all assets: {formatUsd(usdLimitLeft > 0n ? usdLimitLeft : 0n)} of{" "}
                {formatUsd(BigInt(passport.envelope.attributes.allowance))}. Open loans: {openCount} of 8.
              </p>
            )}
            {!gate?.unlocked && <p className="text-sm text-amber-200">{gate?.reason}</p>}
            {screen.length > 0 && (
              <p className="text-sm text-amber-200">Your passport does not pass this tier: {screen.map((s) => SCREEN_LABELS[s] ?? s).join("; ")}.</p>
            )}
            {shortXlm && quote && bal && (
              <p className="text-sm text-amber-200">
                You need {formatUnits(needXlm + bal.xlmReserve + FEE_BUFFER - bal.xlm)} more XLM (collateral with 3% price headroom, the account reserve and fees).
              </p>
            )}
            {shortLiquidity && <p className="text-sm text-amber-200">The {asset.symbol} vault has {formatUnits(seniorFree ?? 0n)} free for lending.</p>}
            {shortReserve && <p className="text-sm text-amber-200">Not enough first-loss cover in the {asset.symbol} vault for this tier right now.</p>}
            {noTrustline && (
              <button onClick={trust} disabled={busy !== null} className="w-full rounded-lg border border-[#86E8B7]/60 px-5 py-3 text-sm text-[#86E8B7]">
                {busy === "trust" ? "Waiting for signature..." : `Add the ${asset.symbol} trustline (one signature)`}
              </button>
            )}
            {!validProof ? (
              <button
                onClick={prove}
                disabled={stage !== null || busy !== null || !quote || stale || !gate?.unlocked || screen.length > 0 || shortXlm || shortLiquidity || shortReserve || noTrustline || account.riskUsd === null}
                className="w-full rounded-lg bg-[#86E8B7] hover:bg-[#9ef0c6] disabled:opacity-40 px-5 py-3 text-sm font-semibold text-[#140708]"
              >
                {stage ?? "Prove that I qualify"}
              </button>
            ) : (
              <button onClick={borrow} disabled={busy !== null} className="w-full rounded-lg bg-[#86E8B7] hover:bg-[#9ef0c6] disabled:opacity-40 px-5 py-3 text-sm font-semibold text-[#140708]">
                {busy === "borrow" ? "Simulating, then waiting for your signature..." : `Sign: lock XLM, get ${quote ? formatUnits(quote.net) : ""} ${asset.symbol}`}
              </button>
            )}
            {validProof && (
              <p className="text-xs text-[#8a8569]">
                Proof ready in {(validProof.provingTimeMs / 1000).toFixed(1)} s, verified locally. It is bound to this asset, amount, term,
                tier, wallet and your current history; changing any of them needs a new proof. Valid until{" "}
                {new Date(Number(validProof.expiry) * 1000).toLocaleTimeString()}.
              </p>
            )}
            <p className="text-xs text-[#8a8569]">
              The proof is made in your browser. Income, debt and assets are not sent anywhere; the chain sees only the
              18 public signals. The contract refuses if XLM needed rises more than 3% above this quote.
            </p>
          </div>
        )}
      </section>
    </div>
  );
}

function Row({ k, v, warn }: { k: string; v: string; warn?: boolean }) {
  return (
    <div className="flex justify-between gap-4">
      <dt className="text-[#8a8569]">{k}</dt>
      <dd className={`font-mono text-right ${warn ? "text-amber-200" : "text-[#DCD8B1]"}`}>{v}</dd>
    </div>
  );
}
