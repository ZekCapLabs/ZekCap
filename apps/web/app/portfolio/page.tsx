"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { CheckCircle2, RefreshCw, ShieldAlert } from "lucide-react";
import { Disclosure, FunnelSteps } from "@/components/FunnelSteps";
import { useAppContext } from "@/components/WalletContext";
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

      const gathered: LoanEntry[] = [];
      for (const [mKey, mId, mClient] of [
        ["A", manifest.contracts.marketA.contractId, clients.marketA],
        ["B", manifest.contracts.marketB.contractId, clients.marketB],
      ] as const) {
        const nextIdSim = await (await mClient.next_loan_id()).simulate();
        const nextId = nextIdSim.result;
        const startId = nextId > 25n ? nextId - 25n : 1n;
        for (let id = nextId - 1n; id >= startId && id >= 1n; id--) {
          const lSim = await (await mClient.get_loan({ loan_id: id })).simulate();
          if (lSim.result.isOk()) {
            const loan = lSim.result.unwrap();
            if (!wallet || loan.borrower === wallet.address) {
              gathered.push({ marketKey: mKey, marketId: mId, loan });
            }
          }
        }
      }
      setLoans(gathered);
      if (wallet) {
        setActiveLoanCount(gathered.filter((e) => Number(e.loan.status) === LoanStatus.Active).length);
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
      setStatusMsg({ text: `Loan repaid. Your collateral of ${formatZusd(entry.loan.collateral)} is back in your wallet.`, txHash });
      await Promise.all([refreshPortfolio(), refreshWalletState()]);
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
      setStatusMsg({ text: `Overdue loan #${entry.loan.id} settled. The debt went to the pool, the rest of the collateral to the borrower.`, txHash });
      await Promise.all([refreshPortfolio(), refreshWalletState()]);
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
        <thead className="hidden md:table-header-group bg-zinc-950/70 text-zinc-400 border-b border-zinc-800">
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
        <tbody className="block md:table-row-group divide-y divide-zinc-800/70">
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
              <tr key={tag} className="grid grid-cols-2 py-2 md:table-row md:py-0 hover:bg-zinc-900/50">
                <td data-label="Loan" className="max-md:before:block max-md:before:text-[11px] max-md:before:text-zinc-500 max-md:before:content-[attr(data-label)] px-4 py-2 md:py-3 text-zinc-100">
                  Lender {entry.marketKey}, loan {entry.loan.id.toString()}
                </td>
                <td data-label="Amount" className="max-md:before:block max-md:before:text-[11px] max-md:before:text-zinc-500 max-md:before:content-[attr(data-label)] px-4 py-2 md:py-3 tabular-nums">{formatZusd(entry.loan.principal)}</td>
                <td data-label="Interest" className="max-md:before:block max-md:before:text-[11px] max-md:before:text-zinc-500 max-md:before:content-[attr(data-label)] px-4 py-2 md:py-3 tabular-nums text-zinc-300">
                  {formatZusd(entry.loan.interest)}
                </td>
                <td data-label="Collateral" className="max-md:before:block max-md:before:text-[11px] max-md:before:text-zinc-500 max-md:before:content-[attr(data-label)] px-4 py-2 md:py-3 tabular-nums text-zinc-300">
                  {formatZusd(entry.loan.collateral)}
                </td>
                <td data-label="Rules" className="max-md:before:block max-md:before:text-[11px] max-md:before:text-zinc-500 max-md:before:content-[attr(data-label)] px-4 py-2 md:py-3">v{entry.loan.policy_version}</td>
                <td data-label="Status" className="max-md:before:block max-md:before:text-[11px] max-md:before:text-zinc-500 max-md:before:content-[attr(data-label)] px-4 py-2 md:py-3">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={`px-2 py-0.5 rounded text-[11px] ${
                        st === LoanStatus.Active
                          ? "bg-violet-500/15 text-violet-300"
                          : st === LoanStatus.Repaid
                          ? "bg-emerald-500/15 text-emerald-300"
                          : "bg-rose-500/15 text-rose-300"
                      }`}
                    >
                      {stLabel}
                    </span>
                    {st === LoanStatus.Active && (
                      <span
                        className={`px-2 py-0.5 rounded text-[11px] border ${
                          pastDue
                            ? "bg-rose-500/10 text-rose-300 border-rose-500/30"
                            : "bg-zinc-800/80 text-zinc-400 border-zinc-700/60"
                        }`}
                      >
                        {dueText}
                      </span>
                    )}
                  </div>
                </td>
                <td data-label="Action" className="max-md:before:block max-md:before:text-[11px] max-md:before:text-zinc-500 max-md:before:content-[attr(data-label)] max-md:col-span-2 px-4 py-2 md:py-3">
                  {st === LoanStatus.Active ? (
                    <div className="flex flex-wrap items-center gap-2">
                      {wallet && wallet.address === entry.loan.borrower && (
                        <button
                          onClick={() => handleRepay(entry)}
                          disabled={actionBusy === tag || actionBusy === settleTag}
                          className="rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 px-3.5 py-2 text-sm font-sans font-medium text-white"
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
                          className="rounded bg-rose-600 hover:bg-rose-500 disabled:opacity-50 px-2.5 py-1 text-[11px] font-sans font-medium text-white"
                        >
                          {actionBusy === settleTag ? "Settling..." : "Settle Default"}
                        </button>
                      )}
                      {(!wallet || (!pastDue && wallet.address !== entry.loan.borrower)) && (
                        <span className="text-zinc-500 inline-flex items-center gap-1">
                          <ShieldAlert className="h-3 w-3" />{" "}
                          {pastDue ? "Anyone can settle it" : "Only the borrower can repay"}
                        </span>
                      )}
                    </div>
                  ) : (
                    <span className="text-zinc-500">Closed</span>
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
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-50">My loans</h1>
          <p className="text-sm text-zinc-400 mt-1">Repay a loan to get your collateral and your credit limit back.</p>
        </div>
        <button
          onClick={refreshPortfolio}
          disabled={loading}
          className="inline-flex items-center gap-2 rounded-lg border border-zinc-700 hover:border-zinc-500 px-3 py-2 text-xs text-zinc-200"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          <span>Refresh</span>
        </button>
      </div>

      {statusMsg && (
        <div role="status" className="rounded-xl border border-emerald-500/30 bg-emerald-950/20 p-4 sm:p-5">
          <p className="flex items-start gap-2 text-sm text-emerald-100">
            <CheckCircle2 aria-hidden="true" className="h-4 w-4 mt-0.5 shrink-0 text-emerald-400" />
            <span>{statusMsg.text}</span>
          </p>
          <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-sm">
            <a
              href={`https://stellar.expert/explorer/testnet/tx/${statusMsg.txHash}`}
              target="_blank"
              rel="noopener noreferrer"
              className="text-violet-300 underline underline-offset-4"
            >
              View transaction
            </a>
            <Link href="/borrow" className="text-violet-300 underline underline-offset-4">
              Take another loan
            </Link>
            <Link href="/security-lab" className="text-violet-300 underline underline-offset-4">
              See how attacks are refused
            </Link>
          </div>
        </div>
      )}
      {errMsg && (
        <div className="p-3 rounded-lg border border-rose-500/30 bg-rose-950/30 text-xs text-rose-200">
          {errMsg}
        </div>
      )}

      {!wallet ? (
        <section className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-5 sm:p-6">
          <p className="text-sm text-zinc-300">Connect the wallet you borrowed with to see and repay your loans.</p>
          <button
            onClick={connectWallet}
            className="mt-4 rounded-lg bg-violet-600 hover:bg-violet-500 px-5 py-3 text-sm font-medium text-white"
          >
            Show my loans
          </button>
        </section>
      ) : loans.length === 0 ? (
        <section className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-5 sm:p-6">
          <p className="text-sm text-zinc-300">
            {loading ? "Looking for your loans..." : "You have no loans among the latest ones."}
          </p>
          {!loading && (
            <Link
              href="/borrow"
              className="mt-4 inline-block rounded-lg bg-violet-600 hover:bg-violet-500 px-5 py-3 text-sm font-medium text-white"
            >
              Take a loan
            </Link>
          )}
        </section>
      ) : (
        <section aria-label="Your loans" className="rounded-xl border border-zinc-800 bg-zinc-900/40 overflow-hidden">
          {loanTable}
        </section>
      )}

      {passport && (
        <section aria-labelledby="limit-title" className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-4 sm:p-6">
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <h2 id="limit-title" className="text-zinc-300">
              Credit limit of this passport
            </h2>
            <span className="tabular-nums text-zinc-100">
              {formatZusd(globalExp, { maxFractionDigits: 0 })} of {formatZusd(allowance, { maxFractionDigits: 0 })}
            </span>
          </div>
          <div className="mt-2 h-2 rounded-full bg-zinc-800 overflow-hidden">
            <div className="h-full bg-violet-500 transition-all" style={{ width: `${Math.min(100, Math.max(0, pct))}%` }} />
          </div>
          <p className="mt-3 text-xs tabular-nums text-zinc-400">
            Lender A {formatZusd(expA, { maxFractionDigits: 0 })}, lender B {formatZusd(expB, { maxFractionDigits: 0 })}. Credit ID{" "}
            <span className="font-mono">{creditIdHex ? shortenHash(creditIdHex, 8, 6) : "..."}</span>
          </p>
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
