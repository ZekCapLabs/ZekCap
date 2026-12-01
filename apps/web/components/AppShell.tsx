"use client";

import React, { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ShieldCheck,
  Wallet,
  Menu,
  X,
  AlertTriangle,
  RefreshCw,
  LogOut,
} from "lucide-react";
import { useAppContext } from "./WalletContext";
import { ErrorBoundary } from "./ErrorBoundary";
import { formatZusd, shortenHash } from "../lib/amounts";

const NAV_ITEMS = [
  { href: "/passport", label: "Passport" },
  { href: "/markets", label: "Markets" },
  { href: "/borrow", label: "Borrow" },
  { href: "/portfolio", label: "Portfolio" },
  { href: "/proof", label: "Proof Workbench" },
  { href: "/security-lab", label: "Security Lab" },
  { href: "/protocol", label: "Protocol" },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const {
    manifest,
    manifestError,
    wallet,
    walletBusy,
    walletError,
    zusdBalance,
    ledgerEpoch,
    ledgerSeq,
    secondsToUtcMidnight,
    nearEpochBoundary,
    connectWallet,
    disconnectWallet,
    refreshWalletState,
  } = useAppContext();

  return (
    <div className="min-h-screen flex flex-col bg-[#090a0c] text-zinc-100">
      <header className="sticky top-0 z-40 border-b border-zinc-800/80 bg-[#090a0c]/80 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-6">
            <Link href="/" aria-label="ZekCap home" className="flex items-center gap-2.5 group shrink-0">
              <div className="h-8 w-8 rounded-lg bg-violet-600/20 border border-violet-500/40 flex items-center justify-center text-violet-400 group-hover:border-violet-400 transition-colors shrink-0">
                <ShieldCheck className="h-4 w-4" />
              </div>
              <div className={`${wallet ? "hidden sm:flex" : "flex"} flex-col leading-tight whitespace-nowrap`}>
                <span className="font-semibold tracking-tight text-sm text-zinc-100">
                  ZekCap
                </span>
                <span className="text-[10px] font-mono text-zinc-400">
                  Soroban ZK Credit
                </span>
              </div>
            </Link>

            <nav className="hidden lg:flex items-center gap-1">
              {NAV_ITEMS.map((item) => {
                const active =
                  pathname === item.href ||
                  (item.href !== "/" && pathname.startsWith(item.href + "/"));
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                      active
                        ? "bg-violet-600/20 text-violet-300 border border-violet-500/30"
                        : "text-zinc-400 hover:text-zinc-100 hover:bg-zinc-900"
                    }`}
                  >
                    {item.label}
                  </Link>
                );
              })}
            </nav>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-3">
            <div className="hidden sm:flex items-center gap-2 px-2.5 py-1 rounded-md bg-zinc-900/90 border border-zinc-800 text-[11px] font-mono text-zinc-300">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
              <span>Testnet P{manifest?.protocolVersion ?? 30}</span>
              <span className="text-zinc-600">|</span>
              <span>Epoch {ledgerEpoch.toString()}</span>
            </div>

            {wallet ? (
              <div className="flex items-center gap-2">
                {zusdBalance !== null && (
                  <span className="hidden md:inline-flex px-2.5 py-1 rounded-md bg-zinc-900 border border-zinc-800 text-xs font-mono tabular-nums text-emerald-300">
                    {formatZusd(zusdBalance)}
                  </span>
                )}
                <button
                  onClick={refreshWalletState}
                  title="Refresh balance and ledger clock"
                  className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-zinc-900 border border-zinc-700 hover:border-violet-500/60 text-xs font-mono text-zinc-100 transition-colors"
                >
                  <Wallet className="h-3.5 w-3.5 text-violet-400" />
                  <span>{shortenHash(wallet.address, 5, 4)}</span>
                  <RefreshCw className="h-3 w-3 text-zinc-400" />
                </button>
                <button
                  onClick={disconnectWallet}
                  title="Disconnect wallet"
                  aria-label="Disconnect wallet"
                  className="p-1.5 rounded-lg bg-zinc-900 border border-zinc-800 hover:border-zinc-600 text-zinc-400 hover:text-zinc-200 transition-colors"
                >
                  <LogOut className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : (
              <button
                onClick={connectWallet}
                disabled={walletBusy || !manifest}
                className="inline-flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-3.5 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-[11px] sm:text-xs font-medium text-white transition-colors whitespace-nowrap shrink-0"
              >
                <Wallet className="h-3.5 w-3.5 shrink-0" />
                <span>{walletBusy ? "Connecting..." : "Connect Freighter"}</span>
              </button>
            )}

            <button
              onClick={() => setMobileOpen((v) => !v)}
              className="lg:hidden p-2 rounded-md border border-zinc-800 text-zinc-300 hover:bg-zinc-900"
              aria-label="Toggle navigation"
            >
              {mobileOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
            </button>
          </div>
        </div>

        {mobileOpen && (
          <nav className="lg:hidden border-t border-zinc-800 px-4 py-3 flex flex-col gap-1 bg-[#09090b]">
            {NAV_ITEMS.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setMobileOpen(false)}
                className={`px-3 py-2 rounded-md text-sm font-medium ${
                  pathname === item.href
                    ? "bg-violet-600/20 text-violet-300"
                    : "text-zinc-300 hover:bg-zinc-900"
                }`}
              >
                {item.label}
              </Link>
            ))}
          </nav>
        )}
      </header>

      {(manifestError || walletError || nearEpochBoundary) && (
        <div className="max-w-7xl w-full mx-auto px-4 sm:px-6 pt-4 space-y-2">
          {manifestError && (
            <div className="flex items-start gap-2.5 p-3 rounded-lg border border-rose-500/40 bg-rose-950/30 text-rose-200 text-xs">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-rose-400" />
              <span>Deployment manifest error: {manifestError}</span>
            </div>
          )}
          {walletError && (
            <div className="flex items-start gap-2.5 p-3 rounded-lg border border-amber-500/40 bg-amber-950/30 text-amber-200 text-xs">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-400" />
              <span>{walletError}</span>
            </div>
          )}
          {nearEpochBoundary && (
            <div className="flex items-start gap-2.5 p-3 rounded-lg border border-amber-500/40 bg-amber-950/30 text-amber-200 text-xs">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-400" />
              <span>
                UTC epoch rollover in {secondsToUtcMidnight}s. Wait for rollover or regenerate a
                fresh proof right after UTC 00:00 to avoid `StaleEpoch (#7)`.
              </span>
            </div>
          )}
        </div>
      )}

      <main
        className={
          pathname === "/"
            ? "flex-1 w-full"
            : "flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-8"
        }
      >
        <ErrorBoundary>{children}</ErrorBoundary>
      </main>

      <footer className="border-t border-zinc-900 bg-[#09090b] py-5 text-xs text-zinc-500">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
          <div className="font-mono">
            ZekCap Protocol • BN254 Groth16 + Caatinga Soroban Multi-Contract Lending
            {ledgerSeq ? ` • Ledger #${ledgerSeq}` : ""}
          </div>
          <div className="flex items-center gap-4">
            <Link href="/protocol" className="hover:text-zinc-300 transition-colors">
              Deployments &amp; Caatinga
            </Link>
            <Link href="/security-lab" className="hover:text-zinc-300 transition-colors">
              Security Lab
            </Link>
            <Link href="/proof" className="hover:text-zinc-300 transition-colors">
              Artifact Hashes
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
