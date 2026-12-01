"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { CheckCircle2, RefreshCw, ShieldAlert } from "lucide-react";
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
  } = useAppContext();
  const [creditIdHex, setCreditIdHex] = useState<string>("");
  const [globalExp, setGlobalExp] = useState<bigint>(0n);
  const [expA, setExpA] = useState<bigint>(0n);
  const [expB, setExpB] = useState<bigint>(0n);
  const [loans, setLoans] = useState<LoanEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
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
    } catch (err: unknown) {
      setErrMsg(formatProtocolError(err));
    } finally {
      setLoading(false);
    }
  }, [manifest, passport, wallet]);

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
      setStatusMsg(
        `Repaid Market ${entry.marketKey} Loan #${entry.loan.id} and released controller reservation. Tx: ${txHash}`
      );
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
      setStatusMsg(
        `Settled defaulted Market ${entry.marketKey} Loan #${entry.loan.id}, seized debt to LP pool, and released controller exposure. Tx: ${txHash}`
      );
      await Promise.all([refreshPortfolio(), refreshWalletState()]);
    } catch (err: unknown) {
      setErrMsg(formatProtocolError(err));
    } finally {
      setActionBusy(null);
    }
  };

  const allowance = passport ? BigInt(passport.envelope.attributes.allowance) : 0n;
  const pct = allowance > 0n ? Number((globalExp * 100n) / allowance) : 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-zinc-50">
            Cross-Market Portfolio &amp; Loans
          </h1>
          <p className="text-sm text-zinc-400 mt-1">
            Inspect shared global exposure in `CreditController` and manage active loans across Market A and Market B.
          </p>
        </div>
        <button
          onClick={refreshPortfolio}
          disabled={loading}
          className="inline-flex items-center gap-2 rounded-lg border border-zinc-700 hover:border-zinc-500 px-3 py-2 text-xs font-medium text-zinc-200"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          <span>Refresh Live Ledger</span>
        </button>
      </div>

      {statusMsg && (
        <div className="p-3 rounded-lg border border-emerald-500/30 bg-emerald-950/30 text-xs font-mono text-emerald-200 flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
          <span className="break-all">{statusMsg}</span>
        </div>
      )}
      {errMsg && (
        <div className="p-3 rounded-lg border border-rose-500/30 bg-rose-950/30 text-xs text-rose-200">
          {errMsg}
        </div>
      )}

      {passport ? (
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-mono text-zinc-400">
              Shared Exposure for Credit ID: {creditIdHex ? shortenHash(creditIdHex, 10, 8) : "..."}
            </span>
            <span className="font-mono tabular-nums text-zinc-100">
              Global {formatZusd(globalExp)} / Allowance {formatZusd(allowance)}
            </span>
          </div>
          <div className="h-2.5 rounded-full bg-zinc-800 overflow-hidden">
            <div
              className="h-full bg-violet-500 transition-all"
              style={{ width: `${Math.min(100, Math.max(0, pct))}%` }}
            />
          </div>
          <div className="grid grid-cols-3 gap-4 text-xs font-mono">
            <div>
              <span className="text-zinc-500">Market A Exposure:</span>{" "}
              <span className="text-zinc-100">{formatZusd(expA)}</span>
            </div>
            <div>
              <span className="text-zinc-500">Market B Exposure:</span>{" "}
              <span className="text-zinc-100">{formatZusd(expB)}</span>
            </div>
            <div>
              <span className="text-zinc-500">Remaining Capacity:</span>{" "}
              <span className="text-emerald-300">
                {formatZusd(allowance > globalExp ? allowance - globalExp : 0n)}
              </span>
            </div>
          </div>
        </div>
      ) : (
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/30 p-4 text-xs text-zinc-400 flex items-center justify-between">
          <span>Load your ZK Passport to inspect pseudonymous `CreditController` allowance utilization.</span>
          <Link href="/passport" className="text-violet-400 hover:underline">
            Load Passport
          </Link>
        </div>
      )}

      <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 overflow-hidden">
        <div className="px-5 py-3.5 border-b border-zinc-800 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-zinc-100">
            {wallet ? `Loans for ${shortenHash(wallet.address, 6, 4)}` : "Recent Protocol Testnet Loans"}
          </h2>
          {!wallet && (
            <button onClick={connectWallet} className="text-xs text-violet-400 hover:underline">
              Connect wallet to filter &amp; repay your loans
            </button>
          )}
        </div>

        {loans.length === 0 ? (
          <div className="p-8 text-center text-xs font-mono text-zinc-500">
            No matching loans found in recent Market A / Market B state.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="block md:table w-full text-left text-xs font-mono">
              <thead className="hidden md:table-header-group bg-zinc-950/70 text-zinc-400 border-b border-zinc-800">
                <tr>
                  <th className="px-4 py-3">Market / Loan</th>
                  <th className="px-4 py-3">Principal</th>
                  <th className="px-4 py-3">Fixed Interest</th>
                  <th className="px-4 py-3">Locked Collateral</th>
                  <th className="px-4 py-3">Policy Ver</th>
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
                      <td data-label="Market / Loan" className="max-md:before:block max-md:before:text-[11px] max-md:before:text-zinc-500 max-md:before:content-[attr(data-label)] px-4 py-2 md:py-3 text-zinc-100">
                        Market {entry.marketKey} #{entry.loan.id.toString()}
                      </td>
                      <td data-label="Principal" className="max-md:before:block max-md:before:text-[11px] max-md:before:text-zinc-500 max-md:before:content-[attr(data-label)] px-4 py-2 md:py-3 tabular-nums">{formatZusd(entry.loan.principal)}</td>
                      <td data-label="Fixed interest" className="max-md:before:block max-md:before:text-[11px] max-md:before:text-zinc-500 max-md:before:content-[attr(data-label)] px-4 py-2 md:py-3 tabular-nums text-zinc-300">
                        {formatZusd(entry.loan.interest)}
                      </td>
                      <td data-label="Locked collateral" className="max-md:before:block max-md:before:text-[11px] max-md:before:text-zinc-500 max-md:before:content-[attr(data-label)] px-4 py-2 md:py-3 tabular-nums text-zinc-300">
                        {formatZusd(entry.loan.collateral)}
                      </td>
                      <td data-label="Policy version" className="max-md:before:block max-md:before:text-[11px] max-md:before:text-zinc-500 max-md:before:content-[attr(data-label)] px-4 py-2 md:py-3">v{entry.loan.policy_version}</td>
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
                                className="rounded bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 px-2.5 py-1 text-[11px] font-sans font-medium text-white"
                              >
                                {actionBusy === tag ? "Repaying..." : "Repay Full Debt"}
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
                                {pastDue ? "Connect Wallet to Settle" : "Borrower Signs Repay"}
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="text-zinc-600">Terminal</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
