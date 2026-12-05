"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLink, Bar, Bento, Card, Icon, Notice, PageHeader, Tag } from "@/components/zui/ui";
import { useAppContext } from "@/components/WalletContext";
import { fetchWalletProtocolHistoryPage, type WalletActivityItem } from "@/lib/activity";
import { withTimeout } from "@/lib/v3";
import { deriveCreditIdHex } from "@/lib/passport";
import {
  createProtocolClients,
  LoanStatus,
  submitWithRestoreCheck,
  type Loan,
} from "@/lib/rpc";
import { hexToBytes } from "@/lib/proof-codec";
import { formatDueCountdown, formatZusd, isLoanPastDue, shortenHash } from "@/lib/amounts";
import { formatProtocolError } from "@/lib/errors";

interface LoanEntry {
  marketKey: "A" | "B";
  marketId: string;
  loan: Loan;
}

export default function PortfolioPage() {
  const {
    manifest,
    wallet,
    passport,
    ledgerTimestampSec,
    connectWallet,
    refreshWalletState,
    setActiveLoanCount,
  } = useAppContext();
  const [creditIdHex, setCreditIdHex] = useState<string>("");
  const [globalExp, setGlobalExp] = useState<bigint>(0n);
  const [expA, setExpA] = useState<bigint>(0n);
  const [expB, setExpB] = useState<bigint>(0n);
  const [loans, setLoans] = useState<LoanEntry[]>([]);
  const [activity, setActivity] = useState<WalletActivityItem[]>([]);
  const [activityCursor, setActivityCursor] = useState<string | null>(null);
  const [activityHasMore, setActivityHasMore] = useState(false);
  const [activityPage, setActivityPage] = useState(0);
  const [activityLoadingMore, setActivityLoadingMore] = useState(false);
  const [activityLoading, setActivityLoading] = useState(false);
  const [activityErr, setActivityErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<{ text: string; txHash: string } | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const refreshPortfolio = useCallback(async () => {
    if (!manifest) return;
    setLoading(true);
    setErrMsg(null);
    try {
      const clients = createProtocolClients(manifest);
      if (passport) {
        const cid = await deriveCreditIdHex(passport, manifest.domains.creditDomainHex);
        setCreditIdHex(cid);
        const cidBytes = hexToBytes(cid);
        const [gSim, aSim, bSim] = await Promise.all([
          clients.creditController.get_exposure({ credit_id: cidBytes }).then((tx) => tx.simulate()),
          clients.creditController
            .get_market_exposure({ market: manifest.contracts.marketA.contractId, credit_id: cidBytes })
            .then((tx) => tx.simulate()),
          clients.creditController
            .get_market_exposure({ market: manifest.contracts.marketB.contractId, credit_id: cidBytes })
            .then((tx) => tx.simulate()),
        ]);
        setGlobalExp(gSim.result);
        setExpA(aSim.result);
        setExpB(bSim.result);
      }

      const marketDefs = [
        { key: "A" as const, id: manifest.contracts.marketA.contractId, client: clients.marketA },
        { key: "B" as const, id: manifest.contracts.marketB.contractId, client: clients.marketB },
      ];
      const nextIds = await Promise.all(
        marketDefs.map(async (m) => ({
          ...m,
          nextId: (await (await m.client.next_loan_id()).simulate()).result,
        }))
      );

      const CONCURRENCY = 8;
      const MAX_LEGACY_SCAN = 40n;
      const gathered: LoanEntry[] = [];
      for (const m of nextIds) {
        const minId = m.nextId > MAX_LEGACY_SCAN ? m.nextId - MAX_LEGACY_SCAN : 1n;
        const ids: bigint[] = [];
        for (let id = m.nextId - 1n; id >= minId; id--) {
          ids.push(id);
        }
        for (let i = 0; i < ids.length; i += CONCURRENCY) {
          const batch = ids.slice(i, i + CONCURRENCY);
          const sims = await Promise.allSettled(
            batch.map(async (id) => await withTimeout((await m.client.get_loan({ loan_id: id })).simulate(), 8_000, "legacy loan"))
          );
          for (const res of sims) {
            if (res.status === "fulfilled" && res.value.result.isOk()) {
              const loan = res.value.result.unwrap();
              if (!wallet || loan.borrower === wallet.address) {
                gathered.push({ marketKey: m.key, marketId: m.id, loan });
              }
            }
          }
        }
      }
      setLoans(gathered);
      if (wallet) {
        setActiveLoanCount(gathered.filter((e) => Number(e.loan.status) === LoanStatus.Active).length);
      }

      if (wallet) {
        setActivityLoading(true);
        setActivityErr(null);
        setActivityPage(0);
        fetchWalletProtocolHistoryPage(manifest, wallet.address, { limit: 25 })
          .then((pg) => {
            setActivity(pg.items);
            setActivityCursor(pg.nextCursor);
            setActivityHasMore(pg.hasMore);
          })
          .catch((e: unknown) => setActivityErr(e instanceof Error ? e.message : String(e)))
          .finally(() => setActivityLoading(false));
      } else {
        setActivity([]);
        setActivityCursor(null);
        setActivityHasMore(false);
        setActivityErr(null);
      }
    } catch (err: unknown) {
      setErrMsg(formatProtocolError(err));
    } finally {
      setLoading(false);
    }
  }, [manifest, passport, wallet, setActiveLoanCount]);

  useEffect(() => {
    refreshPortfolio();
  }, [refreshPortfolio]);

  const handleRepay = async (entry: LoanEntry) => {
    if (!manifest || !wallet) return;
    const tag = `${entry.marketKey}-${entry.loan.id}`;
    setActionBusy(tag);
    setErrMsg(null);
    setStatusMsg(null);
    try {
      const clients = createProtocolClients(manifest, wallet.address);
      const mClient = entry.marketKey === "A" ? clients.marketA : clients.marketB;
      const assembled = await mClient.repay({
        borrower: wallet.address,
        loan_id: entry.loan.id,
      });
      const sent = await submitWithRestoreCheck(assembled);
      sent.result.unwrap();
      const txHash = sent.sendTransactionResponse?.hash ?? sent.getTransactionResponse?.txHash ?? "";
      await Promise.all([refreshPortfolio(), refreshWalletState()]);
      setStatusMsg({ text: `Loan repaid. Your collateral of ${formatZusd(entry.loan.collateral)} is back in your wallet.`, txHash });
    } catch (err: unknown) {
      setErrMsg(formatProtocolError(err));
    } finally {
      setActionBusy(null);
    }
  };

  const handleSettleDefault = async (entry: LoanEntry) => {
    if (!manifest || !wallet) return;
    const tag = `settle-${entry.marketKey}-${entry.loan.id}`;
    setActionBusy(tag);
    setErrMsg(null);
    setStatusMsg(null);
    try {
      const clients = createProtocolClients(manifest, wallet.address);
      const mClient = entry.marketKey === "A" ? clients.marketA : clients.marketB;
      const assembled = await mClient.settle_default({
        loan_id: entry.loan.id,
      });
      const sent = await submitWithRestoreCheck(assembled);
      sent.result.unwrap();
      const txHash = sent.sendTransactionResponse?.hash ?? sent.getTransactionResponse?.txHash ?? "";
      await Promise.all([refreshPortfolio(), refreshWalletState()]);
      setStatusMsg({ text: `Overdue loan #${entry.loan.id} settled. The debt went to the pool, the rest of the collateral to the borrower.`, txHash });
    } catch (err: unknown) {
      setErrMsg(formatProtocolError(err));
    } finally {
      setActionBusy(null);
    }
  };

  const allowance = passport ? BigInt(passport.envelope.attributes.allowance) : 0n;
  const pct = allowance > 0n ? Number((globalExp * 100n) / allowance) : 0;

  const loanTable = (
    <div className="tablewrap">
      <table>
        <thead>
          <tr>
            <th>Loan</th>
            <th className="num">Amount</th>
            <th className="num">Interest</th>
            <th className="num">Collateral</th>
            <th>Rules</th>
            <th>Status</th>
            <th>Action</th>
          </tr>
        </thead>
        <tbody>
          {loans.map((entry) => {
            const st = Number(entry.loan.status);
            const stLabel = st === LoanStatus.Active ? "Active" : st === LoanStatus.Repaid ? "Repaid" : "Defaulted";
            const tag = `${entry.marketKey}-${entry.loan.id}`;
            const settleTag = `settle-${tag}`;
            const pastDue = st === LoanStatus.Active && isLoanPastDue(entry.loan.due_at, ledgerTimestampSec);
            const dueText = formatDueCountdown(entry.loan.due_at, ledgerTimestampSec);
            return (
              <tr key={tag}>
                <td>
                  Lender {entry.marketKey}, loan {entry.loan.id.toString()}
                </td>
                <td className="num">{formatZusd(entry.loan.principal)}</td>
                <td className="num">{formatZusd(entry.loan.interest)}</td>
                <td className="num">{formatZusd(entry.loan.collateral)}</td>
                <td>v{entry.loan.policy_version}</td>
                <td>
                  <span className="row">
                    <Tag tone={st === LoanStatus.Active ? "violet" : st === LoanStatus.Repaid ? "green" : "red"}>{stLabel}</Tag>
                    {st === LoanStatus.Active && <Tag tone={pastDue ? "red" : ""}>{dueText}</Tag>}
                  </span>
                </td>
                <td>
                  {st === LoanStatus.Active ? (
                    <span className="row wrap">
                      {wallet && wallet.address === entry.loan.borrower && (
                        <button
                          type="button"
                          className="primary small"
                          onClick={() => handleRepay(entry)}
                          disabled={actionBusy === tag || actionBusy === settleTag}
                        >
                          {actionBusy === tag ? "Repaying…" : `Repay ${formatZusd(entry.loan.principal + entry.loan.interest)}`}
                        </button>
                      )}
                      {pastDue && wallet && (
                        <button
                          type="button"
                          className="small"
                          onClick={() => handleSettleDefault(entry)}
                          disabled={actionBusy === settleTag || actionBusy === tag}
                        >
                          {actionBusy === settleTag ? "Settling…" : "Settle default"}
                        </button>
                      )}
                      {(!wallet || (!pastDue && wallet.address !== entry.loan.borrower)) && (
                        <small>{pastDue ? "Anyone can settle it" : "Only the borrower can repay"}</small>
                      )}
                    </span>
                  ) : (
                    <small>Closed</small>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );

  const explorerBase = manifest?.network === "mainnet" ? "https://stellar.expert/explorer/public/tx" : "https://stellar.expert/explorer/testnet/tx";

  return (
    <>
      <PageHeader
        page="loans"
        kicker="Borrow & earn / V1 loans"
        title="My loans"
        desc="V1 loans on lenders A and B. Repay a loan to get your collateral and your credit limit back. New loans use the four V3 markets."
        actions={
          <button type="button" className="small" onClick={refreshPortfolio} disabled={loading}>
            <Icon name="refresh" /> {loading ? "Refreshing…" : "Refresh"}
          </button>
        }
      />
      {statusMsg && (
        <Notice tone="success">
          {statusMsg.text}{" "}
          <a className="v13-link" href={`https://stellar.expert/explorer/testnet/tx/${statusMsg.txHash}`} target="_blank" rel="noopener noreferrer">
            View transaction <Icon name="external" />
          </a>{" "}
          <Link className="v13-link" href="/dashboard/borrow">
            Take another loan
          </Link>{" "}
          <Link className="v13-link" href="/security-lab">
            See how attacks are refused
          </Link>
        </Notice>
      )}
      {errMsg && <Notice tone="danger">{errMsg}</Notice>}
      <Bento>
        {!wallet ? (
          <Card span={12} title="Connect wallet to inspect and repay loans">
            <p>Connect the wallet you borrowed with to see and repay your loans.</p>
            <div>
              <button type="button" className="primary" onClick={connectWallet}>
                Show my loans
              </button>
            </div>
          </Card>
        ) : loans.length === 0 ? (
          <Card span={12} title="Your V1 loans">
            <p className="empty">{loading ? "Looking for your loans…" : "You have no loans among the latest ones."}</p>
            {!loading && <ArrowLink href="/dashboard/borrow">Take a loan</ArrowLink>}
          </Card>
        ) : (
          <Card span={12} title="Your V1 loans" side={<small>Read from lenders A and B</small>} aria-label="Your loans">
            {loanTable}
          </Card>
        )}

        {passport && (
          <Card span={12} title="Credit limit of this passport" side={<strong className="mono">{formatZusd(globalExp, { maxFractionDigits: 0 })} of {formatZusd(allowance, { maxFractionDigits: 0 })}</strong>}>
            <Bar pct={Math.min(100, Math.max(0, pct))} />
            <small>
              Lender A {formatZusd(expA, { maxFractionDigits: 0 })}, lender B {formatZusd(expB, { maxFractionDigits: 0 })}. Credit ID{" "}
              <span className="mono">{creditIdHex ? shortenHash(creditIdHex, 8, 6) : "…"}</span>
            </small>
          </Card>
        )}

        {wallet && (
          <Card
            span={12}
            title="On-chain wallet activity"
            side={<small className="mono">{activityLoading ? "Syncing…" : `${activity.length} protocol tx${activity.length === 1 ? "" : "s"}`}</small>}
          >
            <small>
              Loaded from Stellar Horizon for <span className="mono">{shortenHash(wallet.address, 6, 6)}</span>. It stays on-chain after you clear
              browser memory.
            </small>
            {activityErr && <Notice tone="warning">Could not sync Horizon history right now: {activityErr}</Notice>}
            {activityLoading && activity.length === 0 ? (
              <p className="empty">Loading transactions from Horizon…</p>
            ) : activity.length === 0 ? (
              <p className="empty">No ZekCap protocol transactions found yet for this wallet. Borrows, repayments and pool transfers appear here.</p>
            ) : (
              <>
                {activity.slice(activityPage * 10, (activityPage + 1) * 10).map((item) => {
                  const ts = new Date(item.createdAt).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
                  return (
                    <div key={item.id} className="row between z-ledger-row">
                      <span className="z-grow">
                        <span className="row">
                          <strong>{item.actionLabel}</strong>
                          <Tag>{item.targetLabel}</Tag>
                          <Tag tone={item.successful ? "green" : "red"}>{item.successful ? "Confirmed" : "Failed"}</Tag>
                        </span>
                        {item.transfers.length > 0 && (
                          <small className="mono">
                            {item.transfers
                              .map((tr) => `${tr.direction === "in" ? "+" : "-"}${tr.amountFormatted} ${tr.assetCode} (${tr.counterparty})`)
                              .join(" · ")}
                          </small>
                        )}
                      </span>
                      <small className="mono">{ts}</small>
                      <a className="v13-link mono" href={`${explorerBase}/${item.txHash}`} target="_blank" rel="noopener noreferrer">
                        {shortenHash(item.txHash, 6, 4)} <Icon name="external" />
                      </a>
                    </div>
                  );
                })}
                {(activity.length > 10 || activityHasMore) && (
                  <div className="z-pager">
                    <div className="row wrap">
                      {activity.length > 10 && (
                        <>
                          <button type="button" className="small" onClick={() => setActivityPage((p) => Math.max(0, p - 1))} disabled={activityPage === 0}>
                            ← Previous
                          </button>
                          <small>
                            Page {activityPage + 1} of {Math.max(1, Math.ceil(activity.length / 10))}
                          </small>
                          <button
                            type="button"
                            className="small"
                            onClick={() => setActivityPage((p) => Math.min(Math.max(0, Math.ceil(activity.length / 10) - 1), p + 1))}
                            disabled={(activityPage + 1) * 10 >= activity.length}
                          >
                            Next →
                          </button>
                        </>
                      )}
                    </div>
                    {activityHasMore && (
                      <button
                        type="button"
                        className="small"
                        disabled={activityLoadingMore}
                        onClick={() => {
                          if (!manifest || !wallet || !activityCursor) return;
                          setActivityLoadingMore(true);
                          fetchWalletProtocolHistoryPage(manifest, wallet.address, { limit: 25, cursor: activityCursor })
                            .then((pg) => {
                              setActivity((prev) => [...prev, ...pg.items]);
                              setActivityCursor(pg.nextCursor);
                              setActivityHasMore(pg.hasMore);
                            })
                            .catch((e: unknown) => setActivityErr(e instanceof Error ? e.message : String(e)))
                            .finally(() => setActivityLoadingMore(false));
                        }}
                      >
                        {activityLoadingMore ? "Loading older…" : "Load older from Horizon"}
                      </button>
                    )}
                  </div>
                )}
              </>
            )}
          </Card>
        )}

        {!wallet && loans.length > 0 && (
          <Card span={12} title="Latest loans of all borrowers" data-testid="all-loans">
            {loanTable}
          </Card>
        )}
      </Bento>
    </>
  );
}
