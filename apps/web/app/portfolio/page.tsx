"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowDownLeft, ArrowUpRight, CheckCircle2, ExternalLink, History, RefreshCw, ShieldAlert } from "lucide-react";
import { Disclosure, FunnelSteps } from "@/components/FunnelSteps";
import { useAppContext } from "@/components/WalletContext";
import { fetchWalletProtocolHistory, type WalletActivityItem } from "@/lib/activity";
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

      const CONCURRENCY = 12;
      const gathered: LoanEntry[] = [];
      for (const m of nextIds) {
        const ids: bigint[] = [];
        for (let id = m.nextId - 1n; id >= 1n; id--) {
          ids.push(id);
        }
        for (let i = 0; i < ids.length; i += CONCURRENCY) {
          const batch = ids.slice(i, i + CONCURRENCY);
          const sims = await Promise.all(
            batch.map(async (id) => (await m.client.get_loan({ loan_id: id })).simulate())
          );
          for (const lSim of sims) {
            if (lSim.result.isOk()) {
              const loan = lSim.result.unwrap();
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
        fetchWalletProtocolHistory(manifest, wallet.address)
          .then((items) => setActivity(items))
          .catch((e: unknown) => setActivityErr(e instanceof Error ? e.message : String(e)))
          .finally(() => setActivityLoading(false));
      } else {
        setActivity([]);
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
    <div className="overflow-x-auto">
      <table className="block md:table w-full text-left text-xs font-mono">
        <thead className="hidden md:table-header-group bg-[#0b0809] text-[#8a8569] border-b border-[#321a1c]">
          <tr>
            <th className="px-4 py-3">Loan</th>
            <th className="px-4 py-3">Amount</th>
            <th className="px-4 py-3">Interest</th>
            <th className="px-4 py-3">Collateral</th>
            <th className="px-4 py-3">Rules</th>
            <th className="px-4 py-3">Status</th>
            <th className="px-4 py-3">Action</th>
          </tr>
        </thead>
        <tbody className="block md:table-row-group divide-y divide-[#321a1c]">
          {loans.map((entry) => {
            const st = Number(entry.loan.status);
            const stLabel =
              st === LoanStatus.Active
                ? "Active"
                : st === LoanStatus.Repaid
                ? "Repaid"
                : "Defaulted";
            const tag = `${entry.marketKey}-${entry.loan.id}`;
            const settleTag = `settle-${tag}`;
            const pastDue = st === LoanStatus.Active && isLoanPastDue(entry.loan.due_at, ledgerTimestampSec);
            const dueText = formatDueCountdown(entry.loan.due_at, ledgerTimestampSec);
            return (
              <tr key={tag} className="grid grid-cols-2 py-2 md:table-row md:py-0 hover:bg-[#4D1212]/20">
                <td data-label="Loan" className="max-md:before:block max-md:before:text-[11px] max-md:before:text-[#8a8569] max-md:before:content-[attr(data-label)] px-4 py-2 md:py-3 text-[#DCD8B1]">
                  Lender {entry.marketKey}, loan {entry.loan.id.toString()}
                </td>
                <td data-label="Amount" className="max-md:before:block max-md:before:text-[11px] max-md:before:text-[#8a8569] max-md:before:content-[attr(data-label)] px-4 py-2 md:py-3 tabular-nums text-[#DCD8B1]">{formatZusd(entry.loan.principal)}</td>
                <td data-label="Interest" className="max-md:before:block max-md:before:text-[11px] max-md:before:text-[#8a8569] max-md:before:content-[attr(data-label)] px-4 py-2 md:py-3 tabular-nums text-[#b5b08f]">
                  {formatZusd(entry.loan.interest)}
                </td>
                <td data-label="Collateral" className="max-md:before:block max-md:before:text-[11px] max-md:before:text-[#8a8569] max-md:before:content-[attr(data-label)] px-4 py-2 md:py-3 tabular-nums text-[#b5b08f]">
                  {formatZusd(entry.loan.collateral)}
                </td>
                <td data-label="Rules" className="max-md:before:block max-md:before:text-[11px] max-md:before:text-[#8a8569] max-md:before:content-[attr(data-label)] px-4 py-2 md:py-3 text-[#b5b08f]">v{entry.loan.policy_version}</td>
                <td data-label="Status" className="max-md:before:block max-md:before:text-[11px] max-md:before:text-[#8a8569] max-md:before:content-[attr(data-label)] px-4 py-2 md:py-3">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={`px-2 py-0.5 rounded text-[11px] ${
                        st === LoanStatus.Active
                          ? "bg-[#4D1212] text-[#DCD8B1]"
                          : st === LoanStatus.Repaid
                          ? "bg-[#86E8B7]/15 text-[#86E8B7]"
                          : "bg-[#4D1212]/70 text-[#f5d0cc]"
                      }`}
                    >
                      {stLabel}
                    </span>
                    {st === LoanStatus.Active && (
                      <span
                        className={`px-2 py-0.5 rounded text-[11px] border ${
                          pastDue
                            ? "bg-[#4D1212]/60 text-[#f5d0cc] border-[#a94444]/60"
                            : "bg-[#130c0d] text-[#b5b08f] border-[#321a1c]"
                        }`}
                      >
                        {dueText}
                      </span>
                    )}
                  </div>
                </td>
                <td data-label="Action" className="max-md:before:block max-md:before:text-[11px] max-md:before:text-[#8a8569] max-md:before:content-[attr(data-label)] max-md:col-span-2 px-4 py-2 md:py-3">
                  {st === LoanStatus.Active ? (
                    <div className="flex flex-wrap items-center gap-2">
                      {wallet && wallet.address === entry.loan.borrower && (
                        <button
                          onClick={() => handleRepay(entry)}
                          disabled={actionBusy === tag || actionBusy === settleTag}
                          className="rounded-lg bg-[#86E8B7] hover:bg-[#9ef0c6] disabled:opacity-50 px-3.5 py-2 text-sm font-sans font-semibold text-[#140708]"
                        >
                          {actionBusy === tag
                                  ? "Repaying..."
                                  : `Repay ${formatZusd(entry.loan.principal + entry.loan.interest)}`}
                        </button>
                      )}
                      {pastDue && wallet && (
                        <button
                          onClick={() => handleSettleDefault(entry)}
                          disabled={actionBusy === settleTag || actionBusy === tag}
                          className="rounded border border-[#a94444]/60 bg-[#4D1212] hover:bg-[#641919] disabled:opacity-50 px-2.5 py-1 text-[11px] font-sans font-medium text-[#DCD8B1]"
                        >
                          {actionBusy === settleTag ? "Settling..." : "Settle Default"}
                        </button>
                      )}
                      {(!wallet || (!pastDue && wallet.address !== entry.loan.borrower)) && (
                        <span className="text-[#8a8569] inline-flex items-center gap-1">
                          <ShieldAlert className="h-3 w-3" />{" "}
                          {pastDue ? "Anyone can settle it" : "Only the borrower can repay"}
                        </span>
                      )}
                    </div>
                  ) : (
                    <span className="text-[#8a8569]">Closed</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <FunnelSteps current={3} />

      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-[#DCD8B1]">My loans</h1>
          <p className="text-sm text-[#b5b08f] mt-1">Repay a loan to get your collateral and your credit limit back.</p>
        </div>
        <button
          onClick={refreshPortfolio}
          disabled={loading}
          className="inline-flex items-center gap-2 rounded-lg border border-[#4D1212] bg-[#130c0d] hover:border-[#86E8B7]/60 px-3 py-2 text-xs text-[#DCD8B1]"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          <span>Refresh</span>
        </button>
      </div>

      {statusMsg && (
        <div role="status" className="rounded-xl border border-[#86E8B7]/35 bg-[#86E8B7]/[0.08] p-4 sm:p-5">
          <p className="flex items-start gap-2 text-sm text-[#DCD8B1]">
            <CheckCircle2 aria-hidden="true" className="h-4 w-4 mt-0.5 shrink-0 text-[#86E8B7]" />
            <span>{statusMsg.text}</span>
          </p>
          <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-sm">
            <a
              href={`https://stellar.expert/explorer/testnet/tx/${statusMsg.txHash}`}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#86E8B7] underline underline-offset-4"
            >
              View transaction
            </a>
            <Link href="/borrow" className="text-[#86E8B7] underline underline-offset-4">
              Take another loan
            </Link>
            <Link href="/security-lab" className="text-[#86E8B7] underline underline-offset-4">
              See how attacks are refused
            </Link>
          </div>
        </div>
      )}
      {errMsg && (
        <div className="p-3 rounded-lg border border-[#a94444]/60 bg-[#4D1212]/50 text-xs text-[#f5d0cc]">
          {errMsg}
        </div>
      )}

      {!wallet ? (
        <section className="rounded-xl border border-[#321a1c] bg-[#130c0d]/85 p-5 sm:p-6">
          <h2 className="font-display text-base font-semibold text-[#DCD8B1] mb-2">
            Connect wallet to inspect and repay loans
          </h2>
          <p className="text-sm text-[#b5b08f]">Connect the wallet you borrowed with to see and repay your loans.</p>
          <button
            onClick={connectWallet}
            className="mt-4 rounded-lg bg-[#86E8B7] hover:bg-[#9ef0c6] px-5 py-3 text-sm font-semibold text-[#140708]"
          >
            Show my loans
          </button>
        </section>
      ) : loans.length === 0 ? (
        <section className="rounded-xl border border-[#321a1c] bg-[#130c0d]/85 p-5 sm:p-6">
          <p className="text-sm text-[#b5b08f]">
            {loading ? "Looking for your loans..." : "You have no loans among the latest ones."}
          </p>
          {!loading && (
            <Link
              href="/borrow"
              className="mt-4 inline-block rounded-lg bg-[#86E8B7] hover:bg-[#9ef0c6] px-5 py-3 text-sm font-semibold text-[#140708]"
            >
              Take a loan
            </Link>
          )}
        </section>
      ) : (
        <section aria-label="Your loans" className="rounded-xl border border-[#321a1c] bg-[#130c0d]/85 overflow-hidden">
          {loanTable}
        </section>
      )}

      {passport && (
        <section aria-labelledby="limit-title" className="rounded-xl border border-[#321a1c] bg-[#130c0d]/85 p-4 sm:p-6">
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <h2 id="limit-title" className="font-display text-[#DCD8B1]">
              Credit limit of this passport
            </h2>
            <span className="font-mono tabular-nums text-[#86E8B7]">
              {formatZusd(globalExp, { maxFractionDigits: 0 })} of {formatZusd(allowance, { maxFractionDigits: 0 })}
            </span>
          </div>
          <div className="mt-2 h-2 rounded-full bg-[#4D1212]/45 overflow-hidden">
            <div className="h-full bg-[#86E8B7] transition-all" style={{ width: `${Math.min(100, Math.max(0, pct))}%` }} />
          </div>
          <p className="mt-3 text-xs tabular-nums text-[#8a8569]">
            Lender A {formatZusd(expA, { maxFractionDigits: 0 })}, lender B {formatZusd(expB, { maxFractionDigits: 0 })}. Credit ID{" "}
            <span className="font-mono">{creditIdHex ? shortenHash(creditIdHex, 8, 6) : "..."}</span>
          </p>
        </section>
      )}

      {wallet && (
        <section aria-labelledby="activity-title" className="rounded-xl border border-[#321a1c] bg-[#130c0d]/85 p-4 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <h2 id="activity-title" className="font-display text-base font-semibold text-[#DCD8B1] flex items-center gap-2">
                <History className="h-4 w-4 text-[#86E8B7]" />
                <span>On-chain wallet activity</span>
              </h2>
              <p className="text-xs text-[#8a8569] mt-0.5">
                Loaded directly from Stellar Horizon for{" "}
                <span className="font-mono text-[#b5b08f]">{shortenHash(wallet.address, 6, 6)}</span> — persists permanently on-chain even after clearing browser memory.
              </p>
            </div>
            <span className="text-[11px] font-mono text-[#8a8569]">
              {activityLoading ? "Syncing..." : `${activity.length} protocol tx${activity.length === 1 ? "" : "s"}`}
            </span>
          </div>

          {activityErr && (
            <div className="p-2.5 rounded-lg border border-[#DCD8B1]/30 bg-[#4D1212]/30 text-xs text-[#DCD8B1]">
              Could not sync Horizon history right now: {activityErr}
            </div>
          )}

          {activityLoading && activity.length === 0 ? (
            <p className="text-xs text-[#8a8569]">Loading transactions from Horizon...</p>
          ) : activity.length === 0 ? (
            <p className="text-xs text-[#8a8569]">
              No ZekCap protocol transactions found yet for this wallet. Borrows, repayments, and LP pool transfers appear here automatically.
            </p>
          ) : (
            <ul className="divide-y divide-[#321a1c]">
              {activity.map((item) => {
                const ts = new Date(item.createdAt).toLocaleString("en-GB", {
                  day: "2-digit",
                  month: "short",
                  hour: "2-digit",
                  minute: "2-digit",
                });
                const explorerBase =
                  manifest?.network === "mainnet"
                    ? "https://stellar.expert/explorer/public/tx"
                    : "https://stellar.expert/explorer/testnet/tx";
                return (
                  <li key={item.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-display font-medium text-[#DCD8B1]">{item.actionLabel}</span>
                        <span className="px-2 py-0.5 rounded border border-[#321a1c] bg-[#0b0809] font-mono text-[11px] text-[#b5b08f]">
                          {item.targetLabel}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded font-mono text-[11px] ${
                            item.successful
                              ? "bg-[#86E8B7]/15 text-[#86E8B7]"
                              : "bg-[#4D1212]/70 text-[#f5d0cc]"
                          }`}
                        >
                          {item.successful ? "Confirmed" : "Failed"}
                        </span>
                      </div>
                      {item.transfers.length > 0 && (
                        <div className="flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11px] text-[#b5b08f]">
                          {item.transfers.map((tr, idx) => (
                            <span key={idx} className="inline-flex items-center gap-1">
                              {tr.direction === "in" ? (
                                <ArrowDownLeft className="h-3 w-3 text-[#86E8B7]" />
                              ) : (
                                <ArrowUpRight className="h-3 w-3 text-[#DCD8B1]" />
                              )}
                              <span>
                                {tr.direction === "in" ? "+" : "-"}
                                {tr.amountFormatted} {tr.assetCode} ({tr.counterparty})
                              </span>
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-3 shrink-0 font-mono text-[11px] text-[#8a8569]">
                      <span>{ts}</span>
                      <a
                        href={`${explorerBase}/${item.txHash}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[#86E8B7] hover:underline"
                      >
                        <span>{shortenHash(item.txHash, 6, 4)}</span>
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      {!wallet && loans.length > 0 && (
        <Disclosure title="Latest loans of all borrowers" testId="all-loans">
          <div className="-m-4 sm:-m-5">{loanTable}</div>
        </Disclosure>
      )}
    </div>
  );
}
