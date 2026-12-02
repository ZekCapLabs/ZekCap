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
  const { appMode, manifest, wallet } = useAppContext();
  const isProd = appMode === "production";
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
          {
            slug: "A" as const,
            name: isProd ? "Pool A — Prime Institutional Credit" : "Pool of lender A",
            contractId: manifest.contracts.marketA.contractId,
            client: clients.marketA,
          },
          {
            slug: "B" as const,
            name: isProd ? "Pool B — Flexible Treasury Credit" : "Pool of lender B",
            contractId: manifest.contracts.marketB.contractId,
            client: clients.marketB,
          },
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
  }, [manifest, wallet, isProd]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-[#DCD8B1]">Lend</h1>
        <p className="text-sm text-[#b5b08f] mt-1">
          {isProd
            ? "Supply ZUSD liquidity to overcollateralized institutional pools and earn fixed borrower yield."
            : "Put test ZUSD into a pool and earn the interest borrowers pay. Every loan is backed by more collateral than it is worth."}{" "}
          Looking for a loan instead?{" "}
          <Link href="/passport" className="text-[#86E8B7] underline underline-offset-4 hover:text-[#a8f3cd]">
            {isProd ? "Open passport onboarding" : "Start here"}
          </Link>
        </p>
      </div>

      {error && (
        <div className="p-3 rounded-lg border border-[#a94444]/60 bg-[#4D1212]/50 text-xs text-[#f5d0cc]">
          {error}
        </div>
      )}

      {loading ? (
        <div className="rounded-xl border border-[#321a1c] bg-[#130c0d]/85 p-8 text-sm text-[#8a8569] font-mono">
          {isProd ? "Querying Soroban lending pools..." : "Querying Testnet Soroban pools..."}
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
                className="rounded-xl border border-[#321a1c] bg-[#130c0d]/85 p-5 sm:p-6 space-y-5"
              >
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                  <div className="flex items-center gap-2.5">
                    <h2 className="font-display text-lg font-semibold text-[#DCD8B1]">{m.name}</h2>
                    {!(m.enabled && !m.paused) && (
                      <span className="px-2 py-0.5 rounded bg-[#4D1212]/60 border border-[#a94444]/50 text-[11px] font-mono text-[#DCD8B1]">
                        {m.paused ? "Paused" : "Controller Disabled"}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <Link
                      href={`/markets/${m.slug}`}
                      className="rounded-lg bg-[#86E8B7] hover:bg-[#9ef0c6] px-4 py-2.5 text-sm font-semibold text-[#140708] transition-colors"
                    >
                      Lend to this pool
                    </Link>
                    <Link
                      href={`/borrow?market=${m.slug}`}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#4D1212] bg-[#4D1212]/30 hover:border-[#DCD8B1]/50 px-4 py-2.5 text-sm text-[#DCD8B1] transition-colors"
                    >
                      <span>Borrow</span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                  </div>
                </div>

                <dl className="grid grid-cols-3 gap-4 text-xs">
                  <div>
                    <dt className="text-[#8a8569]">Free to borrow</dt>
                    <dd className="font-mono tabular-nums text-sm text-[#86E8B7] mt-0.5">
                      {formatZusd(m.availableLiquidity, { maxFractionDigits: 0 })}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[#8a8569]">Interest, term</dt>
                    <dd className="font-mono tabular-nums text-sm text-[#DCD8B1] mt-0.5">
                      {formatBps(m.aprBps)} / {formatDurationDays(m.durationSec)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[#8a8569]">Collateral</dt>
                    <dd className="font-mono tabular-nums text-sm text-[#DCD8B1] mt-0.5">
                      {formatBps(m.collateralBps)}
                    </dd>
                  </div>
                </dl>

                {wallet && (
                  <div className="text-xs text-[#86E8B7] font-mono">
                    Your pool shares: {formatZusd(m.userShares, { withUnit: false })}
                  </div>
                )}

                <details data-section={`pool-${m.slug}`} className="text-xs border-t border-[#321a1c] pt-3">
                  <summary className="cursor-pointer select-none text-[#b5b08f] hover:text-[#DCD8B1]">
                    Details
                  </summary>
                  <dl className="mt-3 grid grid-cols-2 sm:grid-cols-3 gap-4">
                    <div>
                      <dt className="text-[#8a8569]">Lent out</dt>
                      <dd className="font-mono tabular-nums text-[#DCD8B1] mt-0.5">{formatZusd(m.outstandingPrincipal)}</dd>
                    </div>
                    <div>
                      <dt className="text-[#8a8569]">Utilization</dt>
                      <dd className="font-mono tabular-nums text-[#DCD8B1] mt-0.5">{formatBps(utilPct)}</dd>
                    </div>
                    <div>
                      <dt className="text-[#8a8569]">Borrower needs</dt>
                      <dd className="font-mono tabular-nums text-[#DCD8B1] mt-0.5">
                        Income {formatZusd(m.minIncome, { maxFractionDigits: 0 })}, debt to income up to{" "}
                        {formatBps(m.maxDtiBps)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[#8a8569]">Rules</dt>
                      <dd className="font-mono text-[#DCD8B1] mt-0.5">
                        v{m.policyVersion}, {shortenHash(m.policyHashHex, 6, 4)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[#8a8569]">Contract</dt>
                      <dd className="font-mono text-[#DCD8B1] mt-0.5">{shortenHash(m.contractId, 8, 6)}</dd>
                    </div>
                    <div>
                      <dt className="text-[#8a8569]">Custody check</dt>
                      <dd className="font-mono text-[#DCD8B1] mt-0.5 flex items-center gap-1.5">
                        {custodyOk ? (
                          <CheckCircle2 className="h-3.5 w-3.5 text-[#86E8B7]" />
                        ) : (
                          <ShieldCheck className="h-3.5 w-3.5 text-[#f5d0cc]" />
                        )}
                        <span>
                          holds {formatZusd(m.sacBalance)}, owes {formatZusd(m.availableLiquidity + m.lockedCollateral)}
                        </span>
                      </dd>
                    </div>
                  </dl>
                </details>
              </div>
            );
          })}
        </div>
      )}

      <section className="rounded-xl border border-[#321a1c] bg-[#130c0d]/50 p-5 space-y-2">
        <h2 className="font-display text-base font-semibold text-[#DCD8B1]">
          How overcollateralized ZUSD liquidity pools protect lenders
        </h2>
        <p className="text-xs text-[#b5b08f] leading-relaxed">
          Each LendingMarket contract isolates LP reserves and Stellar Asset Contract (SAC) collateral custody while sharing a unified global credit_id exposure limit via CreditController. Interest and collateral round up in favor of pool solvency, and default liquidation preserves LP capital recovery through ClaimableSurplus pull settlement.
        </p>
      </section>
    </div>
  );
}
