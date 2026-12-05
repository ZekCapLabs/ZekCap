"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAppContext } from "@/components/WalletContext";
import { LoanActions, LoanTxLinks, STATE_LABEL, TxNotice } from "@/components/v3/LoanActions";
import { usePassportV3 } from "@/lib/passport-v3";
import { isOpen, useV3Account, type LoanRow } from "@/lib/v3-account";
import { LoanState, TIERS, fmtDate, formatUnits } from "@/lib/v3";
import { ArrowLink, BlockArt, Bento, Card, Coin, Icon, Kpi, Notice, PageHeader, Tag } from "@/components/zui/ui";
import { usdWhole } from "@/components/zui/data";

type Filter = "all" | "active" | "closed";
const keyOf = (r: LoanRow) => `${r.asset.slug}-${r.loan.id}`;
const tone = (s: number) => (s === LoanState.Repaid ? "green" : s === LoanState.Active ? "violet" : "amber");

const LOANS_PAGE_SIZE = 10;

export default function MyLoansPage() {
  const router = useRouter();
  const { manifest, wallet, walletBusy, connectWallet } = useAppContext();
  const passport = usePassportV3();
  const account = useV3Account(manifest, wallet?.address ?? null, passport, {
    includeTxMap: true,
    txPageSize: 40,
    loanChunkSize: 25,
  });
  const [filter, setFilter] = useState<Filter>("all");
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [recentMsg, setRecentMsg] = useState<{ key: string; text: string; txHash: string } | null>(null);

  const loans = useMemo(() => [...account.loans].sort((a, b) => Number(b.loan.opened_at - a.loan.opened_at)), [account.loans]);
  const open = loans.filter((r) => isOpen(r.loan));
  const filtered = loans.filter((r) => filter === "all" || (filter === "active" ? isOpen(r.loan) : !isOpen(r.loan)));
  const totalPages = Math.max(1, Math.ceil(filtered.length / LOANS_PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);
  const pageRows = filtered.slice(safePage * LOANS_PAGE_SIZE, (safePage + 1) * LOANS_PAGE_SIZE);
  const sel = filtered.find((r) => keyOf(r) === selected) ?? pageRows[0] ?? null;
  const selKey = sel ? keyOf(sel) : null;
  const selTx = selKey ? account.txMap[selKey] : undefined;
  const t = sel ? TIERS[sel.loan.tier_id] : null;
  const days = sel ? Number((sel.loan.due_at - sel.loan.opened_at) / 86_400n) : 0;

  return (
    <>
      <PageHeader
        page="loans"
        kicker="Borrow & earn / Positions"
        title="My loans"
        desc="Track positions across the four markets and repay. Repayment never needs a new proof."
        actions={
          <button type="button" className="primary" onClick={() => router.push("/dashboard/borrow")}>
            New loan <Icon name="arrow" />
          </button>
        }
      />
      {!wallet && (
        <Notice>
          Connect a wallet to see its loans.{" "}
          <button type="button" className="small" onClick={() => void connectWallet()} disabled={walletBusy}>
            {walletBusy ? "Connecting…" : "Connect wallet"}
          </button>
        </Notice>
      )}
      {account.error && <Notice tone="danger">Could not read the chain: {account.error}</Notice>}
      <TxNotice msg={!selKey || recentMsg?.key !== selKey ? recentMsg : null} />
      <Bento>
        <Kpi span={4} label="Active principal" value={usdWhole(open.reduce((s, r) => s + r.loan.booked_usd, 0n))} desc="USD booked at origination" shape="circle" />
        <Kpi span={4} label="Active loans" value={String(open.length).padStart(2, "0")} desc="Open positions, max 8" shape="square" />
        <Kpi span={4} label="Closed loans" value={String(loans.length - open.length).padStart(2, "0")} desc="Repaid, defaulted or sold" shape="triangle" />

        <Card span={5}>
          <div className="v10-filter-line">
            <div className="tabs" aria-label="Filter loans">
              {(["all", "active", "closed"] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  className={filter === f ? "selected" : ""}
                  aria-pressed={filter === f}
                  onClick={() => {
                    setFilter(f);
                    setPage(0);
                  }}
                >
                  {f[0].toUpperCase() + f.slice(1)}
                </button>
              ))}
            </div>
            <small>
              {filtered.length} loan{filtered.length === 1 ? "" : "s"}
            </small>
          </div>
          {pageRows.map((r) => {
            const k = keyOf(r);
            const on = sel !== null && keyOf(sel) === k;
            return (
              <button key={k} type="button" className={`v10-loan-row ${on ? "selected" : ""}`} aria-pressed={on} onClick={() => setSelected(k)}>
                <Coin symbol={r.asset.symbol} big />
                <span className="v10-loan-row-copy">
                  <strong>
                    {r.asset.symbol} · {formatUnits(r.loan.principal)}
                  </strong>
                  <small>
                    #{r.loan.id.toString()} · {TIERS[r.loan.tier_id]?.name} · {fmtDate(r.loan.opened_at)}
                  </small>
                </span>
                <Tag tone={tone(r.loan.state)}>{STATE_LABEL[r.loan.state]}</Tag>
                <Icon name="arrow" />
              </button>
            );
          })}
          {(totalPages > 1 || account.hasMoreLoans) && (
            <div className="z-pager">
              <div className="row wrap">
                {totalPages > 1 && (
                  <>
                    <button type="button" className="small" onClick={() => setPage((p) => Math.max(0, p - 1))} disabled={safePage === 0}>
                      ← Prev
                    </button>
                    <small>
                      {safePage + 1} / {totalPages}
                    </small>
                    <button
                      type="button"
                      className="small"
                      onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
                      disabled={safePage >= totalPages - 1}
                    >
                      Next →
                    </button>
                  </>
                )}
              </div>
              {account.hasMoreLoans && (
                <button type="button" className="small" onClick={() => void account.loadMoreLoans()} disabled={account.loadingMore}>
                  {account.loadingMore ? "Loading…" : "Load more"}
                </button>
              )}
            </div>
          )}
          {filtered.length === 0 && (
            <p className="empty">
              {account.loading ? "Reading four markets…" : wallet ? "No matching loans." : "No wallet connected."}{" "}
              {!account.loading && wallet && <Link href="/dashboard/borrow">Take a loan</Link>}
            </p>
          )}
        </Card>

        <Card span={7} className="z-inspect">
          {sel && t ? (
            <>
              <div className="z-band">
                <BlockArt />
                <small>
                  Position / {sel.asset.symbol} #{sel.loan.id.toString()} · {STATE_LABEL[sel.loan.state]}
                </small>
                <div className="z-big">
                  {formatUnits(sel.loan.principal)} <span>{sel.asset.symbol}</span>
                </div>
                <small>{isOpen(sel.loan) ? "Outstanding principal" : "Principal at origination"}</small>
              </div>
              <div className="z-facts">
                {(
                  [
                    ["Due date", fmtDate(sel.loan.due_at)],
                    ["Term", `${days} days`],
                    ["Collateral tier", t.name],
                    ["Entry ratio", `${sel.loan.collateral_bps / 100}%`],
                    ["APR, fixed", `${Number(t.terms.aprBps) / 100}%`],
                    ["Locked collateral", `${formatUnits(sel.loan.locked_xlm)} XLM`],
                  ] as const
                ).map(([k, v]) => (
                  <div key={k}>
                    <small>{k}</small>
                    <strong>{v}</strong>
                  </div>
                ))}
              </div>
              {recentMsg && selKey === recentMsg.key && <TxNotice msg={recentMsg} />}
              {isOpen(sel.loan) && manifest && wallet && sel.loan.borrower === wallet.address && (
                <LoanActions
                  manifest={manifest}
                  wallet={wallet.address}
                  row={sel}
                  balances={account.balances}
                  compact
                  onDone={async (m) => {
                    setRecentMsg({ key: keyOf(sel), ...m });
                    await account.refresh();
                  }}
                />
              )}
              <LoanTxLinks tx={selTx} showHash />
              <ArrowLink href={`/dashboard/loans/${keyOf(sel)}`}>Full loan details</ArrowLink>
            </>
          ) : (
            <div className="empty">Select a loan to inspect its details.</div>
          )}
        </Card>
      </Bento>
    </>
  );
}
