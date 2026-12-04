"use client";

import React, { useLayoutEffect, useRef, useState } from "react";
import { useScrollProgress } from "../../lib/motion";

const PRIVATE_DATA = ["Income", "Monthly debt", "Savings and assets", "Your passport secret"];
const PUBLIC_DATA = [
  "That you meet the lender's rules",
  "Loan amount and your credit limit",
  "Your wallet address",
  "A credit ID linking your loans",
];

const STEM = "M500 30 L500 190";
const LEFT = "M500 190 C500 290 210 250 210 380";
const RIGHT = "M500 190 C500 290 790 250 790 380";

const clamp = (v: number) => Math.min(1, Math.max(0, v));

/**
 * The passport's data pours down as light, is turned into a proof in the browser and splits:
 * the private numbers curl back into the browser, only the proof's outputs go on to the ledger.
 * Drawn by the scroll, so it runs ahead of the reader and pulls back if they scroll up.
 */
export function PrivacyBeam({ note }: { note: string }) {
  const { ref, p } = useScrollProgress<HTMLDivElement>(0.85, 0.55);
  const stemP = clamp(p / 0.4);
  const splitP = clamp((p - 0.4) / 0.6);
  const leftRef = useRef<SVGPathElement>(null);
  const rightRef = useRef<SVGPathElement>(null);
  const stemRef = useRef<SVGPathElement>(null);
  const [sparks, setSparks] = useState<{ x: number; y: number }[]>([]);

  useLayoutEffect(() => {
    const at = (el: SVGPathElement | null, t: number) => {
      if (!el) return null;
      const pt = el.getPointAtLength(el.getTotalLength() * t);
      return { x: pt.x, y: pt.y };
    };
    const pts =
      splitP > 0
        ? [at(leftRef.current, splitP), at(rightRef.current, splitP)]
        : [at(stemRef.current, stemP)];
    setSparks(pts.filter((x): x is { x: number; y: number } => x !== null));
  }, [stemP, splitP]);

  const dash = (t: number) => ({ strokeDasharray: 1, strokeDashoffset: 1 - t });

  return (
    <section aria-labelledby="privacy-title">
      <p className="font-mono text-xs uppercase tracking-[0.14em] text-brand">What others can see</p>
      <h2 id="privacy-title" className="mt-3 font-display text-3xl sm:text-4xl lg:text-[42px] font-bold tracking-[-0.03em] text-ink leading-[1.06]">
        One passport. Two destinations.
      </h2>
      <p className="mt-4 max-w-2xl text-[15px] leading-relaxed text-ink-2">
        Your browser turns the passport into a proof. The numbers inside it stay with you; only the
        proof&apos;s outputs reach the ledger.
      </p>

      <div ref={ref} className="relative mt-8">
        <svg viewBox="0 0 1000 400" className="w-full" aria-hidden="true">
          <defs>
            <linearGradient id="beam-left" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="var(--text-primary)" />
              <stop offset="1" stopColor="var(--accent)" />
            </linearGradient>
            <linearGradient id="beam-right" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="var(--text-primary)" />
              <stop offset="1" stopColor="var(--gold)" />
            </linearGradient>
            <filter id="beam-glow" x="-50%" y="-50%" width="200%" height="200%">
              <feGaussianBlur stdDeviation="4" />
            </filter>
          </defs>

          {/* faint full paths, so the route is readable before the light arrives */}
          {[STEM, LEFT, RIGHT].map((d) => (
            <path key={d} d={d} fill="none" stroke="var(--border-strong)" strokeWidth={1.5} vectorEffect="non-scaling-stroke" strokeDasharray="3 6" />
          ))}

          <path ref={stemRef} d={STEM} pathLength={1} fill="none" stroke="var(--text-primary)" strokeWidth={2} vectorEffect="non-scaling-stroke" style={dash(stemP)} />
          <path ref={leftRef} d={LEFT} pathLength={1} fill="none" stroke="url(#beam-left)" strokeWidth={2} vectorEffect="non-scaling-stroke" style={dash(splitP)} />
          <path ref={rightRef} d={RIGHT} pathLength={1} fill="none" stroke="url(#beam-right)" strokeWidth={2} vectorEffect="non-scaling-stroke" style={dash(splitP)} />
          <path d={LEFT} pathLength={1} fill="none" stroke="var(--accent)" strokeWidth={6} vectorEffect="non-scaling-stroke" opacity={0.35} filter="url(#beam-glow)" style={dash(splitP)} />
          <path d={RIGHT} pathLength={1} fill="none" stroke="var(--gold)" strokeWidth={6} vectorEffect="non-scaling-stroke" opacity={0.3} filter="url(#beam-glow)" style={dash(splitP)} />

          {/* nodes */}
          <g>
            <circle cx={500} cy={30} r={10} fill="var(--surface)" stroke="var(--text-primary)" strokeWidth={1.5} />
            <text x={522} y={35} className="hidden sm:inline fill-ink" style={{ font: "500 15px var(--font-display, sans-serif)" }}>Your passport</text>
          </g>
          <g style={{ opacity: 0.35 + 0.65 * stemP }}>
            <rect x={470} y={175} width={60} height={30} rx={8} fill="var(--surface)" stroke={stemP >= 1 ? "var(--accent)" : "var(--border-strong)"} strokeWidth={1.5} />
            <text x={500} y={191} textAnchor="middle" dominantBaseline="middle" className="fill-brand font-mono font-semibold text-[11px] max-sm:text-[24px]">ZK</text>
            <text x={545} y={195} className="hidden sm:inline fill-ink-2" style={{ font: "13px ui-monospace, monospace" }}>proof made in your browser</text>
          </g>
          <circle cx={210} cy={380} r={8} fill={splitP >= 1 ? "var(--accent)" : "var(--surface)"} stroke="var(--accent)" strokeWidth={1.5} />
          <circle cx={790} cy={380} r={8} fill={splitP >= 1 ? "var(--gold)" : "var(--surface)"} stroke="var(--gold)" strokeWidth={1.5} />

          {/* the spark at the tip of the light */}
          {p > 0 && p < 1 &&
            sparks.map((s, i) => (
              <g key={i}>
                <circle cx={s.x} cy={s.y} r={9} fill="var(--text-primary)" opacity={0.25} filter="url(#beam-glow)" />
                <circle cx={s.x} cy={s.y} r={3} fill="var(--accent)" />
              </g>
            ))}
        </svg>

        <div className="mt-2 grid gap-6 sm:grid-cols-2">
          {[
            { title: "Stays in your browser", items: PRIVATE_DATA, color: "text-brand", border: "border-brand/35" },
            { title: "Public on the ledger", items: PUBLIC_DATA, color: "text-gold", border: "border-gold/35" },
          ].map((col) => (
            <div key={col.title} className={`rounded-xl border ${col.border} bg-card/75 p-5 sm:p-6`}>
              <h3 className={`font-display text-lg font-medium ${col.color}`}>{col.title}</h3>
              <ul className="mt-4 space-y-2.5 text-sm text-ink">
                {col.items.map((x, i) => {
                  const shown = splitP >= (i + 1) / (col.items.length + 1);
                  return (
                    <li
                      key={x}
                      className="transition-all duration-500"
                      style={{ opacity: shown ? 1 : 0.15, transform: shown ? "none" : "translateY(6px)" }}
                    >
                      {x}
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      </div>
      <p className="mt-6 max-w-2xl text-xs leading-relaxed text-muted">{note}</p>
    </section>
  );
}
