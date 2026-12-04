"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Blocks,
  ChevronsLeft,
  ChevronsRight,
  Compass,
  Coins,
  FileCheck2,
  FlaskConical,
  History,
  Landmark,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  RefreshCw,
  ShieldCheck,
  Sun,
  Wallet,
  X,
} from "lucide-react";
import { useAppContext } from "./WalletContext";
import { ErrorBoundary } from "./ErrorBoundary";
import { GuidedTour } from "./GuidedTour";
import { ZekCapMark, StellarSparkMark } from "./ZekCapMark";
import { MonumentFooter } from "./motion/MonumentFooter";
import { SmoothScroll } from "./motion/SmoothScroll";
import { formatZusd, shortenHash } from "../lib/amounts";

interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  match: readonly string[];
  except?: readonly string[];
}

interface NavGroup {
  group: string;
  items: NavItem[];
}

const SIDEBAR_GROUPS: NavGroup[] = [
  {
    group: "Overview",
    items: [
      {
        href: "/dashboard",
        label: "Overview",
        icon: LayoutDashboard,
        match: ["/dashboard"],
        except: ["/dashboard/borrow", "/dashboard/history", "/dashboard/loans"],
      },
    ],
  },
  {
    group: "Borrow & Earn",
    items: [
      {
        href: "/dashboard/borrow",
        label: "Borrow",
        icon: Coins,
        match: ["/dashboard/borrow", "/borrow"],
      },
      {
        href: "/vaults",
        label: "Vaults",
        icon: Landmark,
        match: ["/vaults", "/markets"],
      },
      {
        href: "/dashboard/history",
        label: "Loans & History",
        icon: History,
        match: ["/dashboard/history", "/dashboard/loans", "/loans"],
      },
    ],
  },
  {
    group: "Identity",
    items: [
      {
        href: "/profile",
        label: "Passport & Profile",
        icon: FileCheck2,
        match: ["/profile", "/passport", "/onboarding"],
      },
    ],
  },
  {
    group: "Verify",
    items: [
      {
        href: "/protocol",
        label: "Contracts",
        icon: Blocks,
        match: ["/protocol", "/explorer"],
      },
      {
        href: "/security-lab",
        label: "Security Lab",
        icon: FlaskConical,
        match: ["/security-lab"],
      },
      {
        href: "/proof",
        label: "Proof & Legacy",
        icon: ShieldCheck,
        match: ["/proof", "/portfolio"],
      },
    ],
  },
];

const LANDING_LINKS = [
  { href: "#how-it-works", label: "How it works" },
  { href: "#comparison", label: "Compare" },
  { href: "#faq", label: "FAQ" },
];

const isItemActive = (pathname: string, item: NavItem) => {
  if (item.except?.some((p) => pathname === p || pathname.startsWith(p + "/"))) return false;
  return item.match.some((p) => pathname === p || pathname.startsWith(p + "/"));
};

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const isLanding = pathname === "/";
  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const {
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
    startTour,
    theme,
    toggleTheme,
  } = useAppContext();

  const ThemeButton = (
    <button
      type="button"
      onClick={toggleTheme}
      aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
      title={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
      className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-card hover:border-line-strong hover:bg-elevated px-2.5 py-1.5 text-xs font-medium text-ink transition-colors shrink-0"
    >
      {theme === "dark" ? (
        <Sun className="h-3.5 w-3.5 text-gold" />
      ) : (
        <Moon className="h-3.5 w-3.5 text-brand" />
      )}
      <span className="hidden sm:inline">{theme === "dark" ? "Light" : "Dark"}</span>
    </button>
  );

  const breadcrumb = useMemo(() => {
    for (const g of SIDEBAR_GROUPS) {
      for (const item of g.items) {
        if (isItemActive(pathname, item)) return { group: g.group, page: item.label };
      }
    }
    return { group: "App", page: pathname.replace(/^\//, "") || "Overview" };
  }, [pathname]);

  const renderWalletControls = (includeTourAnchor: boolean) =>
    wallet ? (
      <div
        className="flex items-center gap-2"
        {...(includeTourAnchor ? { "data-tour": "wallet-btn" } : {})}
      >
        {zusdBalance !== null && (
          <span className="hidden md:inline-flex px-2.5 py-1 rounded-lg bg-card border border-line text-xs font-mono tabular-nums text-brand">
            {formatZusd(zusdBalance)}
          </span>
        )}
        <button
          type="button"
          onClick={refreshWalletState}
          title="Refresh balance and ledger clock"
          className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-card border border-line-strong hover:border-brand/60 text-xs font-mono text-ink transition-colors"
        >
          <Wallet className="h-3.5 w-3.5 text-brand" />
          <span>{shortenHash(wallet.address, 5, 4)}</span>
          <RefreshCw className="h-3 w-3 text-muted" />
        </button>
        <button
          type="button"
          onClick={disconnectWallet}
          title="Disconnect Varial"
          aria-label="Disconnect Varial"
          className="p-1.5 rounded-lg bg-card border border-line hover:border-line-strong text-muted hover:text-ink transition-colors"
        >
          <LogOut className="h-3.5 w-3.5" />
        </button>
      </div>
    ) : (
      <button
        type="button"
        onClick={connectWallet}
        disabled={walletBusy || !manifest}
        {...(includeTourAnchor ? { "data-tour": "wallet-btn" } : {})}
        className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg bg-brand hover:bg-brand-hover disabled:opacity-50 text-xs font-semibold text-brand-ink transition-colors whitespace-nowrap shrink-0"
      >
        <Wallet className="h-3.5 w-3.5 shrink-0" />
        <span>{walletBusy ? "Connecting Varial..." : "Connect Varial"}</span>
      </button>
    );

  const banners = (manifestError || walletError || nearEpochBoundary) && (
    <div className="max-w-5xl w-full mx-auto px-4 sm:px-6 pt-4 space-y-2">
      {manifestError && (
        <div className="flex items-start gap-2.5 p-3 rounded-lg border border-danger-line bg-danger-bg text-danger text-xs">
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>Deployment manifest error: {manifestError}</span>
        </div>
      )}
      {walletError && (
        <div className="flex items-start gap-2.5 p-3 rounded-lg border border-warn-line bg-warn-bg text-warn text-xs">
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{walletError}</span>
        </div>
      )}
      {nearEpochBoundary && (
        <div className="flex items-start gap-2.5 p-3 rounded-lg border border-warn-line bg-warn-bg text-warn text-xs">
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>
            UTC epoch rollover in {secondsToUtcMidnight}s. Wait for rollover or regenerate a fresh
            proof right after UTC 00:00 to avoid StaleEpoch (#7).
          </span>
        </div>
      )}
    </div>
  );

  // =========================================================================
  // 1. PUBLIC LANDING SHELL (/): clean top bar + Launch App button (no app nav clutter)
  // =========================================================================
  if (isLanding) {
    return (
      <div className="min-h-screen flex flex-col bg-canvas text-ink">
        <div className="border-b border-line bg-elevated py-1.5 px-4 text-center font-mono text-[11px] text-ink-2 flex items-center justify-center gap-2">
          <span className="h-1.5 w-1.5 rounded-full bg-brand" />
          <span>Beta · Stellar Testnet · Experimental, not audited</span>
        </div>

        <header className="sticky top-0 z-40 border-b border-line bg-canvas/85 backdrop-blur-md">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
            <div className="flex items-center gap-8">
              <Link href="/" aria-label="ZekCap home" className="flex items-center gap-2.5 group shrink-0">
                <div className="h-8 w-8 rounded-full bg-card border border-line-strong flex items-center justify-center group-hover:border-brand transition-colors shrink-0">
                  <ZekCapMark className="h-6 w-6" />
                </div>
                <div className="flex flex-col leading-tight whitespace-nowrap">
                  <div className="flex items-center gap-1.5">
                    <span className="font-display font-semibold tracking-tight text-sm text-ink">
                      ZekCap
                    </span>
                    <span
                      title="Built on Stellar"
                      className="inline-flex items-center justify-center shrink-0"
                    >
                      <StellarSparkMark className="h-[18px] w-[18px]" />
                    </span>
                  </div>
                  <span className="hidden sm:block text-[10px] font-mono text-muted">
                    Private credit on Stellar
                  </span>
                </div>
              </Link>

              <nav aria-label="Landing sections" className="hidden md:flex items-center gap-1">
                {LANDING_LINKS.map((item) => (
                  <a
                    key={item.href}
                    href={item.href}
                    className="px-3 py-1.5 rounded-md text-sm text-ink-2 hover:text-ink hover:bg-elevated transition-colors"
                  >
                    {item.label}
                  </a>
                ))}
              </nav>
            </div>

            <div className="flex items-center gap-2.5">
              {ThemeButton}
              <Link
                href="/dashboard"
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-brand hover:bg-brand-hover text-xs sm:text-sm font-semibold text-brand-ink transition-colors whitespace-nowrap"
              >
                <span>Launch App</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
              <button
                type="button"
                onClick={() => setMobileOpen((v) => !v)}
                className="md:hidden p-2 rounded-md border border-line text-ink hover:bg-elevated"
                aria-label="Toggle landing navigation"
              >
                {mobileOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
              </button>
            </div>
          </div>

          {mobileOpen && (
            <nav aria-label="Landing mobile" className="md:hidden border-t border-line px-4 py-3 flex flex-col gap-1 bg-canvas">
              {LANDING_LINKS.map((item) => (
                <a
                  key={item.href}
                  href={item.href}
                  onClick={() => setMobileOpen(false)}
                  className="px-3 py-2 rounded-md text-sm text-ink-2 hover:text-ink"
                >
                  {item.label}
                </a>
              ))}
            </nav>
          )}
        </header>

        {banners}

        <main className="flex-1 w-full">
          <ErrorBoundary>{children}</ErrorBoundary>
        </main>

        <MonumentFooter
          status={
            <>
              Beta · Stellar Testnet{ledgerSeq ? <span className="font-mono">, ledger #{ledgerSeq}</span> : ""}.
              {" "}Not affiliated with or endorsed by the Stellar Development Foundation.
            </>
          }
        />
        <SmoothScroll />
      </div>
    );
  }

  // =========================================================================
  // 2. USER APP SHELL (all routes except /): Left Sidebar + Minimal Topbar + Guide
  // =========================================================================
  const renderSidebarNav = (isMobileDrawer: boolean) => (
    <div className="flex flex-col h-full">
      <div className="h-14 px-4 flex items-center justify-between border-b border-line shrink-0">
        <Link
          href="/dashboard"
          onClick={() => isMobileDrawer && setMobileOpen(false)}
          className="flex items-center gap-2.5 min-w-0"
        >
          <div className="h-8 w-8 rounded-full bg-card border border-line-strong flex items-center justify-center shrink-0">
            <ZekCapMark className="h-6 w-6" />
          </div>
          {(!collapsed || isMobileDrawer) && (
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="font-display font-semibold tracking-tight text-sm text-ink truncate">
                ZekCap
              </span>
              <span
                title="Built on Stellar"
                className="inline-flex items-center justify-center shrink-0"
              >
                <StellarSparkMark className="h-[18px] w-[18px]" />
              </span>
            </div>
          )}
        </Link>

        {isMobileDrawer ? (
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            aria-label="Close navigation"
            className="p-1.5 rounded-md text-muted hover:text-ink hover:bg-elevated"
          >
            <X className="h-4 w-4" />
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            className="p-1.5 rounded-md text-muted hover:text-ink hover:bg-elevated transition-colors"
          >
            {collapsed ? <ChevronsRight className="h-4 w-4" /> : <ChevronsLeft className="h-4 w-4" />}
          </button>
        )}
      </div>

      <nav aria-label="User application menu" className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
        {SIDEBAR_GROUPS.map((grp) => (
          <div key={grp.group}>
            {(!collapsed || isMobileDrawer) && (
              <div className="px-2.5 pb-1.5 font-mono text-[10px] uppercase tracking-[0.14em] text-muted">
                {grp.group}
              </div>
            )}
            <ul className="space-y-1">
              {grp.items.map((item) => {
                const Icon = item.icon;
                const active = isItemActive(pathname, item);
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      onClick={() => isMobileDrawer && setMobileOpen(false)}
                      aria-current={active ? "page" : undefined}
                      title={collapsed && !isMobileDrawer ? item.label : undefined}
                      className={`flex items-center gap-3 rounded-xl px-2.5 py-2 text-sm transition-colors ${
                        active
                          ? "bg-brand/12 border border-brand/35 text-ink font-medium"
                          : "border border-transparent text-ink-2 hover:text-ink hover:bg-elevated"
                      }`}
                    >
                      <Icon
                        className={`h-4 w-4 shrink-0 ${
                          active ? "text-brand" : "text-muted"
                        }`}
                      />
                      {(!collapsed || isMobileDrawer) && (
                        <span className="truncate">{item.label}</span>
                      )}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      <div className="p-3 border-t border-line space-y-2 shrink-0">
        <Link
          href="/"
          onClick={() => isMobileDrawer && setMobileOpen(false)}
          className="flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-xs text-ink-2 hover:text-ink hover:bg-elevated transition-colors"
        >
          <ArrowLeft className="h-3.5 w-3.5 shrink-0" />
          {(!collapsed || isMobileDrawer) && <span>Landing page</span>}
        </Link>
        <div className="px-2.5 py-1.5 flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.12em] text-muted">
          <span className="h-1.5 w-1.5 rounded-full bg-brand shrink-0" />
          {(!collapsed || isMobileDrawer) && (
            <span className="truncate">
              Stellar Testnet{ledgerSeq ? ` · #${ledgerSeq}` : ""}
            </span>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-canvas text-ink">
      {/* Fixed/Sticky Left Sidebar on Desktop */}
      <aside
        className={`hidden lg:flex flex-col sticky top-0 h-screen border-r border-line bg-sidebar transition-all duration-200 shrink-0 ${
          collapsed ? "w-[68px]" : "w-[236px]"
        }`}
      >
        {renderSidebarNav(false)}
      </aside>

      {/* Mobile Sidebar Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/50 backdrop-blur-xs"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="relative z-10 w-64 max-w-[82vw] h-full border-r border-line bg-sidebar">
            {renderSidebarNav(true)}
          </aside>
        </div>
      )}

      {/* Right Main Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Beta Strip */}
        <div className="border-b border-line bg-elevated px-4 py-1 text-center font-mono text-[11px] text-ink-2 flex items-center justify-center gap-2">
          <span className="h-1.5 w-1.5 rounded-full bg-brand" />
          <span>Beta · Stellar Testnet</span>
        </div>

        {/* Minimal App Topbar */}
        <header className="sticky top-0 z-30 h-14 border-b border-line bg-canvas/85 backdrop-blur-md px-4 sm:px-6 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open menu"
              className="lg:hidden p-1.5 rounded-lg border border-line text-ink hover:bg-elevated"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="flex items-center gap-2 text-xs sm:text-sm truncate">
              <span className="font-mono uppercase tracking-[0.12em] text-[11px] text-muted">
                {breadcrumb.group}
              </span>
              <span className="text-muted">/</span>
              <span className="font-medium text-ink truncate">{breadcrumb.page}</span>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
            {ThemeButton}

            <button
              type="button"
              onClick={() => startTour(0)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-card hover:border-brand/50 hover:bg-elevated px-2.5 py-1.5 text-xs font-medium text-ink transition-colors"
              title="Start interactive step-by-step walkthrough"
            >
              <Compass className="h-3.5 w-3.5 text-brand" />
              <span>Guide</span>
            </button>

            <div className="hidden sm:flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-card border border-line text-[11px] font-mono text-ink-2">
              <span className="h-1.5 w-1.5 rounded-full bg-brand" />
              <span>Testnet</span>
            </div>

            {renderWalletControls(true)}
          </div>
        </header>

        {banners}

        <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 py-8">
          <ErrorBoundary>{children}</ErrorBoundary>
        </main>

        <footer className="border-t border-line bg-canvas py-5 text-xs text-muted">
          <div className="max-w-5xl mx-auto px-4 sm:px-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
            <div>
              Beta · Stellar Testnet{ledgerSeq ? <span className="font-mono">, ledger #{ledgerSeq}</span> : ""} ·
              {" "}Not affiliated with Stellar Development Foundation.
            </div>
            <div className="flex items-center gap-4">
              <Link href="/protocol" className="hover:text-brand transition-colors">
                Contracts
              </Link>
              <Link href="/security-lab" className="hover:text-brand transition-colors">
                Security Lab
              </Link>
              <Link href="/proof" className="hover:text-brand transition-colors">
                Proof Workbench
              </Link>
            </div>
          </div>
        </footer>
      </div>

      <GuidedTour />
    </div>
  );
}
