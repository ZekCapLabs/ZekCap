"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { safeDecodeParam, sanitizeTxHash } from "@/lib/site";
import { useAppContext } from "@/components/WalletContext";
import { LoanActions, LoanTxLinks, STATE_LABEL, TxNotice, loanDue } from "@/components/v3/LoanActions";
import { useTxFlow } from "@/components/v3/TxModals";
import {
  LoanState,
  TIERS,
  assetBySlug,
  assetIssuer,
  explainV3Error,
  explorerContract,
  explorerTx,
  fetchBalances,
  fmtDate,
  formatUnits,
  formatUsd,
  hasV3,
  marketClient,
  parseUnits,
  withTimeout,
  type WalletBalances,
} from "@/lib/v3";
import { shortenHash } from "@/lib/amounts";
import { extractSentTxHash, fetchV3LoanTxMap, loanSlugKey, recordLoanTx, type LoanTxSummary } from "@/lib/v3-tx";
import type { LoanRow } from "@/lib/v3-account";
import { ArrowLink, BlockArt, Bento, Card, Icon, Kv, Notice, PageHeader, Tag } from "@/components/zui/ui";

export default function LoanPage() {
  const params = useParams<{ id: string }>();
  const { manifest, wallet } = useAppContext();
  const flow = useTxFlow();
  const [row, setRow] = useState<LoanRow | null>(null);
  const [recovery, setRecovery] = useState<{ owed: bigint; paid: bigint } | null>(null);
  const [balances, setBalances] = useState<WalletBalances | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ text: string; txHash: string } | null>(null);
  const [txSummary, setTxSummary] = useState<LoanTxSummary | null>(null);
  const [openedBanner, setOpenedBanner] = useState<{ opened: boolean; txHash: string }>({ opened: false, txHash: "" });
  const [payInput, setPayInput] = useState("");
  const [paying, setPaying] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const q = new URLSearchParams(window.location.search);
    setOpenedBanner({ opened: q.get("opened") === "1", txHash: sanitizeTxHash(q.get("tx")) });
  }, []);

  const raw = safeDecodeParam(params.id);
  const dash = raw.lastIndexOf("-");
  const asset = dash > 0 ? assetBySlug(raw.slice(0, dash)) : null;
  const loanId = dash > 0 && /^\d+$/.test(raw.slice(dash + 1)) ? BigInt(raw.slice(dash + 1)) : null;

  const load = useCallback(async () => {
    if (!hasV3(manifest) || !asset || loanId === null) return;
    try {
      const m = marketClient(manifest, asset);
      const r = (await withTimeout(m.get_loan({ loan_id: loanId }), 10_000, `${asset.symbol} loan`)).result;
      if (!r.isOk()) throw new Error(explainV3Error(r.unwrapErr?.() ?? "Loan not found"));
      const loan = r.unwrap();
      const h =
        loan.state === LoanState.Active || loan.state === LoanState.Liquidating
          ? (await withTimeout(m.health({ loan_id: loanId }), 8_000, "loan health")).result
          : null;
      setRow({ asset, loan, health: h && h.isOk() ? h.unwrap() : null });
      const [rc, txMap] = await Promise.all([
        withTimeout(m.get_recovery({ loan_id: loanId }), 8_000, "recovery").then((res) => res.result),
        fetchV3LoanTxMap(manifest, loan.borrower, [{ asset, loan }], { limit: 40 }).catch(() => ({}) as Record<string, LoanTxSummary>),
      ]);
      setRecovery(rc ? { owed: rc.owed, paid: rc.paid } : null);
      setTxSummary(txMap[loanSlugKey(asset.slug, loan.id)] ?? null);
      if (wallet) setBalances(await fetchBalances(wallet.address, assetIssuer(manifest)));
    } catch (e) {
      setErr(explainV3Error(e));
    }
  }, [manifest, asset, loanId, wallet]);

  useEffect(() => {
    load();
  }, [load]);

  const payShortfall = async () => {
    if (!hasV3(manifest) || !wallet || !asset || loanId === null || !recovery) return;
    setPaying(true);
    setErr(null);
    try {
      const amount = payInput ? parseUnits(payInput, 7) : recovery.owed;
      if (amount <= 0n || amount > recovery.owed) throw new Error(`Enter an amount up to ${formatUnits(recovery.owed, 7, 7)}`);
      await flow.run({
        title: `Paying default shortfall · #${loanId.toString()}`,
        summary: [
          { label: "Loan account", value: `${asset.symbol} #${loanId.toString()}` },
          { label: "Shortfall payment", value: `${formatUnits(amount)} ${asset.symbol}` },
          { label: "Total owed", value: `${formatUnits(recovery.owed)} ${asset.symbol}` },
        ],
        steps: [
          "Simulate shortfall payment with market contract",
          "Sign in wallet",
          "Confirm recovery settlement on Stellar",
        ],
        execute: async (advance) => {
          const tx = await marketClient(manifest, asset, wallet.address).resolve_default({ payer: wallet.address, loan_id: loanId, amount });
          if (tx.simulation && "error" in tx.simulation) throw new Error(String(tx.simulation.error));
          advance(1, "Waiting for wallet signature…");
          const sent = await tx.signAndSend();
          advance(2, "Updating recovery ledger on Stellar Testnet…");
          const txHash = extractSentTxHash(sent, tx);
          recordLoanTx(wallet.address, loanSlugKey(asset.slug, loanId), "resolve_default", txHash);
          const text = `Paid ${formatUnits(amount)} ${asset.symbol} against the shortfall`;
          setMsg({ text, txHash });
          setPayInput("");
          await load();
          return {
            title: `Shortfall payment receipt`,
            serial: `STELLAR TESTNET · RECOVERY #${loanId.toString()}`,
            headline: `Paid ${formatUnits(amount)} ${asset.symbol}`,
            rows: [
              { label: "Loan account", value: `${asset.symbol} #${loanId.toString()}` },
              { label: "Paid now", value: `${formatUnits(amount)} ${asset.symbol}` },
              { label: "Remaining owed", value: `${formatUnits(recovery.owed - amount)} ${asset.symbol}` },
            ],
            txHash,
            recordedAt: new Date().toLocaleString(),
            note: recovery.owed - amount === 0n ? "Default fully resolved. Your passport can open new loans again." : "Partial recovery payment applied.",
            completedTitle: "Recovery payment complete",
            completedSteps: [
              "Simulated shortfall settlement",
              "Signed in wallet & confirmed on-chain",
            ],
            toastText: text,
          };
        },
      });
    } catch (e) {
      setErr(explainV3Error(e));
    } finally {
      setPaying(false);
    }
  };

  if (!asset || loanId === null) {
    return (
      <PageHeader
        page="loans"
        kicker="Positions"
        title="Loan not found"
        desc="Links look like /dashboard/loans/tusdc-1."
        actions={<ArrowLink href="/dashboard/loans">All loans</ArrowLink>}
      />
    );
  }
  const loan = row?.loan;
  const mine = loan && wallet && loan.borrower === wallet.address;
  const open = loan && (loan.state === LoanState.Active || loan.state === LoanState.Liquidating);
  const tier = loan ? TIERS[loan.tier_id] : null;
  const days = loan ? Number((loan.due_at - loan.opened_at) / 86_400n) : 0;
  const sym = asset.symbol;
  const borrowTx = openedBanner.txHash || txSummary?.borrowTxHash || "";
  const repayTx = txSummary?.repayTxHash || (loan?.state === LoanState.Repaid ? msg?.txHash ?? "" : "");
  const latestTx = msg?.txHash || txSummary?.lastTxHash || "";

  return (
    <>
      <PageHeader
        page="loans"
        kicker={`Positions / ${loan ? STATE_LABEL[loan.state] : "Loading"}`}
        title={`${sym} loan #${loanId.toString()}`}
        desc={loan ? `${tier?.name} tier · policy v${loan.policy_version} · opened ${fmtDate(loan.opened_at)}` : "Reading the market contract…"}
        actions={<ArrowLink href="/dashboard/loans">All loans</ArrowLink>}
      />
      {err && <Notice tone="danger">{err}</Notice>}
      {openedBanner.opened && loan && (
        <Notice tone="success">
          Loan #{loan.id.toString()} confirmed on Stellar ({formatUnits(loan.net_received)} {sym} received, {formatUnits(loan.locked_xlm)} XLM locked).{" "}
          {borrowTx && (
            <a className="v13-link" target="_blank" rel="noopener noreferrer" href={explorerTx(borrowTx)}>
              View transaction ({shortenHash(borrowTx)}) <Icon name="external" />
            </a>
          )}
        </Notice>
      )}
      <TxNotice msg={msg} />
      {loan && row && (
        <Bento>
          <section className="z-card z-solid c12 z-row">
            <BlockArt />
            <div className="z-grow">
              <small>{open ? "Outstanding principal" : "Original principal"}</small>
              <div className="z-huge">
                {formatUnits(loan.principal)} <span>{sym}</span>
              </div>
            </div>
            <div>
              <small>Scheduled due date</small>
              <div className="z-big">{fmtDate(loan.due_at)}</div>
              <small>
                {days} day term · {tier ? Number(tier.terms.aprBps) / 100 : "?"}% fixed APR
              </small>
            </div>
          </section>

          <Card span={4} title="Loan statement" side={<small>At origination</small>}>
            <Kv k="Collateral tier" v={tier?.name ?? "?"} />
            <Kv k="Term" v={`${days} days`} />
            <Kv k="Received after reserve" v={`${formatUnits(loan.net_received)} ${sym}`} />
            <Kv k="Interest (fixed)" v={`${formatUnits(loan.interest)} ${sym}`} />
            <Kv k="Cover premium" v={`${formatUnits(loan.premium)} ${sym}`} />
            <Kv k="Reserve" v={`${formatUnits(loan.reserve)} ${sym}`} />
            <Kv k="Booked value at opening" v={formatUsd(loan.booked_usd)} />
            {loan.settled_at > 0n && <Kv k="Closed" v={fmtDate(loan.settled_at)} />}
            {borrowTx && (
              <Kv
                k="Opening tx"
                v={
                  <a className="v13-link" target="_blank" rel="noopener noreferrer" href={explorerTx(borrowTx)}>
                    {shortenHash(borrowTx)} <Icon name="external" />
                  </a>
                }
              />
            )}
            {repayTx && (
              <Kv
                k="Repayment tx"
                v={
                  <a className="v13-link" target="_blank" rel="noopener noreferrer" href={explorerTx(repayTx)}>
                    {shortenHash(repayTx)} <Icon name="external" />
                  </a>
                }
              />
            )}
            {latestTx && latestTx !== borrowTx && latestTx !== repayTx && (
              <Kv
                k="Latest tx"
                v={
                  <a className="v13-link" target="_blank" rel="noopener noreferrer" href={explorerTx(latestTx)}>
                    {shortenHash(latestTx)} <Icon name="external" />
                  </a>
                }
              />
            )}
          </Card>

          <Card span={4} title="Collateral position">
            <div className="z-big">
              {formatUnits(loan.locked_xlm)} <span>XLM</span>
            </div>
            <Kv k="Entry collateral ratio" v={`${loan.collateral_bps / 100}%`} />
            <Kv k="Maintenance ratio" v={`${loan.maintenance_bps / 100}%`} />
            {row.health && (
              <Kv
                k="Health now"
                v={`${(Number(row.health.health_bps) / 100).toFixed(1)}%${row.health.liquidatable ? " (liquidatable)" : ""}${row.health.overdue ? " (overdue)" : ""}`}
              />
            )}
            {manifest && (
              <a className="v13-link" target="_blank" rel="noopener noreferrer" href={explorerContract(manifest.contracts[asset.market].contractId)}>
                Market contract on Stellar Expert <Icon name="external" />
              </a>
            )}
          </Card>

          <Card span={4} title="Repayment">
            <small>Total due at term</small>
            <div className="z-big">
              {formatUnits(loanDue(row))} <span>{sym}</span>
            </div>
            <Kv k="Principal" v={formatUnits(loan.principal)} />
            <Kv k="Interest and cover" v={formatUnits(loan.interest + loan.premium)} />
            <Kv k="Collateral to return" v={`${formatUnits(loan.locked_xlm)} XLM`} />
            {open && mine && manifest ? (
              <LoanActions
                manifest={manifest}
                wallet={wallet!.address}
                row={row}
                balances={balances}
                compact
                onDone={async (m) => {
                  setMsg(m);
                  await load();
                }}
              />
            ) : open ? (
              <small>Only the borrower wallet can repay or add collateral from here.</small>
            ) : (
              <div className="stack">
                <Tag tone={loan.state === LoanState.Repaid ? "green" : "amber"}>{STATE_LABEL[loan.state]}</Tag>
                <LoanTxLinks
                  tx={{
                    repayTxHash: repayTx || undefined,
                    borrowTxHash: borrowTx || undefined,
                    lastTxHash: latestTx || undefined,
                    actions: [],
                  }}
                />
              </div>
            )}
          </Card>

          {recovery && recovery.owed > 0n && wallet && manifest && (
            <Card span={12} title="Pay the shortfall">
              <p>
                The sale of the XLM did not cover this loan: {formatUnits(recovery.owed)} {sym} still owed, {formatUnits(recovery.paid)} paid.
                Until the shortfall is paid, the passport cannot open new loans (unresolved default). Anyone can pay; partial payments count.
              </p>
              <div className="row">
                <input
                  value={payInput}
                  onChange={(e) => setPayInput(e.target.value)}
                  inputMode="decimal"
                  aria-label={`Amount in ${sym}`}
                  placeholder={formatUnits(recovery.owed, 7, 7).replace(/,/g, "")}
                />
                <button type="button" className="primary" onClick={payShortfall} disabled={paying}>
                  {paying ? "Waiting for signature…" : "Pay"}
                </button>
              </div>
            </Card>
          )}

          <Card span={12}>
            <Notice tone="warning">
              Loans can be liquidated when collateral falls below the maintenance ratio or the loan is past due. Repayment does not need a fresh
              oracle price or a new proof.
            </Notice>
          </Card>
        </Bento>
      )}
      {!loan && !err && <p className="empty">Reading the market contract…</p>}
    </>
  );
}
