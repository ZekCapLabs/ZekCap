"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, CheckCircle2, Coins } from "lucide-react";
import { useAppContext } from "@/components/WalletContext";
import {
  createProtocolClients,
  fetchZusdBalance,
  RpcRestoreNeededError,
  submitWithRestoreCheck,
  type Policy,
  type PoolState,
} from "@/lib/rpc";
import { formatBps, formatDurationDays, formatZusd, parseZusdInput, shortenHash } from "@/lib/amounts";
import { formatProtocolError } from "@/lib/errors";

export default function MarketDetailPage() {
  const params = useParams<{ id: string }>();
  const rawId = decodeURIComponent(params.id || "A");
  const { manifest, wallet, connectWallet, refreshWalletState } = useAppContext();

  const resolvedMarket = useMemo(() => {
    if (!manifest) return null;
    const upper = rawId.toUpperCase();
    if (upper === "A" || rawId === manifest.contracts.marketA.contractId) {
      return { key: "A" as const, title: "Market A — Conservative Pool", id: manifest.contracts.marketA.contractId };
    }
    if (upper === "B" || rawId === manifest.contracts.marketB.contractId) {
      return { key: "B" as const, title: "Market B — Flexible Pool", id: manifest.contracts.marketB.contractId };
    }
    return { key: "A" as const, title: "Market Pool", id: manifest.contracts.marketA.contractId };
  }, [manifest, rawId]);

  const [pool, setPool] = useState<PoolState | null>(null);
  const [sacBalance, setSacBalance] = useState<bigint>(0n);
  const [userShares, setUserShares] = useState<bigint>(0n);
  const [policies, setPolicies] = useState<Policy[]>([]);
  const [depositAmt, setDepositAmt] = useState("1000");
  const [withdrawShares, setWithdrawShares] = useState("500");
  const [busy, setBusy] = useState(false);
  const [txResult, setTxResult] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const loadMarket = useCallback(async () => {
    if (!manifest || !resolvedMarket) return;
    const clients = createProtocolClients(manifest);
    const mClient = resolvedMarket.key === "A" ? clients.marketA : clients.marketB;
    const [poolSim, sacBal, activePolSim, sharesSim] = await Promise.all([
      mClient.get_pool().then((tx) => tx.simulate()),
      fetchZusdBalance(manifest, resolvedMarket.id),
      clients.policyRegistry.get_active_policy({ market: resolvedMarket.id }).then((tx) => tx.simulate()),
      wallet ? mClient.get_shares({ lp: wallet.address }).then((tx) => tx.simulate()) : Promise.resolve(null),
    ]);
    setPool(poolSim.result.unwrap());
    setSacBalance(sacBal);
    if (sharesSim) setUserShares(sharesSim.result);

    const activePol = activePolSim.result.unwrap();
    const list: Policy[] = [];
    for (let v = 1; v <= activePol.version + 2; v++) {
      try {
        const pSim = await (await clients.policyRegistry.get_policy({ market: resolvedMarket.id, version: v })).simulate();
        if (pSim.result.isOk()) list.push(pSim.result.unwrap());
        else break;
      } catch {
        break;
      }
    }
    setPolicies(list);
  }, [manifest, resolvedMarket, wallet]);

  useEffect(() => {
    loadMarket();
  }, [loadMarket]);

  const handleDeposit = async () => {
    if (!manifest || !resolvedMarket || !wallet) return;
    setBusy(true);
    setErrMsg(null);
    setTxResult(null);
    try {
      const amount = parseZusdInput(depositAmt);
      const clients = createProtocolClients(manifest, wallet.address);
      const mClient = resolvedMarket.key === "A" ? clients.marketA : clients.marketB;
      const assembled = await mClient.deposit({ lp: wallet.address, amount, min_shares: 0n });
      const sent = await submitWithRestoreCheck(assembled);
      const shares = sent.result.unwrap();
      const txHash = sent.sendTransactionResponse?.hash ?? sent.getTransactionResponse?.txHash ?? "";
      setTxResult(`Deposited ${formatZusd(amount)} and minted ${shares.toString()} LP shares. Tx: ${txHash}`);
      await Promise.all([loadMarket(), refreshWalletState()]);
    } catch (err: unknown) {
      if (err instanceof RpcRestoreNeededError) {
        setErrMsg(`${err.message} (Restore minResourceFee: ${err.minResourceFee})`);
      } else {
        setErrMsg(formatProtocolError(err));
      }
    } finally {
      setBusy(false);
    }
  };

  const handleWithdraw = async () => {
    if (!manifest || !resolvedMarket || !wallet) return;
    setBusy(true);
    setErrMsg(null);
    setTxResult(null);
    try {
      const shares = parseZusdInput(withdrawShares);
      const clients = createProtocolClients(manifest, wallet.address);
      const mClient = resolvedMarket.key === "A" ? clients.marketA : clients.marketB;
      const assembled = await mClient.withdraw({ lp: wallet.address, shares, min_amount: 0n });
      const sent = await submitWithRestoreCheck(assembled);
      const amt = sent.result.unwrap();
      const txHash = sent.sendTransactionResponse?.hash ?? sent.getTransactionResponse?.txHash ?? "";
      setTxResult(`Redeemed ${shares.toString()} shares for ${formatZusd(amt)}. Tx: ${txHash}`);
      await Promise.all([loadMarket(), refreshWalletState()]);
    } catch (err: unknown) {
      setErrMsg(formatProtocolError(err));
    } finally {
      setBusy(false);
    }
  };

  const nav = pool ? pool.available_liquidity + pool.outstanding_principal : 0n;
  const activePolicy = policies.find((p) => p.active);

  return (
    <div className="space-y-6">
      <Link
        href="/markets"
        className="inline-flex items-center gap-1.5 text-xs text-zinc-400 hover:text-zinc-200"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        <span>Back to Markets</span>
      </Link>

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-zinc-50">
            {resolvedMarket?.title ?? "Loading Market..."}
          </h1>
          <p className="text-xs font-mono text-zinc-500 mt-1">{resolvedMarket?.id}</p>
        </div>
        <Link
          href={`/borrow?market=${resolvedMarket?.key ?? "A"}`}
          className="rounded-lg bg-violet-600 hover:bg-violet-500 px-4 py-2 text-xs font-medium text-white text-center"
        >
          Borrow from Market {resolvedMarket?.key}
        </Link>
      </div>

      {txResult && (
        <div className="p-3 rounded-lg border border-emerald-500/30 bg-emerald-950/30 text-xs font-mono text-emerald-200 flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
          <span className="break-all">{txResult}</span>
        </div>
      )}
      {errMsg && (
        <div className="p-3 rounded-lg border border-rose-500/30 bg-rose-950/30 text-xs text-rose-200">
          {errMsg}
        </div>
      )}

      {pool && (
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
          <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-4">
            <div className="text-xs text-zinc-500">Pool NAV</div>
            <div className="font-mono tabular-nums text-base text-zinc-100 mt-1">{formatZusd(nav)}</div>
          </div>
          <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-4">
            <div className="text-xs text-zinc-500">Available Liquidity</div>
            <div className="font-mono tabular-nums text-base text-emerald-300 mt-1">
              {formatZusd(pool.available_liquidity)}
            </div>
          </div>
          <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-4">
            <div className="text-xs text-zinc-500">Outstanding Principal</div>
            <div className="font-mono tabular-nums text-base text-zinc-100 mt-1">
              {formatZusd(pool.outstanding_principal)}
            </div>
          </div>
          <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-4">
            <div className="text-xs text-zinc-500">Locked Collateral (Escrow)</div>
            <div className="font-mono tabular-nums text-base text-zinc-100 mt-1">
              {formatZusd(pool.locked_collateral_total)}
            </div>
          </div>
          <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-4">
            <div className="text-xs text-zinc-500">Actual SAC Balance</div>
            <div className="font-mono tabular-nums text-base text-violet-300 mt-1">
              {formatZusd(sacBalance)}
            </div>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-6 space-y-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
              <Coins className="h-4 w-4 text-violet-400" />
              <span>Liquidity Provider Actions</span>
            </div>
            {wallet && (
              <span className="text-xs font-mono text-zinc-400">
                Your Shares: {formatZusd(userShares, { withUnit: false })}
              </span>
            )}
          </div>

          {!wallet ? (
            <button
              onClick={connectWallet}
              className="w-full rounded-lg bg-violet-600 hover:bg-violet-500 py-2.5 text-xs font-medium text-white"
            >
              Connect Freighter on Testnet to Supply / Withdraw LP Liquidity
            </button>
          ) : (
            <div className="space-y-4">
              <div className="flex gap-2">
                <input
                  value={depositAmt}
                  onChange={(e) => setDepositAmt(e.target.value)}
                  className="flex-1 rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs font-mono text-zinc-100"
                  placeholder="Amount ZUSD"
                />
                <button
                  onClick={handleDeposit}
                  disabled={busy}
                  className="rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 px-4 py-2 text-xs font-medium text-white"
                >
                  Deposit ZUSD
                </button>
              </div>
              <div className="flex gap-2">
                <input
                  value={withdrawShares}
                  onChange={(e) => setWithdrawShares(e.target.value)}
                  className="flex-1 rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs font-mono text-zinc-100"
                  placeholder="Share units (7 decimals)"
                />
                <button
                  onClick={handleWithdraw}
                  disabled={busy || userShares <= 0n}
                  className="rounded-lg border border-zinc-700 hover:border-zinc-500 disabled:opacity-40 px-4 py-2 text-xs font-medium text-zinc-100"
                >
                  Withdraw Shares
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-zinc-100">
              Immutable Policy Version History (`PolicyRegistry`)
            </h2>
            {activePolicy && (
              <span className="text-xs font-mono text-emerald-300">
                Active: v{activePolicy.version}
              </span>
            )}
          </div>
          <div className="space-y-2 max-h-64 overflow-y-auto">
            {policies.map((p) => (
              <div
                key={p.version}
                className={`rounded-lg border p-3 text-xs font-mono space-y-1 ${
                  p.active
                    ? "border-violet-500/40 bg-violet-950/20"
                    : "border-zinc-800 bg-zinc-950/60 text-zinc-400"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-zinc-100">
                    v{p.version} {p.active ? "(ACTIVE)" : "(HISTORICAL IMMUTABLE)"}
                  </span>
                  <span>Hash: {shortenHash(Buffer.from(p.hash).toString("hex"), 8, 6)}</span>
                </div>
                <div>
                  Min Income {formatZusd(p.min_income, { maxFractionDigits: 0 })} • DTI ≤{" "}
                  {formatBps(p.max_dti_bps)} • Assets ≥{" "}
                  {formatZusd(p.min_assets, { maxFractionDigits: 0 })}
                </div>
                <div>
                  APR {formatBps(p.apr_bps)} • Collat {formatBps(p.collateral_bps)} • Term{" "}
                  {formatDurationDays(p.duration_seconds)} • Cap{" "}
                  {formatZusd(p.max_principal, { maxFractionDigits: 0 })}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
