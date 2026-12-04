"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import {
  ChevronLeft,
  ChevronRight,
  Coins,
  FileCheck2,
  Landmark,
  LayoutDashboard,
  Sparkles,
  Wallet,
  X,
} from "lucide-react";
import { useAppContext } from "./WalletContext";

export interface TourStep {
  id: string;
  section: string;
  title: string;
  badge: string;
  description: string;
  route: string;
  selector: string;
  icon: React.ComponentType<{ className?: string }>;
}

export const ZEKCAP_TOUR_STEPS: TourStep[] = [
  {
    id: "wallet",
    section: "Wallet",
    title: "Connect Your Varial Wallet",
    badge: "Non-Custodial",
    description:
      "Click Connect Varial in the top bar with Varial set to Stellar Testnet to lock XLM collateral, borrow assets, and sign locally.",
    route: "/dashboard",
    selector: '[data-tour="wallet-btn"]',
    icon: Wallet,
  },
  {
    id: "overview",
    section: "Overview",
    title: "Credit Tier, Limit & Open Loans",
    badge: "Live Chain Data",
    description:
      "Track your unlocked collateral tier, shared USD allowance across all 4 markets, locked XLM, and active loans in one view.",
    route: "/dashboard",
    selector: '[data-tour="dashboard-stats"]',
    icon: LayoutDashboard,
  },
  {
    id: "passport",
    section: "Profile & Passport",
    title: "Load or Test a ZK Passport",
    badge: "In-Browser Only",
    description:
      "Import your JSON passport or load a synthetic demo passport. Your secret, income, and history checks never leave this browser.",
    route: "/profile",
    selector: '[data-tour="passport-import"]',
    icon: FileCheck2,
  },
  {
    id: "vaults",
    section: "Vaults",
    title: "Senior Lend & Junior Cover Pools",
    badge: "2-Tranche Pools",
    description:
      "Inspect tUSDC, tEURC, tUSDT0, and tETH pools. Funding a pool requires only a Varial wallet — no ZK passport is needed to earn interest.",
    route: "/vaults",
    selector: '[data-tour="vaults-grid"]',
    icon: Landmark,
  },
  {
    id: "borrow-asset",
    section: "Borrow · Step 1",
    title: "Pick Asset & Reputation Tier",
    badge: "4 Markets",
    description:
      "Choose the test asset you want to draw and select an unlocked collateral tier (Quartz 150% down to Diamond 70% as you repay on time).",
    route: "/dashboard/borrow",
    selector: '[data-tour="borrow-asset"]',
    icon: Coins,
  },
  {
    id: "borrow-prove",
    section: "Borrow · Step 2",
    title: "Check Quote & Take a Loan",
    badge: "Final Step",
    description:
      "Review live XLM pricing and liquidation floor before signing, generate your ZK proof locally, and click Borrow to draw your loan.",
    route: "/dashboard/borrow",
    selector: '[data-tour="borrow-action"]',
    icon: Sparkles,
  },
];

interface RectBox {
  top: number;
  left: number;
  width: number;
  height: number;
}

const TOUR_SEEN_KEY = "zekcap_guide_seen_v1";

export function GuidedTour() {
  const pathname = usePathname();
  const router = useRouter();
  const { tourOpen, tourStep, setTourStep, startTour, closeTour } = useAppContext();
  const [rect, setRect] = useState<RectBox | null>(null);
  const [vp, setVp] = useState({ w: 1280, h: 800 });
  const autoCheckedRef = useRef(false);

  const active = tourOpen && pathname !== "/";
  const idx = Math.max(0, Math.min(ZEKCAP_TOUR_STEPS.length - 1, tourStep));
  const step = ZEKCAP_TOUR_STEPS[idx];
  const Icon = step.icon;

  // Auto-open once on first entry into any app view, anchored to the current screen when applicable
  useEffect(() => {
    if (autoCheckedRef.current || pathname === "/" || typeof window === "undefined") return;
    autoCheckedRef.current = true;
    try {
      if (!window.localStorage.getItem(TOUR_SEEN_KEY)) {
        const matchIdx = ZEKCAP_TOUR_STEPS.findIndex((s) => s.route === pathname);
        startTour(matchIdx >= 0 ? matchIdx : 0);
      }
    } catch {
      // Ignore restricted storage
    }
  }, [pathname, startTour]);

  // Navigate automatically when current step lives on another route
  useEffect(() => {
    if (!active) return;
    if (pathname !== step.route) {
      setRect(null);
      router.push(step.route);
    }
  }, [active, pathname, step.route, router]);

  const measure = useCallback(
    (scrollTarget: boolean) => {
      if (typeof window === "undefined") return false;
      setVp({ w: window.innerWidth, h: window.innerHeight });
      const el = document.querySelector(step.selector) as HTMLElement | null;
      if (!el) {
        setRect(null);
        return false;
      }
      if (scrollTarget) {
        const r0 = el.getBoundingClientRect();
        if (r0.top < 76 || r0.bottom > window.innerHeight - 160) {
          el.scrollIntoView({ behavior: "smooth", block: "center" });
        }
      }
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) {
        setRect(null);
        return false;
      }
      setRect({ top: r.top, left: r.left, width: r.width, height: r.height });
      return true;
    },
    [step.selector]
  );

  useEffect(() => {
    if (!active || pathname !== step.route) return;
    let cancelled = false;
    let scrolled = false;
    let attempts = 0;

    const tryFind = () => {
      if (cancelled) return;
      const found = measure(!scrolled);
      if (found) scrolled = true;
      attempts += 1;
      if (!found && attempts < 25) {
        window.setTimeout(tryFind, 80);
      }
    };

    tryFind();
    const onScrollOrResize = () => measure(false);
    window.addEventListener("resize", onScrollOrResize);
    window.addEventListener("scroll", onScrollOrResize, true);
    const mo = new MutationObserver(() => measure(false));
    mo.observe(document.body, { childList: true, subtree: true });

    return () => {
      cancelled = true;
      window.removeEventListener("resize", onScrollOrResize);
      window.removeEventListener("scroll", onScrollOrResize, true);
      mo.disconnect();
    };
  }, [active, pathname, step.route, step.id, measure]);

  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeTour(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, closeTour]);

  if (!active) return null;

  const cardW = Math.min(360, vp.w - 24);
  const estCardH = 228;
  const pad = 12;

  let cardTop = Math.max(76, vp.h - estCardH - 24);
  let cardLeft = Math.max(pad, Math.min(vp.w - cardW - pad, (vp.w - cardW) / 2));

  if (rect) {
    // Prefer placing the explanation card directly ABOVE the highlighted control/block,
    // falling back BELOW when near the top header (like the top-bar wallet button), or right/left when tall.
    if (rect.top >= estCardH + 22) {
      cardTop = rect.top - estCardH - 14;
      cardLeft = rect.left + rect.width / 2 - cardW / 2;
    } else if (vp.h - (rect.top + rect.height) >= estCardH + 22) {
      cardTop = rect.top + rect.height + 14;
      cardLeft = rect.left + rect.width / 2 - cardW / 2;
    } else if (vp.w - (rect.left + rect.width) >= cardW + 24) {
      cardLeft = rect.left + rect.width + 16;
      cardTop = Math.max(72, rect.top);
    } else {
      cardTop = Math.max(72, vp.h - estCardH - 20);
      cardLeft = Math.max(pad, vp.w - cardW - 20);
    }
    cardLeft = Math.max(pad, Math.min(vp.w - cardW - pad, cardLeft));
    cardTop = Math.max(pad, Math.min(vp.h - estCardH - pad, cardTop));
  }

  const isFirst = idx === 0;
  const isLast = idx === ZEKCAP_TOUR_STEPS.length - 1;

  return (
    <div aria-live="polite" className="pointer-events-none fixed inset-0 z-50">
      {/* Glowing frame around active UI control / section */}
      {rect && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed rounded-2xl border-2 border-brand transition-all duration-200"
          style={{
            top: Math.max(4, rect.top - 6),
            left: Math.max(4, rect.left - 6),
            width: Math.min(vp.w - 8, rect.width + 12),
            height: rect.height + 12,
            boxShadow:
              "0 0 0 1px color-mix(in srgb, var(--accent) 45%, transparent), 0 0 28px color-mix(in srgb, var(--accent) 26%, transparent)",
          }}
        />
      )}

      {/* Step-by-step popover card */}
      <div
        role="dialog"
        aria-label={`Guide step ${idx + 1} of ${ZEKCAP_TOUR_STEPS.length}: ${step.title}`}
        className="pointer-events-auto fixed rounded-2xl border border-line-strong bg-card/95 backdrop-blur-xl p-4 shadow-2xl shadow-black/25 transition-all duration-200"
        style={{
          width: cardW,
          top: cardTop,
          left: cardLeft,
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-brand/35 bg-brand/12 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-brand">
              <span className="h-1.5 w-1.5 rounded-full bg-brand" />
              {String(idx + 1).padStart(2, "0")} / {String(ZEKCAP_TOUR_STEPS.length).padStart(2, "0")}
            </span>
            <span className="truncate text-xs font-medium text-ink">{step.section}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0 text-xs text-muted">
            <button
              type="button"
              onClick={() => closeTour(true)}
              className="hover:text-ink transition-colors px-1.5 py-0.5 rounded"
            >
              Skip
            </button>
            <button
              type="button"
              onClick={() => closeTour(true)}
              aria-label="Close guide"
              className="p-1 rounded-md hover:bg-elevated text-muted hover:text-ink transition-colors"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        <div className="mt-3.5 flex items-start gap-3">
          <div className="h-9 w-9 shrink-0 rounded-full border border-brand/30 bg-brand/12 flex items-center justify-center text-brand">
            <Icon className="h-4 w-4" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display text-sm font-semibold text-ink leading-snug">
                {step.title}
              </h3>
              <span className="shrink-0 rounded-md border border-line bg-elevated px-2 py-0.5 font-mono text-[10px] text-muted">
                {step.badge}
              </span>
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-ink-2">{step.description}</p>
          </div>
        </div>

        <div className="mt-4 pt-3 border-t border-line flex items-center justify-between gap-3">
          <div className="flex items-center gap-1.5" aria-label="Tour progress">
            {ZEKCAP_TOUR_STEPS.map((s, i) => (
              <button
                key={s.id}
                type="button"
                aria-label={`Go to step ${i + 1}: ${s.section}`}
                onClick={() => setTourStep(i)}
                className={`h-1.5 rounded-full transition-all ${
                  i === idx
                    ? "w-4 bg-brand"
                    : i < idx
                      ? "w-1.5 bg-brand/55 hover:bg-brand/80"
                      : "w-1.5 bg-line-strong hover:bg-muted"
                }`}
              />
            ))}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={isFirst}
              onClick={() => setTourStep(Math.max(0, idx - 1))}
              className="inline-flex items-center gap-1 rounded-lg border border-line bg-elevated hover:border-line-strong disabled:opacity-35 disabled:pointer-events-none px-2.5 py-1.5 text-xs font-medium text-ink transition-colors"
            >
              <ChevronLeft className="h-3.5 w-3.5" /> Back
            </button>
            {isLast ? (
              <button
                type="button"
                onClick={() => closeTour(true)}
                className="inline-flex items-center gap-1 rounded-lg bg-brand hover:bg-brand-hover px-3 py-1.5 text-xs font-semibold text-brand-ink transition-colors"
              >
                Finish ✓
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setTourStep(idx + 1)}
                className="inline-flex items-center gap-1 rounded-lg bg-brand hover:bg-brand-hover px-3 py-1.5 text-xs font-semibold text-brand-ink transition-colors"
              >
                Next <ChevronRight className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
