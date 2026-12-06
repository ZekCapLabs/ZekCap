"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useAppContext } from "../WalletContext";
import { ErrorBoundary } from "../ErrorBoundary";
import { formatZusd, shortenHash } from "../../lib/amounts";
import { Icon, Logo, Notice, Tag, staticHtml } from "./ui";
import { MOON, SIDEBAR_TOGGLE, SUN, type IconName } from "./art";
import { ZDialog, ZToast } from "./Dialog";
import { TxFlowProvider } from "../v3/TxModals";
import { useZuiMotion } from "./useZuiMotion";
import { motionAllowed } from "./landing-motion";

interface Route {
  href: string;
  label: string;
  icon: IconName;
  /** Path prefixes that mark this entry active. */
  match: string[];
  /** Exact paths only (for /dashboard, whose children are other entries). */
  exact?: boolean;
  /** Shortcut after pressing G. */
  key?: string;
}

export const ROUTES: [string, Route[]][] = [
  [
    "Workspace",
    [
      { href: "/dashboard", label: "Overview", icon: "home", match: ["/dashboard"], exact: true, key: "d" },
      { href: "/onboarding", label: "Getting started", icon: "spark", match: ["/onboarding"] },
    ],
  ],
  [
    "Borrow & earn",
    [
      { href: "/dashboard/borrow", label: "Borrow", icon: "borrow", match: ["/dashboard/borrow", "/borrow"], key: "b" },
      { href: "/vaults", label: "Vaults", icon: "vault", match: ["/vaults", "/markets"], key: "v" },
      { href: "/dashboard/loans", label: "My loans", icon: "loans", match: ["/dashboard/loans", "/portfolio"], key: "l" },
      { href: "/dashboard/history", label: "Activity", icon: "history", match: ["/dashboard/history"] },
    ],
  ],
  ["Identity", [{ href: "/profile", label: "Credit passport", icon: "passport", match: ["/profile", "/passport"], key: "p" }]],
  [
    "Protocol",
    [
      { href: "/protocol", label: "Contracts", icon: "code", match: ["/protocol", "/explorer"] },
      { href: "/security-lab", label: "Security lab", icon: "shield", match: ["/security-lab", "/demo"] },
      { href: "/proof", label: "Proof workbench", icon: "proof", match: ["/proof"] },
    ],
  ],
];

const ALL = ROUTES.flatMap(([group, items]) => items.map((r) => ({ ...r, group })));
const DOCK: [string, string, IconName][] = [
  ["/dashboard", "Overview", "home"],
  ["/dashboard/borrow", "Borrow", "borrow"],
  ["/dashboard/loans", "Loans", "loans"],
  ["/vaults", "Vaults", "vault"],
  ["/profile", "Passport", "passport"],
];

const isActive = (path: string, r: Route) =>
  r.exact ? path === r.href : r.match.some((p) => path === p || path.startsWith(p + "/"));

const SIDEBAR_KEY = "zekcap-sidebar-collapsed";

export function ThemeButton() {
  const { theme, toggleTheme } = useAppContext();
  const dark = theme === "dark";
  const label = `Switch to ${dark ? "light" : "dark"} theme`;
  const onToggle = (e: React.MouseEvent<HTMLButtonElement>) => {
    const apply = () => flushSync(() => toggleTheme());
    const doc = document as Document & {
      startViewTransition?: (cb: () => void) => { ready: Promise<void> };
    };
    if (!doc.startViewTransition || !motionAllowed()) {
      const html = document.documentElement;
      html.classList.add("theme-fade");
      apply();
      window.setTimeout(() => html.classList.remove("theme-fade"), 450);
      return;
    }
    const r = e.currentTarget.getBoundingClientRect();
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    const R = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
    const vt = doc.startViewTransition(apply);
    vt.ready
      .then(() =>
        document.documentElement.animate(
          { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${R}px at ${x}px ${y}px)`] },
          { duration: 700, easing: "cubic-bezier(.2,.7,.2,1)", pseudoElement: "::view-transition-new(root)" }
        )
      )
      .catch(() => {});
  };
  return (
    <button type="button" className="v11-theme" onClick={onToggle} aria-label={label} title={label} aria-pressed={dark}>
      <svg key={dark ? "sun" : "moon"} viewBox="0 0 24 24" aria-hidden="true" dangerouslySetInnerHTML={staticHtml(dark ? SUN : MOON)} />
    </button>
  );
}

function SearchDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const results = ALL.filter((r) => `${r.group} ${r.label}`.toLowerCase().includes(q.toLowerCase()));
  useEffect(() => {
    if (open) {
      setQ("");
      setSel(0);
      setTimeout(() => inputRef.current?.focus(), 0);
    }
  }, [open]);
  const go = (href: string) => {
    onClose();
    router.push(href);
  };
  return (
    <ZDialog open={open} title="Search workspace" onClose={onClose}>
      <div className="field">
        <label htmlFor="routeSearch">Find a page</label>
        <input
          id="routeSearch"
          ref={inputRef}
          placeholder="Search pages…"
          autoComplete="off"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setSel(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setSel((s) => Math.min(results.length - 1, s + 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setSel((s) => Math.max(0, s - 1));
            } else if (e.key === "Enter" && results[sel]) {
              e.preventDefault();
              go(results[sel].href);
            }
          }}
        />
      </div>
      <div id="searchResults" className="stack" style={{ marginTop: 12 }}>
        {results.length ? (
          results.map((r, i) => (
            <button key={r.href} type="button" className={`block ${i === sel ? "selected" : ""}`} aria-current={i === sel ? "true" : undefined} onClick={() => go(r.href)}>
              <Icon name={r.icon} /> {r.label}
            </button>
          ))
        ) : (
          <p>No pages found.</p>
        )}
      </div>
      <div className="key-hint">
        <kbd>↑</kbd>
        <kbd>↓</kbd> move <kbd>↵</kbd> open <kbd>esc</kbd> close · Anywhere: <kbd>G</kbd> then <kbd>D</kbd> overview, <kbd>B</kbd> borrow,{" "}
        <kbd>L</kbd> loans, <kbd>V</kbd> vaults, <kbd>P</kbd> passport
      </div>
    </ZDialog>
  );
}

function WalletDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { wallet, zusdBalance, refreshWalletState, disconnectWallet, connectWallet } = useAppContext();
  if (!wallet) return null;
  return (
    <ZDialog open={open} title="Wallet" onClose={onClose}>
      <div className="stack">
        <button type="button" className="wallet-choice" onClick={() => navigator.clipboard?.writeText(wallet.address)} title="Copy address">
          <span className="wallet-icon">
            <Icon name="wallet" />
          </span>
          <span>
            <strong>{wallet.walletName} · Stellar Testnet</strong>
            <small style={{ wordBreak: "break-all" }}>{wallet.address}</small>
          </span>
          <Icon name="check" />
        </button>
        {zusdBalance !== null && <Notice>Legacy V1 zUSD balance: {formatZusd(zusdBalance)}</Notice>}
        <small>Network: {wallet.networkPassphrase}. ZekCap never asks for a seed phrase.</small>
        <button type="button" className="block" onClick={() => void refreshWalletState()}>
          <Icon name="refresh" /> Refresh balance and ledger clock
        </button>
        <button
          type="button"
          className="block"
          onClick={() => {
            onClose();
            void connectWallet();
          }}
        >
          <Icon name="wallet" /> Switch wallet
        </button>
        <button
          type="button"
          className="block"
          onClick={() => {
            disconnectWallet();
            onClose();
          }}
        >
          <Icon name="logout" /> Disconnect wallet
        </button>
        <small>Disconnecting also clears the passport from this browser session.</small>
      </div>
    </ZDialog>
  );
}

export function Shell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const {
    manifest,
    manifestError,
    wallet,
    walletBusy,
    walletError,
    ledgerSeq,
    secondsToUtcMidnight,
    nearEpochBoundary,
    connectWallet,
    startTour,
  } = useAppContext();
  const [collapsed, setCollapsed] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [walletOpen, setWalletOpen] = useState(false);
  useZuiMotion(pathname);

  useEffect(() => {
    try {
      setCollapsed(window.localStorage.getItem(SIDEBAR_KEY) === "true");
    } catch {
      /* storage blocked */
    }
  }, []);

  const toggleSidebar = useCallback(() => {
    setCollapsed((c) => {
      try {
        window.localStorage.setItem(SIDEBAR_KEY, String(!c));
      } catch {
        /* storage blocked */
      }
      return !c;
    });
  }, []);

  // ⌘K / Ctrl+K opens search; G then a letter jumps to a page.
  useEffect(() => {
    let gAt = 0;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen(true);
        return;
      }
      const t = e.target as HTMLElement | null;
      if (e.metaKey || e.ctrlKey || e.altKey || t?.closest("input, textarea, select, [contenteditable=true], dialog")) return;
      const k = e.key.toLowerCase();
      if (k === "g") {
        gAt = Date.now();
        return;
      }
      if (Date.now() - gAt < 1200) {
        const r = ALL.find((x) => x.key === k);
        if (r) router.push(r.href);
        gAt = 0;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [router]);

  const current = useMemo(() => ALL.find((r) => isActive(pathname, r)), [pathname]);
  const crumb = current
    ? { group: current.group, name: current.label }
    : { group: "Borrow & earn", name: pathname.startsWith("/dashboard/loans/") ? "Loan details" : "Vault details" };
  const pageKey = current?.href ?? pathname;
  const toggleLabel = collapsed ? "Expand sidebar" : "Collapse sidebar";

  return (
    <>
      <div className="shell v10-shell v12-shell v13-shell" data-page={pageKey.replace(/^\//, "") || "dashboard"} data-sidebar-collapsed={String(collapsed)}>
        <aside className="sidebar" id="workspace-sidebar">
          <div className="v12-brand-block">
            <div className="z-sidebar-brandline">
              <Logo />
              <button
                type="button"
                className="z-sidebar-toggle"
                onClick={toggleSidebar}
                aria-label={toggleLabel}
                title={toggleLabel}
                aria-controls="workspace-sidebar"
                aria-expanded={!collapsed}
              >
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={1.6}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                  dangerouslySetInnerHTML={staticHtml(SIDEBAR_TOGGLE)}
                />
              </button>
            </div>
            <div className="v12-brand-meta">
              <small>Private credit on Stellar</small>
            </div>
          </div>
          {ROUTES.map(([group, items]) => (
            <div className="navgroup" key={group}>
              <div className="navtitle">{group}</div>
              {items.map((r) => {
                const active = isActive(pathname, r);
                return (
                  <Link
                    key={r.href}
                    className={`nav ${active ? "active" : ""}`}
                    href={r.href}
                    aria-current={active ? "page" : undefined}
                    aria-label={r.label}
                    title={r.label}
                  >
                    <Icon name={r.icon} /> <span className="z-sidebar-label">{r.label}</span>
                  </Link>
                );
              })}
            </div>
          ))}
          <div className="sidebar-bottom">
            <div className="v12-side-note">
              <div className="row between">
                <small>Environment</small>
                <Tag tone="violet">Testnet</Tag>
              </div>
              <small>Stellar Testnet{ledgerSeq ? ` · ledger #${ledgerSeq}` : ""} · test assets only</small>
            </div>
          </div>
        </aside>
        <div className="workspace">
          <header className="topbar">
            <select className="mobile-nav" aria-label="Navigate" id="mobileNav" value={current?.href ?? ""} onChange={(e) => router.push(e.target.value)}>
              {!current && <option value="">{crumb.name}</option>}
              {ALL.map((r) => (
                <option key={r.href} value={r.href}>
                  {r.label}
                </option>
              ))}
            </select>
            <div className="crumb">
              {crumb.group} <span> / </span>
              <b>{crumb.name}</b>
            </div>
            <button type="button" className="search topbar-search" onClick={() => setSearchOpen(true)} aria-label="Search pages">
              <span>
                <Icon name="search" /> &nbsp; Search pages…
              </span>
              <span className="key">⌘ K</span>
            </button>
            <div className="row">
              <span className="net-pill" title="Stellar test network">
                <i aria-hidden="true" />
                Stellar Testnet
              </span>
              <ThemeButton />
              <button type="button" className="small z-guide-btn" onClick={() => startTour(0)} title="Start the step-by-step guide">
                <Icon name="spark" /> <span>Guide</span>
              </button>
              {wallet ? (
                <button type="button" className="small z-wallet-btn" data-tour="wallet-btn" onClick={() => setWalletOpen(true)} title="Wallet details">
                  ◉ {shortenHash(wallet.address, 4, 4)}
                </button>
              ) : (
                <button
                  type="button"
                  className="primary small"
                  data-tour="wallet-btn"
                  onClick={() => void connectWallet()}
                  disabled={walletBusy || !manifest}
                >
                  {walletBusy ? "Connecting…" : "Connect wallet"}
                </button>
              )}
            </div>
          </header>
          <main id="main" className="content">
            {(manifestError || walletError || nearEpochBoundary) && (
              <div className="stack z-banners">
                {manifestError && <Notice tone="danger">Deployment manifest error: {manifestError}</Notice>}
                {walletError && <Notice tone="warning">{walletError}</Notice>}
                {nearEpochBoundary && (
                  <Notice tone="warning">
                    UTC day rollover in {secondsToUtcMidnight}s. A proof made now expires at 00:00 UTC (StaleEpoch #7); wait for the
                    rollover before borrowing.
                  </Notice>
                )}
              </div>
            )}
            <TxFlowProvider>
              <ErrorBoundary>{children}</ErrorBoundary>
            </TxFlowProvider>
          </main>
          <footer className="appfooter row between wrap">
            <span>Stellar Testnet · Project-issued test assets · Not audited · Not affiliated with the Stellar Development Foundation</span>
            <a href="https://github.com/Zerovant-Labs/ZekCap" target="_blank" rel="noopener noreferrer">
              Source code <Icon name="external" />
            </a>
          </footer>
          <nav className="v10-mobile-dock" aria-label="Primary navigation">
            {DOCK.map(([href, label, icon]) => {
              const r = ALL.find((x) => x.href === href)!;
              return (
                <Link key={href} href={href} aria-current={isActive(pathname, r) ? "page" : undefined}>
                  <Icon name={icon} />
                  <span>{label}</span>
                </Link>
              );
            })}
          </nav>
        </div>
      </div>
      <SearchDialog open={searchOpen} onClose={() => setSearchOpen(false)} />
      <WalletDialog open={walletOpen} onClose={() => setWalletOpen(false)} />
      <ZToast />
    </>
  );
}

export function BetaBanner() {
  return (
    <div className="beta-banner" role="status">
      <span className="beta-dot" aria-hidden="true" />
      <strong>Testnet · Beta</strong>
      <span>ZekCap is in active development. Project-issued test assets only, unaudited, no real funds.</span>
    </div>
  );
}
