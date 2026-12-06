"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLink, Bento, BlockArt, Card, Coin, Gem, Icon, Kv, Notice, NumberControl, PageHeader, SmallCheck, Tag } from "@/components/zui/ui";
import { BorrowProgressDialog, LoanReceiptDialog, type LoanReceiptData } from "@/components/v3/LoanReceiptDialog";
import { usePassportStatus } from "@/components/v3/PassportImport";
import { useTxFlow } from "@/components/v3/TxModals";
import { buildBorrowProofKey } from "@/lib/site";
import { zuiToast } from "@/components/zui/Dialog";
import { useAppContext } from "@/components/WalletContext";
import { usePassportV3, screenTier, SCREEN_LABELS } from "@/lib/passport-v3";
import { useV3Account } from "@/lib/v3-account";
import { proveV3InWorker, type ProofV3, type ProofV3Stage } from "@/lib/prove-v3";
import { PriceMovedError, signAndSendChecked, signedTransferAmount, waitForFreshOraclePrice } from "@/lib/send-checked";
import { shortenHash } from "@/lib/amounts";
import { extractSentTxHash, loanSlugKey, recordLoanTx } from "@/lib/v3-tx";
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
  const router = useRouter();
  const { manifest, wallet, walletBusy, connectWallet, ledgerEpoch, ledgerTimestampSec, tourOpen, closeTour } = useAppContext();
  const flow = useTxFlow();
  const passport = usePassportV3();
  const passportStatus = usePassportStatus();
  const account = useV3Account(manifest, wallet?.address ?? null, passport);
  const [asset, setAsset] = useState<V3AssetInfo>(V3_ASSETS[0]);
  const [tierId, setTierId] = useState(0);
  const [amountInput, setAmountInput] = useState("100");
  const [days, setDays] = useState(30);
  const [policies, setPolicies] = useState<(TierPolicy | null)[]>([]);
  const [quote, setQuote] = useState<QuoteV3 | null>(null);
  const [vault, setVault] = useState<VaultState | null>(null);
  const [stage, setStage] = useState<string | null>(null);
  const [workerStage, setWorkerStage] = useState<ProofV3Stage | null>(null);
  const [proof, setProof] = useState<(ProofV3 & { key: string; expiry: bigint }) | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [borrowDialogOpen, setBorrowDialogOpen] = useState(false);
  const [receiptOpen, setReceiptOpen] = useState(false);
  const [done, setDone] = useState<(LoanReceiptData & { text: string }) | null>(null);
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

  const passportReady = Boolean(
    passportStatus && passportStatus.rootActive === true && !passportStatus.expired && passportStatus.ownerOk
  );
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
    passport
      ? buildBorrowProofKey({
          leafHex: passport.envelope.leafHex,
          ownerBindingHex: passport.envelope.owner.bindingHex,
          requestUsd: quote ? withHeadroom(quote.request_usd).toString() : "",
          priceTimestamp: quote ? quote.price_timestamp.toString() : "",
        })
      : "",
  ].join(":");
  const latestProofKeyRef = useRef(proofKey);
  latestProofKeyRef.current = proofKey;
  const passportReadyRef = useRef(passportReady);
  passportReadyRef.current = passportReady;
  const proveAbortRef = useRef<AbortController | null>(null);
  useEffect(() => () => proveAbortRef.current?.abort(), []);
  const nowSec = BigInt(ledgerTimestampSec);
  const validProof = proof && proof.key === proofKey && passportReady && proof.expiry > nowSec + 60n ? proof : null;

  const prove = async () => {
    if (!ready || !passport || !passportReady || !terms || !policy || !amount || !wallet || !quote || account.riskUsd === null) {
      return;
    }
    proveAbortRef.current?.abort();
    const ac = new AbortController();
    proveAbortRef.current = ac;
    const capturedKey = proofKey;
    setErr(null);
    setDone(null);
    setReceiptOpen(false);
    setBorrowDialogOpen(true);
    setWorkerStage("verifying_artifacts");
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
      if (ac.signal.aborted || latestProofKeyRef.current !== capturedKey) return;
      const res = await proveV3InWorker(
        witness as Record<string, string | string[] | number[]>,
        (msg, st) => {
          if (ac.signal.aborted || latestProofKeyRef.current !== capturedKey) return;
          setStage(msg);
          if (st) setWorkerStage(st);
        },
        ac.signal
      );
      if (ac.signal.aborted || latestProofKeyRef.current !== capturedKey || !passportReadyRef.current) {
        return;
      }
      setProof({ ...res, key: capturedKey, expiry });
    } catch (e) {
      if ((e as { name?: string })?.name === "AbortError") return;
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      if (proveAbortRef.current === ac) {
        proveAbortRef.current = null;
        setStage(null);
        setWorkerStage(null);
      }
    }
  };

  const borrow = async () => {
    if (!ready || !wallet || !validProof || !passportReady || !amount || !quote) return;
    const capturedKey = proofKey;
    const capturedWallet = wallet.address;
    setErr(null);
    setReceiptOpen(false);
    setBorrowDialogOpen(true);
    try {
      const marketId = manifest.contracts[asset.market].contractId;
      const readQuote = async () => {
        const q = (await marketClient(manifest, asset).quote({ tier_id: tierId, principal: amount, duration })).result;
        if (!q.isOk()) throw new Error(explainV3Error(q.unwrapErr?.() ?? q));
        return q.unwrap();
      };
      setBusy("borrow");
      await waitForFreshOraclePrice(async () => (await readQuote()).price_timestamp, () => setBusy("price"));
      if (latestProofKeyRef.current !== capturedKey || !passportReadyRef.current) {
        throw new Error("Loan inputs, passport status, or wallet changed before signing. Prove again to continue.");
      }
      setBusy("borrow");
      const m = marketClient(manifest, asset, capturedWallet);
      const tx = await m.borrow({
        borrower: capturedWallet,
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
      // The market locks the XLM it computes at execution; abort before sending if the
      // oracle price moved since simulation and the signed amount no longer matches.
      const sent = await signAndSendChecked(tx, async (signed) => {
        const signedXlm = signedTransferAmount(signed, capturedWallet, marketId);
        if (signedXlm !== null && (await readQuote()).required_xlm !== signedXlm) throw new PriceMovedError();
      });
      const loan = sent.result.unwrap();
      const txHash = extractSentTxHash(sent, tx);
      const slugId = loanSlugKey(asset.slug, loan.id);
      recordLoanTx(capturedWallet, slugId, "borrow", txHash);
      const receipt: LoanReceiptData & { text: string } = {
        text: `You received ${formatUnits(loan.net_received)} ${asset.symbol} and locked ${formatUnits(loan.locked_xlm)} XLM`,
        txHash,
        loanId: slugId,
        idNum: loan.id.toString(),
        assetSymbol: asset.symbol,
        tierName: TIERS[tierId].name,
        netReceived: formatUnits(loan.net_received),
        lockedXlm: formatUnits(loan.locked_xlm),
        totalDue: formatUnits(loan.principal + loan.interest + loan.premium),
        dueAt: fmtDate(loan.due_at),
        recordedAt: new Date().toLocaleString(),
        provingTimeMs: validProof.provingTimeMs,
      };
      setDone(receipt);
      setProof(null);
      setBorrowDialogOpen(false);
      setReceiptOpen(true);
      zuiToast(`Loan #${loan.id.toString()} opened: ${receipt.netReceived} ${asset.symbol}`);
      // The onboarding guide ends with the first loan.
      if (tourOpen) closeTour(true);
      void Promise.all([loadMarket(), account.refresh()]);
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
      await flow.run({
        title: `Adding ${asset.symbol} trustline`,
        summary: [
          { label: "Asset", value: asset.symbol },
          { label: "Action", value: "Enable Stellar SAC trustline" },
        ],
        steps: [
          `Build ${asset.symbol} changeTrust transaction`,
          "Sign in wallet",
          "Confirm trustline on Stellar",
        ],
        execute: async (advance) => {
          advance(1, "Waiting for wallet signature…");
          const txHash = await setupAsset(manifest, asset, wallet.address, null, assetBal.trustline);
          advance(2, "Confirming trustline on Stellar Testnet…");
          await account.refresh();
          const text = `Added ${asset.symbol} trustline`;
          return {
            title: `${asset.symbol} trustline receipt`,
            serial: `STELLAR TESTNET · TRUSTLINE / ${asset.symbol}`,
            headline: `Enabled ${asset.symbol} trustline`,
            rows: [{ label: "Asset", value: asset.symbol }],
            txHash,
            recordedAt: new Date().toLocaleString(),
            note: "Your wallet can now receive this borrowed asset.",
            completedTitle: "Trustline enabled",
            completedSteps: ["Built Stellar trustline transaction", "Signed in wallet & confirmed on-chain"],
            toastText: text,
          };
        },
      });
    } finally {
      setBusy(null);
    }
  };

  const liq = quote ? liquidationXlmPrice(quote.total_due, quote.debt_price, quote.required_xlm, quote.maintenance_bps) : null;
  const stale = quote ? nowSec - quote.price_timestamp > 900n : false;
  const ratioPct = quote ? quote.collateral_bps / 100 : Number(TIERS[tierId].terms.collateralBps) / 100;
  const allowance = passport ? BigInt(passport.envelope.attributes.allowance) : null;
  const creditAfter = usdLimitLeft !== null && quote ? usdLimitLeft - quote.request_usd : null;
  const proveDisabled =
    stage !== null ||
    busy !== null ||
    !quote ||
    stale ||
    !passportReady ||
    !gate?.unlocked ||
    screen.length > 0 ||
    shortXlm ||
    shortLiquidity ||
    shortReserve ||
    noTrustline ||
    account.riskUsd === null;

  return (
    <>
      <PageHeader
        page="borrow"
        kicker="Borrow & earn / New position"
        title="Take a loan"
        desc="Lock XLM and borrow one of four test assets. Your passport proves you pass the tier screen without showing your numbers."
      />
      {manifest && !ready && <Notice tone="warning">V3 markets are not in this deployment.</Notice>}
      {done ? (
        <Bento>
          <section className="z-card z-solid c12 z-row">
            <BlockArt />
            <div className="z-grow">
              <small>
                Transaction confirmed · {done.assetSymbol} loan #{done.idNum}
              </small>
              <div className="z-huge">
                +{done.netReceived} <span>{done.assetSymbol}</span>
              </div>
              <small>{done.text}.</small>
            </div>
            <div className="row wrap">
              <button type="button" className="z-invert" onClick={() => setReceiptOpen(true)}>
                Show receipt popup
              </button>
              <button
                type="button"
                className="primary"
                onClick={() =>
                  router.push(`/dashboard/loans/${done.loanId}?opened=1${done.txHash ? `&tx=${encodeURIComponent(done.txHash)}` : ""}`)
                }
              >
                Open loan #{done.idNum} <Icon name="arrow" />
              </button>
              {done.txHash && (
                <a className="v13-link" target="_blank" rel="noopener noreferrer" href={explorerTx(done.txHash)}>
                  View transaction <Icon name="external" />
                </a>
              )}
            </div>
          </section>
          <Card span={12} title="Borrow receipt" side={<Tag tone="green">Confirmed on Stellar</Tag>}>
            <Kv k="Loan account" v={`${done.assetSymbol} #${done.idNum}`} />
            <Kv k="Collateral tier" v={done.tierName} />
            <Kv k="Net received" v={`${done.netReceived} ${done.assetSymbol}`} />
            <Kv k="Locked collateral" v={`${done.lockedXlm} XLM`} />
            <Kv k="Total due at term" v={`${done.totalDue} ${done.assetSymbol}`} />
            <Kv k="Scheduled due date" v={done.dueAt} />
            {done.txHash && (
              <Kv
                k="Transaction"
                v={
                  <a className="v13-link" target="_blank" rel="noopener noreferrer" href={explorerTx(done.txHash)}>
                    {shortenHash(done.txHash)} <Icon name="external" />
                  </a>
                }
              />
            )}
            <div className="row wrap" style={{ marginTop: 14 }}>
              <ArrowLink href="/dashboard/loans">All loans</ArrowLink>
              <button type="button" className="small" onClick={() => setDone(null)}>
                Take another loan
              </button>
            </div>
          </Card>
        </Bento>
      ) : (
        <div className="bento v7-borrow-z v13-borrow">
        <div className="c7 z-stack">
          <Card
            span={12}
            data-tour="borrow-asset"
            title={
              <>
                <span className="z-no">01</span> Asset and amount
              </>
            }
            side={<Tag>Testnet</Tag>}
          >
            <div className="v7-amount">
              <div className="field">
                <label htmlFor="amount">You want to borrow ({asset.symbol})</label>
                <NumberControl id="amount" value={amountInput} onChange={setAmountInput} step={asset.key === "Eth" ? 0.01 : 10} label="borrowing amount" />
              </div>
              <div className="row">
                <Coin symbol={asset.symbol} big />
                <b>{asset.symbol}</b>
              </div>
            </div>
            <div className="z-choice z-asset-picker" role="group" aria-label="Borrowing asset">
              {V3_ASSETS.map((a) => (
                <button
                  key={a.key}
                  type="button"
                  className={`v7-asset z-asset-choice ${asset.key === a.key ? "selected" : ""}`}
                  aria-pressed={asset.key === a.key}
                  onClick={() => {
                    setAsset(a);
                    setAmountInput(formatUnits(a.sample, 7, 7).replace(/,/g, ""));
                  }}
                >
                  <Coin symbol={a.symbol} />
                  <span className="z-asset-copy">
                    <strong>{a.symbol}</strong>
                    <small>
                      {bal ? (bal.assets[a.key].trustline ? `${formatUnits(bal.assets[a.key].balance)} held` : "No trustline yet") : a.name}
                    </small>
                  </span>
                  <span className="z-asset-check" aria-hidden="true">
                    <SmallCheck />
                  </span>
                </button>
              ))}
            </div>
          </Card>

          <Card
            span={12}
            title={
              <>
                <span className="z-no">02</span> Term
              </>
            }
          >
            <div className="field">
              <label htmlFor="term">
                Loan term: <span id="termLabel">{days}</span> days, repay by {fmtDate(ledgerTimestampSec + days * 86400)}
              </label>
              <input id="term" type="range" min={7} max={180} value={days} onChange={(e) => setDays(Number(e.target.value))} />
              <div className="row between muted">
                <span>7 days</span>
                <span>180 days</span>
              </div>
              <div className="v10-term-presets" aria-label="Common loan terms">
                {[7, 30, 90, 180].map((d) => (
                  <button key={d} type="button" aria-pressed={days === d} onClick={() => setDays(d)}>
                    {d} days
                  </button>
                ))}
              </div>
            </div>
          </Card>

          <Card
            span={12}
            data-tour="borrow-tier"
            title={
              <>
                <span className="z-no">03</span> Collateral tier
              </>
            }
            side={<Tag>History-based</Tag>}
          >
            <div className="z-tier-picker" role="group" aria-label="Collateral tier">
              {gates.map((g, i) => {
                const t = policies[i]?.terms;
                const coll = t ? t.collateral_bps / 100 : Number(g.tier.terms.collateralBps) / 100;
                const apr = t ? t.apr_bps / 100 : Number(g.tier.terms.aprBps) / 100;
                const prem = t ? t.guarantee_apr_bps / 100 : Number(g.tier.terms.guaranteeAprBps) / 100;
                const minCount = t ? t.min_count : Number(g.tier.terms.minCount);
                const minVol = t ? t.min_volume_usd : g.tier.terms.minVolumeUsd;
                return (
                  <button
                    key={g.tier.id}
                    type="button"
                    className={`tier-row z-tier-choice ${tierId === i ? "selected" : ""}`}
                    aria-pressed={tierId === i}
                    aria-disabled={!g.unlocked}
                    title={g.reason ?? undefined}
                    onClick={() => g.unlocked && setTierId(i)}
                  >
                    <span className="z-tier-name">
                      <span className="z-tier-gem">
                        <Gem i={i} />
                      </span>
                      <span>
                        <strong>{g.tier.name}</strong>
                        <small className={g.unlocked ? "green" : "muted"}>
                          {g.unlocked ? (
                            "History met"
                          ) : (
                            <>
                              <Icon name="lock" /> History required
                            </>
                          )}
                        </small>
                      </span>
                    </span>
                    <span className="z-tier-value">
                      <small>Collateral</small>
                      <strong>
                        {coll}
                        <span>%</span>
                      </strong>
                    </span>
                    <span className="z-tier-value z-tier-apr">
                      <small>APR{prem > 0 ? ` + ${prem}% cover` : ""}</small>
                      <strong>{apr}%</strong>
                    </span>
                    <span className="z-tier-check" aria-hidden="true">
                      <SmallCheck />
                    </span>
                    {minCount > 0 && (
                      <span className="z-tier-history">
                        {minCount} qualifying repayments · Over {formatUsd(minVol, 0)} repaid
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
            <small className="z-tier-note">
              Tiers unlock from the on-chain repayment history of your passport. History opens a tier; the passport screen and the shared credit
              limit still apply to each loan.
            </small>
          </Card>
        </div>

        <aside className="z-card c5 z-quote v7-quote" data-tour="borrow-action">
          <div className="z-head">
            <h2>Review quote</h2>
            <Tag tone="violet">Live</Tag>
          </div>
          <div id="quote">
            <div className="quote-amount">
              <small>You lock</small>
              <div className="metric">
                {quote ? formatUnits(quote.required_xlm) : "—"} <span className="violet">XLM</span>
              </div>
              <small>
                {quote
                  ? `${formatUsd((quote.required_xlm * quote.xlm_price) / UNIT)} at XLM ${formatUsd(quote.xlm_price, 4)}${stale ? " (stale price)" : ""}`
                  : "Waiting for a live quote…"}
              </small>
              <div className="v13-ratio-rail" aria-label={`${ratioPct} percent collateral`}>
                <i style={{ width: `${Math.min(100, (ratioPct / 150) * 100)}%` }} />
              </div>
              <small>{ratioPct}% entry collateral ratio</small>
            </div>
            <Kv k="Principal" v={`${amount !== null ? formatUnits(amount) : "—"} ${asset.symbol}`} />
            <Kv k="Loan value" v={quote ? formatUsd(quote.request_usd) : "—"} />
            <Kv k="You receive" v={quote ? `${formatUnits(quote.net)} ${asset.symbol}` : "—"} />
            <Kv k="Reserve held in the vault" v={quote ? `${formatUnits(quote.reserve)} ${asset.symbol}` : "—"} />
            <Kv k="Fixed interest" v={quote ? `${formatUnits(quote.interest)} ${asset.symbol}` : "—"} />
            <Kv k="First-loss cover premium" v={quote ? `${formatUnits(quote.premium)} ${asset.symbol}` : "—"} />
            <Kv k="Term" v={`${days} days`} />
            <div className="rule" />
            <Kv k="Total to repay" v={quote ? `${formatUnits(quote.total_due)} ${asset.symbol}` : "—"} />
            <Kv k="Liquidation if XLM falls below" v={liq ? `$${liq.toFixed(4)}` : "—"} />
            <Kv k="Shared credit after loan" v={creditAfter !== null ? formatUsd(creditAfter > 0n ? creditAfter : 0n, 0) : allowance === null ? "Passport needed" : "—"} />
            <Notice tone="warning">
              Prices are live from the Reflector oracle and the quote refreshes every 30 s. The contract recomputes collateral at execution and
              refuses if it needs more than 3% above this quote.
            </Notice>
          </div>

          {err && <Notice tone="danger">{err}</Notice>}

          {!wallet ? (
            <button type="button" className="primary block" onClick={() => void connectWallet()} disabled={walletBusy}>
              {walletBusy ? "Connecting…" : "Connect wallet"}
            </button>
          ) : !passport ? (
            <button type="button" className="primary block" onClick={() => router.push("/onboarding?next=/dashboard/borrow")}>
              Load a credit passport first
            </button>
          ) : (
            <div className="stack">
              {!gate?.unlocked && <Notice tone="warning">{gate?.reason}</Notice>}
              {screen.length > 0 && (
                <Notice tone="warning">Your passport does not pass this tier: {screen.map((s) => SCREEN_LABELS[s] ?? s).join("; ")}.</Notice>
              )}
              {shortXlm && quote && bal && (
                <Notice tone="warning">
                  You need {formatUnits(needXlm + bal.xlmReserve + FEE_BUFFER - bal.xlm)} more XLM (collateral with 3% price headroom, the account
                  reserve and fees).
                </Notice>
              )}
              {shortLiquidity && <Notice tone="warning">The {asset.symbol} vault has {formatUnits(seniorFree ?? 0n)} free for lending.</Notice>}
              {shortReserve && <Notice tone="warning">Not enough first-loss cover in the {asset.symbol} vault for this tier right now.</Notice>}
              {noTrustline && (
                <button type="button" className="block" onClick={trust} disabled={busy !== null}>
                  {busy === "trust" ? "Waiting for signature…" : `Add the ${asset.symbol} trustline (one signature)`}
                </button>
              )}
              {!validProof ? (
                <button type="button" className="primary block" onClick={prove} disabled={proveDisabled}>
                  {stage ?? "Prove that I qualify"}
                </button>
              ) : (
                <button type="button" className="primary block" onClick={borrow} disabled={busy !== null}>
                  {busy === "price"
                    ? "Waiting for the next XLM price from the oracle…"
                    : busy === "borrow"
                      ? "Simulating, then waiting for your signature…"
                      : `Borrow: lock XLM, get ${quote ? formatUnits(quote.net) : ""} ${asset.symbol}`}
                </button>
              )}
              {validProof && (
                <small>
                  Proof ready in {(validProof.provingTimeMs / 1000).toFixed(1)} s, verified locally. Bound to this asset, amount, term, tier, wallet
                  and history; valid until {new Date(Number(validProof.expiry) * 1000).toLocaleTimeString()}.
                </small>
              )}
              {usdLimitLeft !== null && allowance !== null && (
                <small>
                  Credit left across all assets: {formatUsd(usdLimitLeft > 0n ? usdLimitLeft : 0n, 0)} of {formatUsd(allowance, 0)}. Open loans:{" "}
                  {openCount} of 8.
                </small>
              )}
            </div>
          )}
          <small>The proof is made in your browser. Income, debt and assets are not sent anywhere; the chain sees only the public signals.</small>
        </aside>
        </div>
      )}
      <BorrowProgressDialog
        open={borrowDialogOpen}
        onClose={() => setBorrowDialogOpen(false)}
        assetSymbol={asset.symbol}
        principalText={amount !== null ? formatUnits(amount) : amountInput || "0"}
        lockedXlmText={quote ? formatUnits(quote.required_xlm) : "0"}
        tierName={TIERS[tierId].name}
        days={days}
        totalDueText={quote ? formatUnits(quote.total_due) : "0"}
        stage={stage}
        workerStage={workerStage}
        busy={busy}
        hasProof={Boolean(validProof)}
        provingTimeMs={validProof?.provingTimeMs}
        err={err}
        onBorrow={() => void borrow()}
      />
      <LoanReceiptDialog
        open={receiptOpen}
        receipt={done}
        onClose={() => setReceiptOpen(false)}
        onOpenLoan={() => {
          if (!done) return;
          setReceiptOpen(false);
          router.push(`/dashboard/loans/${done.loanId}?opened=1${done.txHash ? `&tx=${encodeURIComponent(done.txHash)}` : ""}`);
        }}
      />
    </>
  );
}
