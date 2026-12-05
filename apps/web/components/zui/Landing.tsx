"use client";

import React, { useEffect, useRef } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAppContext } from "@/components/WalletContext";
import { V3_ASSETS, formatUnits } from "@/lib/v3";
import { LANDING_HTML } from "./landing-html";
import { installLandingMotion } from "./landing-motion";
import { useVaultStates } from "./data";
import { ThemeButton } from "./Shell";
import { Icon, Logo } from "./ui";
import { ICONS } from "./art";
import { scrollToY } from "../motion/SmoothScroll";

const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const SYMBOLS = ["tUSDC", "tEURC", "tUSDT0", "tETH"];
const ROUTE: Record<string, string> = {
  borrow: "/dashboard/borrow",
  dashboard: "/dashboard",
  passport: "/profile",
  vaults: "/vaults",
  protocol: "/protocol",
  security: "/security-lab",
  proof: "/proof",
};
const FAQ_GROUPS: [string, number[]][] = [
  ["Basics", [0, 1, 2]],
  ["Privacy", [3]],
  ["Borrowing", [4, 5, 6, 8, 9]],
  ["Risk", [7, 11]],
  ["Vaults & roadmap", [10, 12]],
];
const arrowSvg = `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS.arrow}</svg>`;

/** Landing page of the final UI design. Markup comes from the design; behavior and live data are wired here. */
export function Landing() {
  const router = useRouter();
  const { manifest } = useAppContext();
  const vaults = useVaultStates(manifest);
  const rootRef = useRef<HTMLDivElement>(null);
  const marketRef = useRef(0);
  const jumpRef = useRef<((i: number) => void) | null>(null);

  // Static design markup, injected once.
  const html = useRef({ __html: LANDING_HTML });

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    const updateMarket = () => {
      const show = root.querySelector(".market-showcase");
      if (!show) return;
      const pinned = root.querySelector(".mkx.is-pinned");
      if (!pinned) {
        show.querySelectorAll<HTMLElement>("[data-market-card]").forEach((c, i) => {
          let d = (i - marketRef.current + 4) % 4;
          if (d === 3) d = -1;
          c.style.setProperty("--order", String(d));
          c.dataset.active = String(d === 0);
          c.dataset.far = String(d === 2);
          c.setAttribute("aria-pressed", String(d === 0));
        });
      }
      const b = show.querySelector<HTMLElement>("[data-market-borrow]");
      if (b) {
        const sym = SYMBOLS[marketRef.current];
        b.dataset.action = `asset:${sym}`;
        b.innerHTML = `Explore ${sym} ${arrowSvg}`;
      }
    };

    const motion = installLandingMotion(root, {
      onActive: (i) => {
        marketRef.current = i;
        updateMarket();
      },
    });
    jumpRef.current = motion.deckJump;
    updateMarket();

    const setMarket = (i: number) => {
      const n = SYMBOLS.length;
      const next = ((i % n) + n) % n;
      if (jumpRef.current) {
        jumpRef.current(Math.max(0, Math.min(n - 1, i)));
        return;
      }
      marketRef.current = next;
      updateMarket();
    };

    const compare = (value: string | number) => {
      const v = Math.max(100, Math.min(10000, Number(value) || 100));
      root.querySelectorAll<HTMLElement>(".v10-collateral-est").forEach((el) => {
        el.textContent = `${money.format(v * Number(el.dataset.ratio))} collateral`;
      });
      const summary = root.querySelector("#compareSummary");
      if (summary) {
        summary.textContent = `${money.format(v * 0.8)} less collateral at Diamond vs. Quartz. Eligibility, cover availability and liquidation risk still apply.`;
      }
      return v;
    };

    let faqFilter = "All";
    const openFaq = (btn: HTMLElement, force?: boolean) => {
      const item = btn.closest(".fq-item");
      if (!item) return;
      const open = force ?? !item.classList.contains("open");
      root.querySelectorAll(".fq-item.open").forEach((x) => {
        x.classList.remove("open");
        x.querySelector("button")?.setAttribute("aria-expanded", "false");
      });
      item.classList.toggle("open", open);
      btn.setAttribute("aria-expanded", String(open));
    };

    const onClick = (e: MouseEvent) => {
      const t = e.target as Element;
      const action = t.closest<HTMLElement>("[data-action]");
      if (action) {
        e.preventDefault();
        const [cmd, v] = (action.dataset.action ?? "").split(":");
        if (cmd === "go" && ROUTE[v]) router.push(ROUTE[v]);
        else if (cmd === "asset") {
          const a = V3_ASSETS.find((x) => x.symbol === v);
          router.push(a ? `/dashboard/borrow?asset=${a.slug}` : "/dashboard/borrow");
        } else if (cmd === "marketSelect") setMarket(Number(v));
        else if (cmd === "marketPrev") setMarket(marketRef.current - 1);
        else if (cmd === "marketNext") setMarket(marketRef.current + 1);
        else if (cmd === "top") scrollToY(0);
        return;
      }
      const faq = t.closest<HTMLElement>("[data-faq]");
      if (faq) {
        openFaq(faq);
        return;
      }
      const filter = t.closest<HTMLElement>("[data-faq-filter]");
      if (filter) {
        faqFilter = filter.dataset.faqFilter ?? "All";
        root.querySelectorAll<HTMLElement>("[data-faq-filter]").forEach((b) => b.setAttribute("aria-pressed", String(b === filter)));
        const items = [...root.querySelectorAll<HTMLElement>(".fq-item")];
        items.forEach((x) => (x.hidden = faqFilter !== "All" && x.dataset.group !== faqFilter));
        const shown = items.filter((x) => !x.hidden);
        if (shown.length && !shown.some((x) => x.classList.contains("open"))) {
          const b = shown[0].querySelector<HTMLElement>("button");
          if (b) openFaq(b, true);
        }
        return;
      }
      const step = t.closest<HTMLElement>("[data-number-step]");
      if (step) {
        const input = step.closest(".z-number-control")?.querySelector<HTMLInputElement>("input[type=number]");
        if (!input) return;
        const s = Number(input.step) || 1;
        const v = compare(Number(input.value) + s * Number(step.dataset.numberStep));
        input.value = String(v);
        const range = root.querySelector<HTMLInputElement>("#compareRange");
        if (range) range.value = String(v);
        return;
      }
      // client-side navigation for same-site links of the static markup
      const a = t.closest<HTMLAnchorElement>("a[href]");
      if (a && !e.defaultPrevented && e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && !a.target) {
        const href = a.getAttribute("href") ?? "";
        if (href.startsWith("/") && !href.startsWith("//")) {
          e.preventDefault();
          router.push(href);
        }
      }
    };

    const onInput = (e: Event) => {
      const el = e.target as HTMLInputElement;
      if (el.id === "compareAmount" || el.id === "compareRange") {
        const v = compare(el.value);
        const other = root.querySelector<HTMLInputElement>(el.id === "compareAmount" ? "#compareRange" : "#compareAmount");
        if (other) other.value = String(v);
      }
    };

    // swipe the market deck on touch screens
    let touch: { x: number; y: number; id: number } | null = null;
    const onDown = (e: PointerEvent) => {
      if (e.pointerType === "touch" && (e.target as Element).closest(".market-deck")) touch = { x: e.clientX, y: e.clientY, id: e.pointerId };
    };
    const onUp = (e: PointerEvent) => {
      if (!touch || touch.id !== e.pointerId) return;
      const dx = e.clientX - touch.x;
      const dy = e.clientY - touch.y;
      touch = null;
      if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) setMarket(marketRef.current + (dx < 0 ? 1 : -1));
    };

    // pointer reflection on the passport and the active market card
    let frame = 0;
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== "mouse" || frame) return;
      const el = (e.target as Element).closest<HTMLElement>('[data-reflect],.market-card[data-active="true"]');
      if (!el) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const r = el.getBoundingClientRect();
        const x = (e.clientX - r.left) / r.width;
        const y = (e.clientY - r.top) / r.height;
        el.style.setProperty("--mx", `${(x * 100).toFixed(1)}%`);
        el.style.setProperty("--my", `${(y * 100).toFixed(1)}%`);
        el.style.setProperty("--rx", `${((0.5 - y) * 8).toFixed(2)}deg`);
        el.style.setProperty("--ry", `${((x - 0.5) * 10).toFixed(2)}deg`);
      });
    };

    // FAQ items carry their group for the filter
    root.querySelectorAll<HTMLElement>(".fq-item").forEach((item, i) => {
      item.dataset.group = FAQ_GROUPS.find((g) => g[1].includes(i))?.[0] ?? "Basics";
    });

    root.addEventListener("click", onClick);
    root.addEventListener("input", onInput);
    root.addEventListener("pointerdown", onDown);
    root.addEventListener("pointerup", onUp);
    root.addEventListener("pointermove", onMove);
    return () => {
      motion();
      if (frame) cancelAnimationFrame(frame);
      root.removeEventListener("click", onClick);
      root.removeEventListener("input", onInput);
      root.removeEventListener("pointerdown", onDown);
      root.removeEventListener("pointerup", onUp);
      root.removeEventListener("pointermove", onMove);
    };
  }, [router]);

  // live free senior liquidity of each vault, in the asset's own units
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    vaults.forEach((v) => {
      const el = root.querySelector<HTMLElement>(`[data-live-liq="${v.asset.symbol}"]`);
      if (!el) return;
      el.textContent = v.state ? `${formatUnits(v.state.senior_cash)} ${v.asset.symbol}` : v.error ? "Unavailable" : "…";
    });
  }, [vaults]);

  return (
    <>
      <div id="reading-progress" aria-hidden="true" />
      <div id="app">
      <header className="landingnav">
        <Logo />
        <nav aria-label="Landing navigation">
          <Link href="/dashboard/borrow">Borrow</Link>
          <Link href="/vaults">Earn</Link>
          <Link href="/profile">Passport</Link>
          <Link href="/protocol">Protocol</Link>
        </nav>
        <div className="v11-header-actions">
          <ThemeButton />
          <button type="button" className="primary" onClick={() => router.push("/dashboard")}>
            Launch app <Icon name="arrow" />
          </button>
        </div>
      </header>
      <div ref={rootRef} className="z-landing-root" dangerouslySetInnerHTML={html.current} />
      </div>
    </>
  );
}
