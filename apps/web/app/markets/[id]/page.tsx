"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, CheckCircle2, Coins } from "lucide-react";
import { useAppContext } from "@/components/WalletContext";
import { Disclosure } from "@/components/FunnelSteps";
import {
  createProtocolClients,
  fetchZusdBalance,
  RpcRestoreNeededError,
  submitWithRestoreCheck,
  type Policy,
  type PoolState,
} from "@/lib/rpc";
import { formatBps, formatDurationDays, formatZusd, parseZusdInput, shortenHash } from "@/lib/amounts";
import { quoteDepositMinShares, quoteWithdrawMinAmount } from "@/lib/funnel";
import { formatProtocolError } from "@/lib/errors";
import { safeDecodeParam } from "@/lib/site";

export default function MarketDetailPage() {
  const params = useParams<{ id: string }>();
  const rawId = safeDecodeParam(params.id, "A") || "A";
  const { appMode, manifest, wallet, connectWallet, refreshWalletState } = useAppContext();
  const isProd = appMode === "production";

  const resolvedMarket = useMemo(() => {
    if (!manifest) return null;
    const upper = rawId.toUpperCase();
    if (upper === "A" || rawId === manifest.contracts.marketA.contractId) {
      return {
        key: "A" as const,
        title: isProd ? "Pool A — Prime Institutional Credit" : "Pool of lender A",
        id: manifest.contracts.marketA.contractId,
      };
    }
    if (upper === "B" || rawId === manifest.contracts.marketB.contractId) {
      return {
        key: "B" as const,
        title: isProd ? "Pool B — Flexible Treasury Credit" : "Pool of lender B",
        id: manifest.contracts.marketB.contractId,
      };
    }
    return {
      key: "A" as const,
      title: isProd ? "Institutional Credit Pool" : "Market Pool",
      id: manifest.contracts.marketA.contractId,
    };
  }, [manifest, rawId, isProd]);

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
    const minVersion = Math.max(1, activePol.version - 9);
    const versions = Array.from({ length: activePol.version - minVersion + 1 }, (_, i) => activePol.version - i);
    const polSims = await Promise.allSettled(
      versions.map(async (v) =>
        (await clients.policyRegistry.get_policy({ market: resolvedMarket.id, version: v })).simulate()
      )
    );
    const list: Policy[] = [];
    for (const settled of polSims) {
      if (settled.status === "fulfilled" && settled.value.result.isOk()) {
        list.push(settled.value.result.unwrap());
      }
    }
    setPolicies(list);
  }, [manifest, resolvedMarket, wallet]);

  useEffect(() => {
    loadMarket();
  }, [loadMarket]);

  const handleDeposit = async () => {
    if (!manifest || !resolvedMarket || !wallet || !pool) return;
    setBusy(true);
    setErrMsg(null);
    setTxResult(null);
    try {
      const amount = parseZusdInput(depositAmt);
      if (amount <= 0n) {
        throw new Error("Deposit amount must be greater than zero.");
      }
      const { minShares } = quoteDepositMinShares(amount, pool);
      const clients = createProtocolClients(manifest, wallet.address);
      const mClient = resolvedMarket.key === "A" ? clients.marketA : clients.marketB;
      const assembled = await mClient.deposit({ lp: wallet.address, amount, min_shares: minShares });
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
    if (!manifest || !resolvedMarket || !wallet || !pool) return;
    setBusy(true);
    setErrMsg(null);
    setTxResult(null);
    try {
      const shares = parseZusdInput(withdrawShares);
      if (shares <= 0n) {
        throw new Error("Share amount must be greater than zero.");
      }
      if (shares > userShares) {
        throw new Error("Requested shares exceed your wallet's LP share balance.");
      }
      const { minAmount } = quoteWithdrawMinAmount(shares, pool);
      const clients = createProtocolClients(manifest, wallet.address);
      const mClient = resolvedMarket.key === "A" ? clients.marketA : clients.marketB;
      const assembled = await mClient.withdraw({ lp: wallet.address, shares, min_amount: minAmount });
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
        className="inline-flex items-center gap-1.5 text-xs text-ink-2 hover:text-brand"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        <span>All pools</span>
      </Link>

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-ink">
            {resolvedMarket?.title ?? "Loading Market..."}
          </h1>
          <p className="text-xs font-mono text-muted mt-1">{resolvedMarket?.id}</p>
        </div>
        <Link
          href={`/borrow?market=${resolvedMarket?.key ?? "A"}`}
          className="rounded-lg border border-line-strong bg-elevated hover:border-ink/40 px-4 py-2 text-sm text-ink text-center"
        >
          Borrow from this lender
        </Link>
      </div>

      {txResult && (
        <div className="p-3 rounded-lg border border-brand/35 bg-brand/10 text-xs font-mono text-brand flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 text-brand shrink-0" />
          <span className="break-all">{txResult}</span>
        </div>
      )}
      {errMsg && (
        <div className="p-3 rounded-lg border border-danger-line bg-danger-bg text-xs text-danger">
          {errMsg}
        </div>
      )}

      {pool && (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-4">
          <div className="rounded-xl border border-line bg-card/90 p-4">
            <div className="text-xs text-muted">Pool value</div>
            <div className="font-mono tabular-nums text-base text-ink mt-1">{formatZusd(nav)}</div>
          </div>
          <div className="rounded-xl border border-line bg-card/90 p-4">
            <div className="text-xs text-muted">Free to borrow</div>
            <div className="font-mono tabular-nums text-base text-brand mt-1">{formatZusd(pool.available_liquidity)}</div>
          </div>
          </div>
          <details data-section="pool-balances" className="text-xs">
            <summary className="cursor-pointer select-none text-ink-2 hover:text-ink">
              Lent out, locked collateral and token balance
            </summary>
            <dl className="mt-3 grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <dt className="text-muted">Lent out</dt>
                <dd className="font-mono tabular-nums text-ink mt-0.5">{formatZusd(pool.outstanding_principal)}</dd>
              </div>
              <div>
                <dt className="text-muted">Locked collateral</dt>
                <dd className="font-mono tabular-nums text-ink mt-0.5">{formatZusd(pool.locked_collateral_total)}</dd>
              </div>
              <div>
                <dt className="text-muted">Token balance</dt>
                <dd className="font-mono tabular-nums text-ink mt-0.5">{formatZusd(sacBalance)}</dd>
              </div>
            </dl>
          </details>
        </div>
      )}

      <div className="space-y-6">
        <div className="rounded-xl border border-line bg-card/90 p-6 space-y-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 font-display text-sm font-semibold text-ink">
              <Coins className="h-4 w-4 text-brand" />
              <h2>Your deposit</h2>
            </div>
            {wallet && (
              <span className="text-xs font-mono text-brand">
                Your Shares: {formatZusd(userShares, { withUnit: false })}
              </span>
            )}
          </div>

          {!wallet ? (
            <button
              onClick={connectWallet}
              className="w-full rounded-lg bg-brand hover:bg-brand-hover py-2.5 text-xs font-semibold text-brand-ink"
            >
              Connect wallet to lend
            </button>
          ) : (
            <div className="space-y-4">
              <div className="flex gap-2">
                <input
                  value={depositAmt}
                  onChange={(e) => setDepositAmt(e.target.value)}
                  className="flex-1 rounded-lg border border-line bg-canvas px-3 py-2 text-xs font-mono text-ink"
                  placeholder="Amount ZUSD"
                />
                <button
                  onClick={handleDeposit}
                  disabled={busy}
                  className="rounded-lg bg-brand hover:bg-brand-hover disabled:opacity-50 px-4 py-2 text-xs font-semibold text-brand-ink"
                >
                  Deposit ZUSD
                </button>
              </div>
              <div className="flex gap-2">
                <input
                  value={withdrawShares}
                  onChange={(e) => setWithdrawShares(e.target.value)}
                  className="flex-1 rounded-lg border border-line bg-canvas px-3 py-2 text-xs font-mono text-ink"
                  placeholder="Share units (7 decimals)"
                />
                <button
                  onClick={handleWithdraw}
                  disabled={busy || userShares <= 0n}
                  className="rounded-lg border border-line-strong bg-elevated hover:border-ink/40 disabled:opacity-40 px-4 py-2 text-xs font-medium text-ink"
                >
                  Withdraw Shares
                </button>
              </div>
            </div>
          )}
        </div>

      </div>

      <Disclosure title="Rules of this lender, all versions" testId="policies">
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-sm font-semibold text-ink">
              Immutable Policy Version History (`PolicyRegistry`)
            </h2>
            {activePolicy && (
              <span className="text-xs font-mono text-brand">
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
                    ? "border-brand/40 bg-elevated text-ink"
                    : "border-line bg-canvas text-ink-2"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-ink">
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
      </Disclosure>
    </div>
  );
}
