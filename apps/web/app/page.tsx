"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  Cpu,
  Database,
  FileCode2,
  Lock,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { useAppContext } from "../components/WalletContext";
import { createProtocolClients } from "../lib/rpc";
import { formatBps, formatDurationDays, formatZusd, shortenHash } from "../lib/amounts";

interface MarketSnapshot {
  key: "A" | "B";
  title: string;
  availableLiquidity: bigint;
  outstandingPrincipal: bigint;
  lockedCollateral: bigint;
  aprBps: number;
  collateralBps: number;
  durationSec: bigint;
  maxDtiBps: number;
  policyVersion: number;
  enabled: boolean;
}

export default function HomePage() {
  const { manifest, ledgerEpoch } = useAppContext();
  const [markets, setMarkets] = useState<MarketSnapshot[]>([]);
  const [activeRoot, setActiveRoot] = useState<{ version: number; rootHex: string; validUntil: bigint } | null>(null);
  const [vkInfo, setVkInfo] = useState<{ nPublic: number; vkHash: string } | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!manifest) return;
    let cancelled = false;
    (async () => {
      try {
        const clients = createProtocolClients(manifest);
        const [poolARes, poolBRes, polARes, polBRes, enA, enB, rootRes, vkRes] = await Promise.all([
          clients.marketA.get_pool().then((tx) => tx.simulate()),
          clients.marketB.get_pool().then((tx) => tx.simulate()),
          clients.policyRegistry
            .get_active_policy({ market: manifest.contracts.marketA.contractId })
            .then((tx) => tx.simulate()),
          clients.policyRegistry
            .get_active_policy({ market: manifest.contracts.marketB.contractId })
            .then((tx) => tx.simulate()),
          clients.creditController
            .is_market_enabled({ market: manifest.contracts.marketA.contractId })
            .then((tx) => tx.simulate()),
          clients.creditController
            .is_market_enabled({ market: manifest.contracts.marketB.contractId })
            .then((tx) => tx.simulate()),
          clients.credentialRegistry.active_root().then((tx) => tx.simulate()),
          clients.zkVerifier.vk_metadata().then((tx) => tx.simulate()),
        ]);

        if (cancelled) return;
        const poolA = poolARes.result.unwrap();
        const poolB = poolBRes.result.unwrap();
        const polA = polARes.result.unwrap();
        const polB = polBRes.result.unwrap();
        setMarkets([
          {
            key: "A",
            title: "Market A (Conservative)",
            availableLiquidity: poolA.available_liquidity,
            outstandingPrincipal: poolA.outstanding_principal,
            lockedCollateral: poolA.locked_collateral_total,
            aprBps: polA.apr_bps,
            collateralBps: polA.collateral_bps,
            durationSec: polA.duration_seconds,
            maxDtiBps: polA.max_dti_bps,
            policyVersion: polA.version,
            enabled: enA.result,
          },
          {
            key: "B",
            title: "Market B (Flexible)",
            availableLiquidity: poolB.available_liquidity,
            outstandingPrincipal: poolB.outstanding_principal,
            lockedCollateral: poolB.locked_collateral_total,
            aprBps: polB.apr_bps,
            collateralBps: polB.collateral_bps,
            durationSec: polB.duration_seconds,
            maxDtiBps: polB.max_dti_bps,
            policyVersion: polB.version,
            enabled: enB.result,
          },
        ]);

        if (rootRes.result.isOk()) {
          const r = rootRes.result.unwrap();
          setActiveRoot({
            version: r.version,
            rootHex: Buffer.from(r.root).toString("hex"),
            validUntil: r.valid_until,
          });
        }
        const [, vkHashBytes, nPublic] = vkRes.result;
        setVkInfo({
          nPublic,
          vkHash: Buffer.from(vkHashBytes).toString("hex"),
        });
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [manifest]);

  const totalTvl = markets.reduce(
    (acc, m) => acc + m.availableLiquidity + m.outstandingPrincipal,
    0n
  );

  return (
    <div className="space-y-10">
      <section className="relative overflow-hidden rounded-2xl border border-zinc-800 bg-gradient-to-br from-zinc-900 via-[#111116] to-violet-950/30 p-7 sm:p-10">
        <div className="max-w-3xl space-y-5">
          <div className="inline-flex items-center gap-2 rounded-full border border-violet-500/30 bg-violet-500/10 px-3 py-1 text-xs font-mono text-violet-300">
            <span>Stellar Testnet Protocol 30</span>
            <span className="text-violet-500">•</span>
            <span>6 Caatinga-Wired Contracts</span>
            <span className="text-violet-500">•</span>
            <span>BN254 Groth16</span>
          </div>

          <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight text-zinc-50 leading-tight">
            Private Zero-Knowledge Underwriting with Unified Cross-Market Credit Limits
          </h1>

          <p className="text-sm sm:text-base text-zinc-400 leading-relaxed">
            ZekCap lets borrowers prove income, debt-to-income ratio, and asset eligibility inside a
            browser Web Worker without disclosing raw financials on-chain—while a single atomic{" "}
            <code className="font-mono text-violet-300">CreditController</code> blocks split-market
            Sybil over-borrowing across independent Soroban pools.
          </p>

          <div className="flex flex-wrap gap-3 pt-2">
            <Link
              href="/borrow"
              className="inline-flex items-center gap-2 rounded-lg bg-violet-600 hover:bg-violet-500 px-4 py-2.5 text-sm font-medium text-white transition-colors"
            >
              <span>Prove &amp; Borrow ZUSD</span>
              <ArrowRight className="h-4 w-4" />
            </Link>
            <Link
              href="/passport"
              className="inline-flex items-center gap-2 rounded-lg border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 px-4 py-2.5 text-sm font-medium text-zinc-200 transition-colors"
            >
              <Lock className="h-4 w-4 text-violet-400" />
              <span>Manage ZK Passport</span>
            </Link>
            <Link
              href="/security-lab"
              className="inline-flex items-center gap-2 rounded-lg border border-zinc-800 bg-zinc-950/70 hover:border-zinc-700 px-4 py-2.5 text-sm font-medium text-zinc-300 transition-colors"
            >
              <ShieldAlert className="h-4 w-4 text-rose-400" />
              <span>Open Security Lab</span>
            </Link>
          </div>
        </div>
      </section>

      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-5 space-y-1">
          <div className="text-xs text-zinc-400 flex items-center gap-2">
            <Database className="h-3.5 w-3.5 text-violet-400" />
            <span>Live Testnet Pool NAV</span>
          </div>
          <div className="text-xl font-semibold font-mono tabular-nums text-zinc-100">
            {loading ? "Loading..." : formatZusd(totalTvl)}
          </div>
          <div className="text-[11px] font-mono text-zinc-500">
            Across Market A &amp; Market B ({manifest?.asset.code ?? "ZUSD"} SAC)
          </div>
        </div>

        <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-5 space-y-1">
          <div className="text-xs text-zinc-400 flex items-center gap-2">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
            <span>Active Issuer Root</span>
          </div>
          <div className="text-xl font-semibold font-mono tabular-nums text-zinc-100">
            {activeRoot ? `v${activeRoot.version}` : loading ? "Loading..." : "None"}
          </div>
          <div className="text-[11px] font-mono text-zinc-500">
            {activeRoot
              ? `${shortenHash(activeRoot.rootHex, 6, 6)} • exp ${activeRoot.validUntil}`
              : `Epoch ${ledgerEpoch.toString()}`}
          </div>
        </div>

        <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-5 space-y-1">
          <div className="text-xs text-zinc-400 flex items-center gap-2">
            <Cpu className="h-3.5 w-3.5 text-violet-400" />
            <span>Groth16 Verifier (V1)</span>
          </div>
          <div className="text-xl font-semibold font-mono tabular-nums text-zinc-100">
            {vkInfo ? `${vkInfo.nPublic} Public Signals` : "11 Public Signals"}
          </div>
          <div className="text-[11px] font-mono text-zinc-500">
            VK: {vkInfo ? shortenHash(vkInfo.vkHash, 8, 6) : "Loading..."}
          </div>
        </div>

        <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-5 space-y-1">
          <div className="text-xs text-zinc-400 flex items-center gap-2">
            <FileCode2 className="h-3.5 w-3.5 text-emerald-400" />
            <span>Caatinga Orchestration</span>
          </div>
          <div className="text-xl font-semibold font-mono tabular-nums text-zinc-100">
            {manifest ? `${Object.keys(manifest.contracts).length} Contracts` : "6 Contracts"}
          </div>
          <div className="text-[11px] font-mono text-zinc-500">
            5 Rust crates wired via `caatinga.config.ts`
          </div>
        </div>
      </section>

      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-lg font-semibold text-zinc-100">
              Live Testnet Lending Markets
            </h2>
            <p className="text-xs text-zinc-400">
              Independent liquidity &amp; underwriting policies sharing one global `CreditController`.
            </p>
          </div>
          <Link
            href="/markets"
            className="text-xs font-medium text-violet-400 hover:text-violet-300 flex items-center gap-1"
          >
            <span>Explore all markets</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {markets.map((m) => (
            <div
              key={m.key}
              className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-6 flex flex-col justify-between gap-5"
            >
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h3 className="text-base font-semibold text-zinc-100">{m.title}</h3>
                  <p className="text-xs font-mono text-zinc-500 mt-0.5">
                    Policy v{m.policyVersion} • Max DTI {formatBps(m.maxDtiBps)} • Term{" "}
                    {formatDurationDays(m.durationSec)}
                  </p>
                </div>
                <span
                  className={`px-2 py-0.5 rounded text-[11px] font-mono ${
                    m.enabled
                      ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
                      : "bg-rose-500/15 text-rose-300 border border-rose-500/30"
                  }`}
                >
                  {m.enabled ? "Controller Enabled" : "Disabled"}
                </span>
              </div>

              <div className="grid grid-cols-3 gap-3 text-xs border-y border-zinc-800/80 py-3">
                <div>
                  <div className="text-zinc-500">Available</div>
                  <div className="font-mono tabular-nums font-medium text-zinc-100 mt-0.5">
                    {formatZusd(m.availableLiquidity)}
                  </div>
                </div>
                <div>
                  <div className="text-zinc-500">Fixed APR</div>
                  <div className="font-mono tabular-nums font-medium text-violet-300 mt-0.5">
                    {formatBps(m.aprBps)}
                  </div>
                </div>
                <div>
                  <div className="text-zinc-500">Collateral</div>
                  <div className="font-mono tabular-nums font-medium text-zinc-100 mt-0.5">
                    {formatBps(m.collateralBps)}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-3">
                <Link
                  href={`/markets/${m.key}`}
                  className="flex-1 text-center rounded-lg border border-zinc-700 hover:border-zinc-500 py-2 text-xs font-medium text-zinc-200 transition-colors"
                >
                  Inspect &amp; LP Deposit
                </Link>
                <Link
                  href={`/borrow?market=${m.key}`}
                  className="flex-1 text-center rounded-lg bg-violet-600/90 hover:bg-violet-500 py-2 text-xs font-medium text-white transition-colors"
                >
                  Borrow from Market {m.key}
                </Link>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
