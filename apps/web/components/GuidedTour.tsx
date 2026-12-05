"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useAppContext } from "./WalletContext";
import { usePassportV3 } from "@/lib/passport-v3";
import { assetIssuer, fetchBalances, hasV3 } from "@/lib/v3";
import { TOUR_STEPS } from "./zui/tour";
import { Icon } from "./zui/ui";

export { TOUR_STEPS as ZEKCAP_TOUR_STEPS } from "./zui/tour";

interface RectBox {
  top: number;
  left: number;
  width: number;
  height: number;
}

const TOUR_SEEN_KEY = "zekcap_guide_seen_v1";
const CARD_H = 250;

/**
 * Onboarding guide in the final UI style. It spotlights one control per step, moves between
 * Getting started, Overview and Borrow, advances on its own when a step is done, and closes when
 * the first loan is opened (see the borrow page).
 */
export function GuidedTour() {
  const pathname = usePathname();
  const router = useRouter();
  const { manifest, tourOpen, tourStep, setTourStep, startTour, closeTour, wallet } = useAppContext();
  const passport = usePassportV3();
  const [faucetFunded, setFaucetFunded] = useState(false);
  const [rect, setRect] = useState<RectBox | null>(null);
  const [vp, setVp] = useState({ w: 1280, h: 800 });
  const autoCheckedRef = useRef(false);
  const layerRef = useRef<HTMLDivElement>(null);

  const active = tourOpen && pathname !== "/";
  const idx = Math.max(0, Math.min(TOUR_STEPS.length - 1, tourStep));
  const step = TOUR_STEPS[idx];

  useEffect(() => {
    if (!active || step.id !== "faucet" || !wallet || !hasV3(manifest)) return;
    let cancelled = false;
    fetchBalances(wallet.address, assetIssuer(manifest))
      .then((b) => {
        if (!cancelled) setFaucetFunded(Boolean(b.exists && b.xlm > 0n));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [active, step.id, wallet, manifest]);

  const stepDone =
    step.id === "wallet"
      ? Boolean(wallet)
      : step.id === "faucet"
        ? Boolean(wallet) && faucetFunded
        : step.id === "passport"
          ? Boolean(passport)
          : false;

  // Auto-open once from step 01 when entering any onboarding/app tour route, without jumping past setup steps.
  useEffect(() => {
    if (autoCheckedRef.current || typeof window === "undefined") return;
    const matchIdx = TOUR_STEPS.findIndex((s) => s.route === pathname);
    if (matchIdx < 0) return;
    autoCheckedRef.current = true;
    try {
      if (!window.localStorage.getItem(TOUR_SEEN_KEY)) startTour(0);
    } catch {
      /* storage blocked */
    }
  }, [pathname, startTour]);

  useEffect(() => {
    if (!active) return;
    if (pathname !== step.route) {
      setRect(null);
      router.push(step.route);
    }
  }, [active, pathname, step.route, router]);

  const measure = useCallback(
    (scrollTarget: boolean) => {
      const nextW = window.innerWidth;
      const nextH = window.innerHeight;
      setVp((prev) => (prev.w === nextW && prev.h === nextH ? prev : { w: nextW, h: nextH }));
      const el = document.querySelector(step.selector) as HTMLElement | null;
      if (!el) {
        setRect((prev) => (prev === null ? prev : null));
        return false;
      }
      if (scrollTarget) {
        const r0 = el.getBoundingClientRect();
        if (r0.top < 90 || r0.bottom > window.innerHeight - 40) el.scrollIntoView({ behavior: "smooth", block: "center" });
      }
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) {
        setRect((prev) => (prev === null ? prev : null));
        return false;
      }
      setRect((prev) =>
        prev &&
        Math.abs(prev.top - r.top) < 0.5 &&
        Math.abs(prev.left - r.left) < 0.5 &&
        Math.abs(prev.width - r.width) < 0.5 &&
        Math.abs(prev.height - r.height) < 0.5
          ? prev
          : { top: r.top, left: r.left, width: r.width, height: r.height }
      );
      return true;
    },
    [step.selector]
  );

  useEffect(() => {
    if (!active || pathname !== step.route) return;
    let cancelled = false;
    let scrolled = false;
    let attempts = 0;
    let retryTimer = 0;
    let moveRaf = 0;
    const tryFind = () => {
      if (cancelled) return;
      const found = measure(!scrolled);
      if (found) scrolled = true;
      attempts += 1;
      if (!found && attempts < 25) retryTimer = window.setTimeout(tryFind, 80);
    };
    tryFind();
    const scheduleMeasure = () => {
      if (cancelled || moveRaf) return;
      moveRaf = window.requestAnimationFrame(() => {
        moveRaf = 0;
        if (!cancelled) measure(false);
      });
    };
    const onMutation: MutationCallback = (muts) => {
      const layer = layerRef.current;
      if (layer && muts.every((m) => layer.contains(m.target))) return;
      scheduleMeasure();
    };
    window.addEventListener("resize", scheduleMeasure);
    window.addEventListener("scroll", scheduleMeasure, true);
    const mo = new MutationObserver(onMutation);
    mo.observe(document.body, { childList: true, subtree: true });
    return () => {
      cancelled = true;
      if (retryTimer) window.clearTimeout(retryTimer);
      if (moveRaf) window.cancelAnimationFrame(moveRaf);
      window.removeEventListener("resize", scheduleMeasure);
      window.removeEventListener("scroll", scheduleMeasure, true);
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

  const pad = 12;
  const cardW = Math.min(360, vp.w - 2 * pad);
  let top = vp.h - CARD_H - 24;
  let left = (vp.w - cardW) / 2;
  if (rect) {
    if (vp.w - (rect.left + rect.width) >= cardW + 28) {
      left = rect.left + rect.width + 16;
      top = rect.top;
    } else if (rect.left >= cardW + 28) {
      left = rect.left - cardW - 16;
      top = rect.top;
    } else if (vp.h - (rect.top + rect.height) >= CARD_H + 24) {
      top = rect.top + rect.height + 14;
      left = rect.left + rect.width / 2 - cardW / 2;
    } else if (rect.top >= CARD_H + 24) {
      top = rect.top - CARD_H - 14;
      left = rect.left + rect.width / 2 - cardW / 2;
    }
    left = Math.max(pad, Math.min(vp.w - cardW - pad, left));
    top = Math.max(pad, Math.min(vp.h - CARD_H - pad, top));
  }

  const isFirst = idx === 0;
  const isLast = idx === TOUR_STEPS.length - 1;

  return (
    <div ref={layerRef} aria-live="polite" className="z-tour-layer">
      {rect && (
        <div
          aria-hidden="true"
          className="z-tour-spot"
          style={{
            top: Math.max(4, rect.top - 8),
            left: Math.max(4, rect.left - 8),
            width: Math.min(vp.w - 8, rect.width + 16),
            height: rect.height + 16,
          }}
        />
      )}
      <div
        role="dialog"
        aria-label={`Guide step ${idx + 1} of ${TOUR_STEPS.length}: ${step.title}`}
        className="z-tour-card"
        style={{ width: cardW, top, left }}
      >
        <div className="row between">
          <span className="z-tour-kicker">
            {String(idx + 1).padStart(2, "0")} / {String(TOUR_STEPS.length).padStart(2, "0")} · {step.section}
          </span>
          <button type="button" className="ghost small" onClick={() => closeTour(true)} aria-label="Close guide">
            ×
          </button>
        </div>
        <h3>
          {step.title}
          <em>.</em>
        </h3>
        <p>{step.description}</p>
        {stepDone && step.doneLabel && (
          <span className="tag green">
            <i className="dot" />
            {step.doneLabel}
          </span>
        )}
        <div className="v13-segments" aria-label="Guide progress">
          {TOUR_STEPS.map((s, i) => (
            <i
              key={s.id}
              className={i <= idx ? "done" : ""}
              role="button"
              tabIndex={0}
              aria-label={`Go to step ${i + 1}: ${s.title}`}
              onClick={() => setTourStep(i)}
              onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && setTourStep(i)}
            />
          ))}
        </div>
        <div className="row between">
          <button type="button" className="ghost small" onClick={() => closeTour(true)}>
            Skip guide
          </button>
          <div className="row">
            <button type="button" className="small" disabled={isFirst} onClick={() => setTourStep(Math.max(0, idx - 1))}>
              Back
            </button>
            {isLast ? (
              <button type="button" className="primary small" onClick={() => closeTour(true)}>
                Got it <Icon name="check" />
              </button>
            ) : (
              <button type="button" className="primary small" onClick={() => setTourStep(idx + 1)}>
                Next <Icon name="arrow" />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
