"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, CheckCircle2, ShieldCheck } from "lucide-react";
import { useAppContext } from "../../components/WalletContext";
import { createProtocolClients, fetchZusdBalance } from "../../lib/rpc";
import { formatBps, formatDurationDays, formatZusd, shortenHash } from "../../lib/amounts";

interface MarketRow {
  slug: "A" | "B";
  name: string;
  contractId: string;
  availableLiquidity: bigint;
  outstandingPrincipal: bigint;
  lockedCollateral: bigint;
  totalShares: bigint;
  sacBalance: bigint;
  userShares: bigint;
  enabled: boolean;
  paused: boolean;
  policyVersion: number;
  policyHashHex: string;
  minIncome: bigint;
  maxDtiBps: number;
  minAssets: bigint;
  collateralBps: number;
  aprBps: number;
  durationSec: bigint;
  maxPrincipal: bigint;
}

export default function MarketsPage() {
  const { manifest, wallet } = useAppContext();
  const [rows, setRows] = useState<MarketRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!manifest) return;
    let cancelled = false;
    (async () => {
      try {
        const clients = createProtocolClients(manifest);
        const defs = [
          { slug: "A" as const, name: "Market A — Conservative Tier", contractId: manifest.contracts.marketA.contractId, client: clients.marketA },
          { slug: "B" as const, name: "Market B — Flexible Tier", contractId: manifest.contracts.marketB.contractId, client: clients.marketB },
        ];
        const loaded = await Promise.all(
          defs.map(async (d) => {
            const [poolSim, polSim, enSim, sacBal, sharesSim] = await Promise.all([
              d.client.get_pool().then((tx) => tx.simulate()),
              clients.policyRegistry.get_active_policy({ market: d.contractId }).then((tx) => tx.simulate()),
              clients.creditController.is_market_enabled({ market: d.contractId }).then((tx) => tx.simulate()),
              fetchZusdBalance(manifest, d.contractId),
              wallet
                ? d.client.get_shares({ lp: wallet.address }).then((tx) => tx.simulate())
                : Promise.resolve(null),
            ]);
            const pool = poolSim.result.unwrap();
            const pol = polSim.result.unwrap();
            return {
              slug: d.slug,
              name: d.name,
              contractId: d.contractId,
              availableLiquidity: pool.available_liquidity,
              outstandingPrincipal: pool.outstanding_principal,
              lockedCollateral: pool.locked_collateral_total,
              totalShares: pool.total_shares,
              sacBalance: sacBal,
              userShares: sharesSim ? sharesSim.result : 0n,
              enabled: enSim.result,
              paused: pool.paused,
              policyVersion: pol.version,
              policyHashHex: Buffer.from(pol.hash).toString("hex"),
              minIncome: pol.min_income,
              maxDtiBps: pol.max_dti_bps,
              minAssets: pol.min_assets,
              collateralBps: pol.collateral_bps,
              aprBps: pol.apr_bps,
              durationSec: pol.duration_seconds,
              maxPrincipal: pol.max_principal,
            };
          })
        );
        if (!cancelled) setRows(loaded);
      } catch (err: unknown) {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [manifest, wallet]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-50">Lending Markets</h1>
        <p className="text-sm text-zinc-400 mt-1">
          Each market keeps isolated LP liquidity and versioned policies while sharing one global
          credit exposure ledger in `CreditController`.
        </p>
      </div>

      {error && (
        <div className="p-3 rounded-lg border border-rose-500/30 bg-rose-950/30 text-xs text-rose-200">
          {error}
        </div>
      )}

      {loading ? (
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/30 p-8 text-sm text-zinc-400 font-mono">
          Querying Testnet Soroban pools...
        </div>
      ) : (
        <div className="space-y-5">
          {rows.map((m) => {
            const nav = m.availableLiquidity + m.outstandingPrincipal;
            const utilPct = nav > 0n ? Number((m.outstandingPrincipal * 10_000n) / nav) : 0;
            const custodyOk = m.sacBalance >= m.availableLiquidity + m.lockedCollateral;
            return (
              <div
                key={m.slug}
                className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-6 space-y-5"
              >
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-zinc-800 pb-4">
                  <div>
                    <div className="flex items-center gap-2.5">
                      <h2 className="text-lg font-semibold text-zinc-100">{m.name}</h2>
                      <span className="px-2 py-0.5 rounded bg-violet-500/15 border border-violet-500/30 text-[11px] font-mono text-violet-300">
                        Policy v{m.policyVersion}
                      </span>
                      {m.enabled && !m.paused ? (
                        <span className="px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-[11px] font-mono text-emerald-300">
                          Active
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 text-[11px] font-mono text-amber-300">
                          {m.paused ? "Paused" : "Controller Disabled"}
                        </span>
                      )}
                    </div>
                    <div className="text-xs font-mono text-zinc-500 mt-1">
                      Contract: {m.contractId} • Policy Hash: {shortenHash(m.policyHashHex, 10, 8)}
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <Link
                      href={`/markets/${m.slug}`}
                      className="rounded-lg border border-zinc-700 hover:border-zinc-500 px-3.5 py-2 text-xs font-medium text-zinc-200 transition-colors"
                    >
                      Deposit / Withdraw LP
                    </Link>
                    <Link
                      href={`/borrow?market=${m.slug}`}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-violet-600 hover:bg-violet-500 px-3.5 py-2 text-xs font-medium text-white transition-colors"
                    >
                      <span>Borrow</span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4 text-xs">
                  <div>
                    <div className="text-zinc-500">Available Liquidity</div>
                    <div className="font-mono tabular-nums text-sm text-zinc-100 mt-0.5">
                      {formatZusd(m.availableLiquidity)}
                    </div>
                  </div>
                  <div>
                    <div className="text-zinc-500">Outstanding Principal</div>
                    <div className="font-mono tabular-nums text-sm text-zinc-100 mt-0.5">
                      {formatZusd(m.outstandingPrincipal)}
                    </div>
                  </div>
                  <div>
                    <div className="text-zinc-500">Utilization</div>
                    <div className="font-mono tabular-nums text-sm text-violet-300 mt-0.5">
                      {formatBps(utilPct)}
                    </div>
                  </div>
                  <div>
                    <div className="text-zinc-500">Fixed APR / Term</div>
                    <div className="font-mono tabular-nums text-sm text-zinc-100 mt-0.5">
                      {formatBps(m.aprBps)} / {formatDurationDays(m.durationSec)}
                    </div>
                  </div>
                  <div>
                    <div className="text-zinc-500">Collateral Ratio</div>
                    <div className="font-mono tabular-nums text-sm text-zinc-100 mt-0.5">
                      {formatBps(m.collateralBps)}
                    </div>
                  </div>
                  <div>
                    <div className="text-zinc-500">Underwriting Floor</div>
                    <div className="font-mono tabular-nums text-xs text-zinc-300 mt-0.5">
                      Inc {formatZusd(m.minIncome, { maxFractionDigits: 0 })} • DTI ≤{" "}
                      {formatBps(m.maxDtiBps)}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-xs pt-2 border-t border-zinc-800/70 text-zinc-400 font-mono">
                  <div className="flex items-center gap-2">
                    {custodyOk ? (
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                    ) : (
                      <ShieldCheck className="h-3.5 w-3.5 text-rose-400" />
                    )}
                    <span>
                      Custody Invariant: SAC {formatZusd(m.sacBalance)} ≥ Liquid{" "}
                      {formatZusd(m.availableLiquidity)} + Locked {formatZusd(m.lockedCollateral)}
                    </span>
                  </div>
                  {wallet && (
                    <span className="text-violet-300">
                      Your LP Shares: {formatZusd(m.userShares, { withUnit: false })}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
