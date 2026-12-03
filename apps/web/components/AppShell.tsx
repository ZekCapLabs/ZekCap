"use client";

import React, { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Wallet,
  Menu,
  X,
  AlertTriangle,
  RefreshCw,
  LogOut,
} from "lucide-react";
import { useAppContext } from "./WalletContext";
import { ErrorBoundary } from "./ErrorBoundary";
import { MonumentFooter } from "./motion/MonumentFooter";
import { SmoothScroll } from "./motion/SmoothScroll";
import { formatZusd, shortenHash } from "../lib/amounts";

const MAIN_NAV = [
  { href: "/dashboard", label: "Dashboard", match: ["/dashboard", "/onboarding"], exact: ["/dashboard/borrow"] },
  { href: "/dashboard/borrow", label: "Borrow", match: ["/dashboard/borrow"] },
  { href: "/vaults", label: "Vaults", match: ["/vaults"] },
  { href: "/profile", label: "Profile", match: ["/profile"] },
];

const REVIEW_NAV = [
  { href: "/security-lab", label: "Security Lab", hint: "Attack the protocol and watch it refuse" },
  { href: "/protocol", label: "Contracts", hint: "Deployment, wiring and code hashes" },
  { href: "/portfolio", label: "V1 loans", hint: "Repay loans opened before V3 (repayment only)" },
];

const isActive = (pathname: string, paths: readonly string[], except: readonly string[] = []) =>
  !except.some((p) => pathname === p || pathname.startsWith(p + "/")) &&
  paths.some((p) => pathname === p || pathname.startsWith(p + "/"));

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const {
    appMode,
    setAppMode,
    modeLocked,
    manifest,
    manifestError,
    wallet,
    walletBusy,
    walletError,
    zusdBalance,
    ledgerSeq,
    secondsToUtcMidnight,
    nearEpochBoundary,
    connectWallet,
    disconnectWallet,
    refreshWalletState,
  } = useAppContext();
  const isProd = appMode === "production";

  const renderModeSwitcher = (ariaLabel: string, wrapperClass: string) =>
    !modeLocked && (
      <div
        role="group"
        aria-label={ariaLabel}
        className={`items-center rounded-lg border border-[#4D1212] bg-[#130c0d] p-0.5 text-[11px] font-mono ${wrapperClass}`}
      >
        {(["demo", "production"] as const).map((m) => {
          const active = m === "production" ? isProd : !isProd;
          const activeCls =
            m === "production"
              ? "bg-[#86E8B7] text-[#140708] font-semibold"
              : "bg-[#4D1212] text-[#DCD8B1] font-semibold";
          return (
            <button
              key={m}
              type="button"
              onClick={() => setAppMode(m)}
              aria-pressed={active}
              className={`px-2 py-0.5 rounded-md transition-colors ${
                active ? activeCls : "text-[#8a8569] hover:text-[#DCD8B1]"
              }`}
            >
              {m === "production" ? "Prod" : "Demo"}
            </button>
          );
        })}
      </div>
    );

  return (
    <div className="min-h-screen flex flex-col bg-[#0b0809] text-[#DCD8B1]">
      <header className="sticky top-0 z-40 border-b border-[#321a1c] bg-[#0b0809]/85 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-6">
            <Link href="/" aria-label="ZekCap home" className="flex items-center gap-2.5 group shrink-0">
              <div className="h-8 w-8 rounded-full bg-[#130c0d] border border-[#4D1212] flex items-center justify-center group-hover:border-[#86E8B7] transition-colors shrink-0">
                <svg viewBox="0 0 32 32" className="h-6 w-6" aria-hidden="true">
                  <path d="M16 3.5 A12.5 12.5 0 1 1 3.5 16" fill="none" stroke="#DCD8B1" strokeWidth="2" strokeLinecap="round" />
                  <circle cx="3.5" cy="16" r="2.3" fill="#86E8B7" />
                  <polygon points="16,7 11.2,14.8 20.8,14.8" fill="#DCD8B1" />
                  <polygon points="16,14.2 20.2,16.1 16,18 11.8,16.1" fill="#86E8B7" />
                  <polygon points="12,17.8 20,17.8 16,25" fill="#DCD8B1" fillOpacity="0.68" />
                </svg>
              </div>
              <div className={`${wallet ? "hidden sm:flex" : "flex"} flex-col leading-tight whitespace-nowrap`}>
                <span className="font-display font-semibold tracking-tight text-sm text-[#DCD8B1]">
                  ZekCap
                </span>
                <span className="hidden sm:block text-[10px] font-mono text-[#8a8569]">
                  Private credit on Stellar
                </span>
              </div>
            </Link>

            <nav aria-label="Main" className="hidden lg:flex items-center gap-1">
              {MAIN_NAV.map((item) => {
                const active = isActive(pathname, item.match, "exact" in item ? item.exact : []);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    aria-current={active ? "page" : undefined}
                    className={`px-3 py-1.5 rounded-md text-sm transition-colors ${
                      active
                        ? "bg-[#4D1212]/60 border border-[#86E8B7]/35 text-[#86E8B7]"
                        : "text-[#b5b08f] hover:text-[#DCD8B1] hover:bg-[#1c1012]"
                    }`}
                  >
                    {item.label}
                  </Link>
                );
              })}
              <details
                key={pathname}
                className="relative"
                onKeyDown={(e) => {
                  if (e.key === "Escape") e.currentTarget.removeAttribute("open");
                }}
                onBlur={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.removeAttribute("open");
                }}
              >
                <summary
                  className={`list-none cursor-pointer px-3 py-1.5 rounded-md text-sm transition-colors ${
                    isActive(pathname, REVIEW_NAV.map((r) => r.href))
                      ? "bg-[#4D1212]/60 border border-[#86E8B7]/35 text-[#86E8B7]"
                      : "text-[#b5b08f] hover:text-[#DCD8B1] hover:bg-[#1c1012]"
                  }`}
                >
                  Proof &amp; security
                </summary>
                <div className="absolute left-0 top-full mt-2 w-72 rounded-xl border border-[#4D1212] bg-[#130c0d] p-1.5 shadow-xl">
                  {REVIEW_NAV.map((item) => (
                    <Link
                      key={item.href}
                      href={item.href}
                      className="block rounded-lg px-3 py-2 hover:bg-[#4D1212]/35 transition-colors"
                    >
                      <span className="block font-display text-sm text-[#DCD8B1]">{item.label}</span>
                      <span className="block text-xs text-[#8a8569]">{item.hint}</span>
                    </Link>
                  ))}
                </div>
              </details>
            </nav>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-3">
            {renderModeSwitcher("Interface mode", "hidden sm:inline-flex shrink-0")}
            <div className="hidden sm:flex items-center gap-2 px-2.5 py-1 rounded-md bg-[#130c0d] border border-[#321a1c] text-[11px] font-mono text-[#DCD8B1]">
              <span className={`h-1.5 w-1.5 rounded-full ${isProd ? "bg-[#86E8B7]" : "bg-[#DCD8B1]"}`} />
              <span>{isProd ? (manifest?.network === "mainnet" ? "Mainnet" : "Production UI") : "Testnet"}</span>
            </div>

            {wallet ? (
              <div className="flex items-center gap-2">
                {zusdBalance !== null && (
                  <span className="hidden md:inline-flex px-2.5 py-1 rounded-md bg-[#130c0d] border border-[#321a1c] text-xs font-mono tabular-nums text-[#86E8B7]">
                    {formatZusd(zusdBalance)}
                  </span>
                )}
                <button
                  onClick={refreshWalletState}
                  title="Refresh balance and ledger clock"
                  className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#130c0d] border border-[#4D1212] hover:border-[#86E8B7]/60 text-xs font-mono text-[#DCD8B1] transition-colors"
                >
                  <Wallet className="h-3.5 w-3.5 text-[#86E8B7]" />
                  <span>{shortenHash(wallet.address, 5, 4)}</span>
                  <RefreshCw className="h-3 w-3 text-[#8a8569]" />
                </button>
                <button
                  onClick={disconnectWallet}
                  title="Disconnect wallet"
                  aria-label="Disconnect wallet"
                  className="p-1.5 rounded-lg bg-[#130c0d] border border-[#321a1c] hover:border-[#4D1212] text-[#8a8569] hover:text-[#DCD8B1] transition-colors"
                >
                  <LogOut className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : (
              <button
                onClick={connectWallet}
                disabled={walletBusy || !manifest}
                className="inline-flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-3.5 py-1.5 rounded-lg bg-[#86E8B7] hover:bg-[#9ef0c6] disabled:opacity-50 text-[11px] sm:text-xs font-semibold text-[#140708] transition-colors whitespace-nowrap shrink-0"
              >
                <Wallet className="h-3.5 w-3.5 shrink-0" />
                <span>{walletBusy ? "Connecting..." : "Connect wallet"}</span>
              </button>
            )}

            <button
              onClick={() => setMobileOpen((v) => !v)}
              className="lg:hidden p-2 rounded-md border border-[#321a1c] text-[#DCD8B1] hover:bg-[#1c1012]"
              aria-label="Toggle navigation"
            >
              {mobileOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
            </button>
          </div>
        </div>

        {mobileOpen && (
          <nav aria-label="Main" className="lg:hidden border-t border-[#321a1c] px-4 py-3 flex flex-col gap-1 bg-[#0b0809]">
            {[...MAIN_NAV, ...REVIEW_NAV].map((item, i) => (
              <React.Fragment key={item.href}>
                {i === MAIN_NAV.length && (
                  <div className="px-3 pt-3 pb-1 text-xs font-mono text-[#8a8569]">Proof &amp; security</div>
                )}
                <Link
                  href={item.href}
                  onClick={() => setMobileOpen(false)}
                  className={`px-3 py-2.5 rounded-md text-sm ${
                    pathname === item.href
                      ? "bg-[#4D1212]/60 text-[#86E8B7]"
                      : "text-[#b5b08f] hover:bg-[#1c1012]"
                  }`}
                >
                  {item.label}
                </Link>
              </React.Fragment>
            ))}
            {!modeLocked && (
              <div className="px-3 pt-3 mt-1 border-t border-[#321a1c] flex items-center justify-between sm:hidden">
                <span className="text-xs text-[#8a8569] font-mono">Mode</span>
                {renderModeSwitcher("Mobile interface mode", "inline-flex")}
              </div>
            )}
          </nav>
        )}
      </header>

      {(manifestError || walletError || nearEpochBoundary) && (
        <div className="max-w-7xl w-full mx-auto px-4 sm:px-6 pt-4 space-y-2">
          {manifestError && (
            <div className="flex items-start gap-2.5 p-3 rounded-lg border border-[#a94444]/60 bg-[#4D1212]/50 text-[#f5d0cc] text-xs">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-[#f5d0cc]" />
              <span>Deployment manifest error: {manifestError}</span>
            </div>
          )}
          {walletError && (
            <div className="flex items-start gap-2.5 p-3 rounded-lg border border-[#DCD8B1]/35 bg-[#4D1212]/35 text-[#DCD8B1] text-xs">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-[#DCD8B1]" />
              <span>{walletError}</span>
            </div>
          )}
          {nearEpochBoundary && (
            <div className="flex items-start gap-2.5 p-3 rounded-lg border border-[#DCD8B1]/35 bg-[#4D1212]/35 text-[#DCD8B1] text-xs">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-[#DCD8B1]" />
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
            : "flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 py-8"
        }
      >
        <ErrorBoundary>{children}</ErrorBoundary>
      </main>

      {pathname === "/" ? (
        <MonumentFooter status={<>{isProd ? "ZekCap Protocol • Zero-Knowledge Credit" : "Testnet demo, not audited"}{ledgerSeq ? <span className="font-mono">, ledger #{ledgerSeq}</span> : ""}. Live figures are read from Stellar Testnet.</>} />
      ) : (
        <footer className="border-t border-[#321a1c] bg-[#0b0809] py-5 text-xs text-[#8a8569]">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
            <div>
              {isProd ? "ZekCap Protocol • Zero-Knowledge Credit" : "Testnet demo, not audited"}
              {ledgerSeq ? <span className="font-mono">, ledger #{ledgerSeq}</span> : ""}
            </div>
            <div className="flex items-center gap-4">
              <Link href="/protocol" className="hover:text-[#86E8B7] transition-colors">
                Contracts
              </Link>
              <Link href="/security-lab" className="hover:text-[#86E8B7] transition-colors">
                Security Lab
              </Link>
              <Link href="/proof" className="hover:text-[#86E8B7] transition-colors">
                Proof Workbench
              </Link>
            </div>
          </div>
        </footer>
      )}
      {pathname === "/" && <SmoothScroll />}
    </div>
  );
}
