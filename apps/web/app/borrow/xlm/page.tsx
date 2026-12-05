"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLink, Card, Gem, Icon, Kv, Notice, PageHeader, Tag } from "@/components/zui/ui";
import { useAppContext } from "@/components/WalletContext";
import { buildBrowserWitnessInput, deriveCreditIdHex, randomNonceDecimal } from "@/lib/passport";
import { createProtocolClients, type Policy } from "@/lib/rpc";
import { hexToBytes, toSorobanProofAndSignals } from "@/lib/proof-codec";
import { formatProtocolError } from "@/lib/errors";
import { PriceMovedError, signAndSendChecked, signedTransferAmount, waitForFreshOraclePrice } from "@/lib/send-checked";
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
  const router = useRouter();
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
    setErr(null);
    try {
      const payload = toSorobanProofAndSignals(validProof.proof, validProof.publicSignals);
      const marketId = manifest.contracts[tierInfo.contract].contractId;
      const readQuote = async () => {
        const q = (await xlmMarketClient(manifest, tier).quote({ amount })).result;
        if (!q.isOk()) throw new Error("The price feed is stale or unavailable right now. New loans are paused until it updates.");
        return q.unwrap();
      };
      setBusy("borrow");
      await waitForFreshOraclePrice(async () => (await readQuote()).price_timestamp, () => setBusy("price"));
      setBusy("borrow");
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
      // The market locks the XLM it computes at execution; abort before sending if the
      // oracle price moved since simulation and the signed amount no longer matches.
      const sent = await signAndSendChecked(tx, async (signed) => {
        const signedXlm = signedTransferAmount(signed, wallet.address, marketId);
        if (signedXlm !== null && (await readQuote()).collateral_xlm !== signedXlm) throw new PriceMovedError();
      });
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

  const row = (k: string, v: React.ReactNode) => <Kv k={k} v={v} />;

  return (
    <>
      <PageHeader
        page="borrow"
        kicker="Borrow / XLM slice"
        title="Keep your XLM. Borrow tUSDC."
        desc="Lock XLM as collateral and receive tUSDC. Your passport proves you qualify without showing your income. Repay on time and the same XLM comes back. If XLM falls too far before you repay or add more, anyone can buy your collateral at a 5% discount to close the loan."
        actions={<ArrowLink href="/dashboard/borrow">Four-asset borrow</ArrowLink>}
      />
      {!ready && <Notice tone="warning">The XLM markets are not in this deployment yet.</Notice>}
      {err && <Notice tone="danger">{err}</Notice>}
      {done && (
        <Notice tone="success">
          {done.text}.{" "}
          {done.txHash && (
            <a className="v13-link" target="_blank" rel="noopener noreferrer" href={`https://stellar.expert/explorer/testnet/tx/${done.txHash}`}>
              View transaction <Icon name="external" />
            </a>
          )}
        </Notice>
      )}
      <div className="bento v7-borrow-z v13-borrow">
        <div className="c7 z-stack">
          <Card span={12} title="Choose a tier" side={<Tag>XLM collateral</Tag>}>
            <div className="z-tier-picker" role="group" aria-label="Collateral tier">
              {LIVE_TIERS.map((t, i) => (
                <button
                  key={t.key}
                  type="button"
                  className={`tier-row z-tier-choice ${tier === t.key ? "selected" : ""}`}
                  aria-pressed={tier === t.key}
                  onClick={() => setTier(t.key)}
                >
                  <span className="z-tier-name">
                    <span className="z-tier-gem">
                      <Gem i={i} />
                    </span>
                    <span>
                      <strong>{t.name}</strong>
                      <small className="green">Open to new borrowers</small>
                    </span>
                  </span>
                  <span className="z-tier-value">
                    <small>Collateral</small>
                    <strong>
                      {t.collateralPct}
                      <span>%</span>
                    </strong>
                  </span>
                </button>
              ))}
              {LOCKED_TIERS.map((t, i) => (
                <button key={t.name} type="button" className="tier-row z-tier-choice" aria-disabled title={`${t.rule}. Not live yet.`}>
                  <span className="z-tier-name">
                    <span className="z-tier-gem">
                      <Gem i={LIVE_TIERS.length + i} />
                    </span>
                    <span>
                      <strong>{t.name}</strong>
                      <small className="muted">
                        <Icon name="lock" /> {t.rule}. Not live yet.
                      </small>
                    </span>
                  </span>
                  <span className="z-tier-value">
                    <small>Collateral</small>
                    <strong>
                      {t.collateralPct}
                      <span>%</span>
                    </strong>
                  </span>
                </button>
              ))}
            </div>
          </Card>

          {wallet && (
            <Card
              span={12}
              title="Your XLM loans"
              side={
                balances ? (
                  <small className="mono">
                    {fmt7(balances.xlm)} XLM · {balances.tusdc === null ? "no tUSDC trustline" : `${fmt7(balances.tusdc)} tUSDC`}
                  </small>
                ) : undefined
              }
            >
              {loans.length === 0 ? (
                <p className="empty">No open XLM loans for this wallet.</p>
              ) : (
                loans.map((o) => {
                  const due = o.loan.principal + o.loan.interest;
                  const short = balances && balances.tusdc !== null && balances.tusdc < due ? due - balances.tusdc : 0n;
                  const t = LIVE_TIERS.find((x) => x.key === o.tier)!;
                  const liq = o.debtPrice ? liquidationPrice(o.loan.principal, o.loan.collateral_xlm, o.debtPrice, t.maintenancePct * 100) : null;
                  const key = `${o.tier}-${o.loan.id}`;
                  const warn = o.ratioBps !== null && o.ratioBps < BigInt(t.maintenancePct * 100 + 1000);
                  return (
                    <div key={key} className="z-log-row">
                      <div className="row between">
                        <strong>
                          {t.name} #{o.loan.id.toString()}: {fmt7(o.loan.principal)} tUSDC
                        </strong>
                        <Tag tone={warn ? "amber" : "green"}>Health {o.ratioBps !== null ? `${(Number(o.ratioBps) / 100).toFixed(1)}%` : "unavailable"}</Tag>
                      </div>
                      <div className="z-facts">
                        {(
                          [
                            ["Locked", `${fmt7(o.loan.collateral_xlm)} XLM`],
                            ["To repay", `${fmt7(due)} tUSDC`],
                            ["Due", date(o.loan.due_at)],
                            ["Liquidation below", liq ? `$${liq.toFixed(4)}` : "-"],
                          ] as const
                        ).map(([k, v]) => (
                          <div key={k}>
                            <small>{k}</small>
                            <strong>{v}</strong>
                          </div>
                        ))}
                      </div>
                      <div className="row wrap">
                        {short > 0n ? (
                          <button type="button" onClick={() => tusdcSetup(fmt7(short + UNIT, 7).replace(/,/g, ""))} disabled={busy !== null}>
                            {busy === "tusdc" ? "Waiting…" : `Buy ${fmt7(short + UNIT)} tUSDC with test XLM`}
                          </button>
                        ) : (
                          <button type="button" className="primary" onClick={() => repay(o)} disabled={busy !== null}>
                            {busy === `repay-${key}` ? "Waiting for signature…" : "Repay and get XLM back"}
                          </button>
                        )}
                        <input
                          aria-label="XLM to add"
                          placeholder="XLM to add"
                          value={topUp[key] ?? ""}
                          onChange={(e) => setTopUp({ ...topUp, [key]: e.target.value })}
                          className="mono z-topup"
                        />
                        <button type="button" onClick={() => addCollateral(o)} disabled={busy !== null}>
                          {busy === `top-${key}` ? "Waiting…" : "Add collateral"}
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
              {xlmUsd !== null && <small>XLM now ${xlmUsd.toFixed(4)} (Reflector, Testnet).</small>}
            </Card>
          )}
        </div>

        <aside className="z-card c5 z-quote v7-quote">
          <div className="z-head">
            <h2>Loan quote</h2>
            <Tag tone="violet">{tierInfo.name}</Tag>
          </div>
          <label className="field">
            <span>Amount, tUSDC</span>
            <input value={amountInput} onChange={(e) => setAmountInput(e.target.value)} inputMode="decimal" className="mono" />
          </label>
          {row("You receive", amount ? `${fmt7(amount)} tUSDC` : "-")}
          {row("You lock", quote ? `${fmt7(quote.collateral_xlm)} XLM` : "-")}
          {row(`Fixed interest (${policy ? (policy.apr_bps / 100).toFixed(0) : "-"}% a year)`, quote ? `${fmt7(quote.interest)} tUSDC` : "-")}
          {row("Repay by", policy ? date(Math.floor(Date.now() / 1000) + Number(policy.duration_seconds)) : "-")}
          {row("Total to repay", quote && amount ? `${fmt7(amount + quote.interest)} tUSDC` : "-")}
          {row("Liquidation if XLM falls below", <span className="amber">{liqPrice ? `$${liqPrice.toFixed(4)}` : "-"}</span>)}
          <small>
            {quote
              ? `XLM $${fmtUsdPrice(quote.xlm_price)}, tUSDC $${fmtUsdPrice(quote.debt_price)}, Reflector update ${new Date(Number(quote.price_timestamp) * 1000).toLocaleTimeString()}. Refreshes every 30 s. Liquidation at ${tierInfo.maintenancePct}% of the loan value.`
              : "Waiting for a live quote…"}
          </small>

          {!wallet ? (
            <button type="button" className="primary block" onClick={connectWallet} disabled={walletBusy}>
              <Icon name="wallet" /> Connect wallet
            </button>
          ) : !passport ? (
            <button type="button" className="primary block" onClick={() => router.push("/profile")}>
              Load a passport first
            </button>
          ) : (
            <div className="stack">
              {failed.length > 0 && <Notice tone="warning">Not eligible: {failed.join("; ")}.</Notice>}
              {shortXlm && quote && (
                <Notice tone="warning">
                  You need {fmt7(quote.collateral_xlm + XLM_RESERVE - (balances?.xlm ?? 0n))} more XLM (5 XLM stays for fees). Try a smaller amount.
                </Notice>
              )}
              {shortLiquidity && (
                <Notice tone="warning">
                  The {tierInfo.name} pool has {fmt7(liquidity ?? 0n, 0)} tUSDC free.
                </Notice>
              )}
              {noTrustline && (
                <button type="button" className="block" onClick={() => tusdcSetup(null)} disabled={busy !== null}>
                  {busy === "tusdc" ? "Waiting for signature…" : "Add the tUSDC trustline (one signature)"}
                </button>
              )}
              {!validProof ? (
                <button
                  type="button"
                  className="primary block"
                  onClick={prove}
                  disabled={proving || busy !== null || !quote || failed.length > 0 || shortXlm || shortLiquidity || noTrustline}
                >
                  {proving ? (stage ?? "Proving…") : "Prove that I qualify"}
                </button>
              ) : (
                <button type="button" className="primary block" onClick={borrow} disabled={busy !== null}>
                  {busy === "price"
                    ? "Waiting for the next XLM price from the oracle…"
                    : busy === "borrow"
                      ? "Waiting for signature…"
                      : `Sign: lock XLM, get ${amount ? fmt7(amount) : ""} tUSDC`}
                </button>
              )}
              <small>
                The proof is made in your browser; income, debt and assets are not sent anywhere. The contract recomputes the XLM amount at
                execution and refuses if it is more than 2% above this quote.
              </small>
            </div>
          )}
          <small className="muted">Stellar Testnet. tUSDC is a test token, not Circle USDC. Prices come live from the Reflector oracle; tUSDC uses the USDC feed.</small>
        </aside>
      </div>
    </>
  );
}
