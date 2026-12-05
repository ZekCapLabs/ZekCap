"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useAppContext } from "@/components/WalletContext";
import { LoanTxLinks, STATE_LABEL } from "@/components/v3/LoanActions";
import { usePassportV3 } from "@/lib/passport-v3";
import { isOpen, useV3Account } from "@/lib/v3-account";
import { loanSlugKey } from "@/lib/v3-tx";
import { LoanState, TIERS, Tranche, V3_ASSETS, fmtDate, formatUnits, formatUsd, hasV3, vaultClient, withTimeout, type V3AssetInfo } from "@/lib/v3";
import { ArrowLink, Bento, Card, Coin, Kpi, Kv, Mark, Notice, PageHeader, Tag } from "@/components/zui/ui";
import { LoanChart } from "@/components/zui/LoanChart";

interface Position {
  asset: V3AssetInfo;
  tranche: Tranche;
  shares: bigint;
}

const PAGE_SIZE = 10;

export default function HistoryPage() {
  const { manifest, wallet } = useAppContext();
  const passport = usePassportV3();
  const account = useV3Account(manifest, wallet?.address ?? null, passport, {
    includeTxMap: true,
    txPageSize: 40,
    loanChunkSize: 25,
  });
  const [positions, setPositions] = useState<Position[] | null>(null);
  const [page, setPage] = useState(0);
  const [exporting, setExporting] = useState(false);
  const h = account.history;

  useEffect(() => {
    if (!hasV3(manifest) || !wallet) {
      setPositions(null);
      return;
    }
    let live = true;
    Promise.allSettled(
      V3_ASSETS.flatMap((asset) =>
        [Tranche.Senior, Tranche.Junior].map(async (tranche) => {
          const shares = (
            await withTimeout(
              vaultClient(manifest, asset).get_position({ owner: wallet.address, tranche }),
              8_000,
              `${asset.symbol} position`
            )
          ).result;
          return { asset, tranche, shares };
        })
      )
    )
      .then((results) => {
        if (!live) return;
        const ok = results
          .filter((r): r is PromiseFulfilledResult<Position> => r.status === "fulfilled")
          .map((r) => r.value)
          .filter((p) => p.shares > 0n);
        setPositions(ok);
      })
      .catch(() => live && setPositions([]));
    return () => {
      live = false;
    };
  }, [manifest, wallet]);

  const loans = useMemo(() => [...account.loans].sort((a, b) => Number(b.loan.opened_at - a.loan.opened_at)), [account.loans]);
  const totalPages = Math.max(1, Math.ceil(loans.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);
  const pageLoans = useMemo(
    () => loans.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE),
    [loans, safePage]
  );
  const repaid = loans.filter((r) => r.loan.state === LoanState.Repaid).length;
  const chartRows = [...loans].reverse().slice(-15);

  const exportCsv = async () => {
    setExporting(true);
    try {
      const fullList = account.hasMoreLoans ? await account.loadAllLoans() : loans;
      const head = ["asset", "loan_id", "tier", "principal", "booked_usd", "opened", "due", "closed", "state"];
      const iso = (sec: bigint) => new Date(Number(sec) * 1000).toISOString();
      const lines = fullList.map((r) =>
        [
          r.asset.symbol,
          r.loan.id.toString(),
          TIERS[r.loan.tier_id]?.name ?? "",
          formatUnits(r.loan.principal, 7, 7).replace(/,/g, ""),
          (Number(r.loan.booked_usd) / 1e6).toFixed(2),
          iso(r.loan.opened_at),
          iso(r.loan.due_at),
          r.loan.settled_at > 0n ? iso(r.loan.settled_at) : "",
          STATE_LABEL[r.loan.state],
        ].join(",")
      );
      const blob = new Blob([[head.join(","), ...lines].join("\n")], { type: "text/csv" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "zekcap-loans.csv";
      a.click();
      URL.revokeObjectURL(a.href);
    } finally {
      setExporting(false);
    }
  };

  return (
    <>
      <PageHeader
        page="history"
        kicker="Borrow & earn / Records"
        title="Activity"
        desc="Loans read from the four market contracts and your repayment record from the controller ledger. Nothing here can be edited."
        actions={
          <button type="button" className="small" onClick={() => void exportCsv()} disabled={loans.length === 0 || exporting}>
            {exporting ? "Exporting…" : "Export loan CSV"}
          </button>
        }
      />
      {!wallet && <Notice>Connect a wallet to see its loans.</Notice>}
      {account.error && <Notice tone="danger">Could not read the chain: {account.error}</Notice>}
      <Bento>
        <Kpi span={4} label="Loan records" value={String(loans.length).padStart(2, "0")} desc="Across four markets" shape="circle" />
        <Kpi span={4} label="Repaid" value={String(repaid).padStart(2, "0")} desc="Closed by repayment" shape="square" />
        <Kpi
          span={4}
          label="Liquidity positions"
          value={positions === null ? "—" : String(positions.length).padStart(2, "0")}
          desc="Nonzero vault shares"
          shape="triangle"
        />

        <Card
          span={12}
          title="Loan ledger"
          side={
            <small>
              {loans.length === 0
                ? "Read from the market contracts"
                : `Showing ${safePage * PAGE_SIZE + 1}–${Math.min((safePage + 1) * PAGE_SIZE, loans.length)} of ${loans.length}${account.hasMoreLoans ? "+" : ""}`}
            </small>
          }
        >
          {loans.length === 0 ? (
            <p className="empty">{account.loading ? "Reading four markets…" : wallet ? "No V3 loans for this wallet yet." : "No wallet connected."}</p>
          ) : (
            <>
              <div className="tablewrap">
                <table>
                  <thead>
                    <tr>
                      <th>Loan</th>
                      <th>Tier</th>
                      <th className="num">Principal</th>
                      <th>Opened</th>
                      <th>Due</th>
                      <th>Closed</th>
                      <th>Outcome</th>
                      <th>Tx</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pageLoans.map((r) => {
                      const tx = account.txMap[loanSlugKey(r.asset.slug, r.loan.id)];
                      return (
                      <tr key={`${r.asset.key}-${r.loan.id}`}>
                        <td>
                          <Link href={`/dashboard/loans/${r.asset.slug}-${r.loan.id}`}>
                            {r.asset.symbol} #{r.loan.id.toString()}
                          </Link>
                        </td>
                        <td>{TIERS[r.loan.tier_id]?.name}</td>
                        <td className="num">{formatUnits(r.loan.principal)}</td>
                        <td>{fmtDate(r.loan.opened_at)}</td>
                        <td>{fmtDate(r.loan.due_at)}</td>
                        <td>{r.loan.settled_at > 0n ? fmtDate(r.loan.settled_at) : "-"}</td>
                        <td>
                          <Tag tone={r.loan.state === LoanState.Repaid ? "green" : isOpen(r.loan) ? "violet" : "amber"}>
                            {STATE_LABEL[r.loan.state]}
                            {r.loan.settled_at > r.loan.due_at && r.loan.state === LoanState.Repaid ? " (late)" : ""}
                          </Tag>
                        </td>
                        <td>
                          <LoanTxLinks tx={tx} compact />
                          {(!tx || (!tx.repayTxHash && !tx.borrowTxHash && !tx.lastTxHash)) && "-"}
                        </td>
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {(totalPages > 1 || account.hasMoreLoans || account.hasMoreTxs) && (
                <div className="z-pager">
                  <div className="row wrap">
                    {totalPages > 1 && (
                      <>
                        <button type="button" className="small" onClick={() => setPage((p) => Math.max(0, p - 1))} disabled={safePage === 0}>
                          ← Previous
                        </button>
                        <small>
                          Page {safePage + 1} of {totalPages}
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
                  <div className="row wrap">
                    {account.hasMoreTxs && (
                      <button
                        type="button"
                        className="small"
                        onClick={() => void account.loadOlderTxs()}
                        disabled={account.loadingOlderTxs}
                      >
                        {account.loadingOlderTxs ? "Loading older tx hashes…" : "Load older tx hashes"}
                      </button>
                    )}
                    {account.hasMoreLoans && (
                      <button
                        type="button"
                        className="small"
                        onClick={() => void account.loadMoreLoans()}
                        disabled={account.loadingMore}
                      >
                        {account.loadingMore ? "Loading from chain…" : "Load more loans from chain"}
                      </button>
                    )}
                  </div>
                </div>
              )}
            </>
          )}
        </Card>

        <Card span={8} title="Principal trend" side={<small>Your loans, USD booked</small>}>
          <LoanChart rows={chartRows} />
        </Card>

        <Card span={4} title="Liquidity positions" side={<ArrowLink href="/vaults">Markets</ArrowLink>}>
          {positions && positions.length > 0 ? (
            <div className="z-list">
              {positions.map((p) => (
                <Link key={`${p.asset.key}-${p.tranche}`} href={`/vaults/${p.asset.slug}`}>
                  <Coin symbol={p.asset.symbol} />
                  <span>
                    <strong>{p.asset.symbol}</strong>
                    <small>{p.tranche === Tranche.Senior ? "Senior lend" : "Junior cover"}</small>
                  </span>
                  <strong>{formatUnits(p.shares)}</strong>
                </Link>
              ))}
            </div>
          ) : (
            <div className="z-next">
              <Mark kind="vault" />
              <h3>{positions === null ? (wallet ? "Reading vaults…" : "No wallet connected") : "No liquidity positions yet"}</h3>
              <p>Vault shares you hold appear here, in shares of each tranche.</p>
            </div>
          )}
        </Card>

        <Card span={12} title="Repayment record" side={<small>Controller ledger for your passport</small>}>
          {h ? (
            <>
              <Kv k="Qualifying principal repaid" v={formatUsd(h.qualified_principal_usd, 0)} />
              <Kv k="Qualifying loans" v={String(h.qualifying_count)} />
              <Kv k="Lifetime repaid" v={formatUsd(h.lifetime_repaid_usd, 0)} />
              <Kv k="Loans closed" v={String(h.total_closed)} />
              <Kv k="Late / defaults / liquidations" v={`${h.late_count} / ${h.default_count} / ${h.liquidation_count}`} />
            </>
          ) : (
            <p className="empty">
              {wallet ? (
                <>
                  Load your passport in <Link href="/onboarding">Getting started</Link> to see its record.
                </>
              ) : (
                "Connect a wallet and load a passport to see the record."
              )}
            </p>
          )}
          <small>
            A loan counts toward tiers when it is at least $100, runs at least 7 days, stays open at least 7 days and is repaid on time. Only one
            counting loan per asset can be open at a time. Lifetime totals include loans that do not count.
          </small>
        </Card>
      </Bento>
    </>
  );
}
