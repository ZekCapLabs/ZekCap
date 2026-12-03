"use client";

import React, { useEffect, useMemo, useState } from "react";
import { Lock, LockOpen } from "lucide-react";
import { prefersReducedMotion } from "../../lib/motion";

const TICKS = 120;
const RX = 280;
const RY = 58;
const CX = 300;
const CY = 80;

interface Props {
  /** The quoted value once the contract has answered; null while waiting. */
  value: number | null;
  /** A rough value to wander around while waiting (the last quote, for example). */
  hint: number;
  unit: string;
  /** Shown under the number once it locks, e.g. "Reflector 14:35". */
  lockedLabel: string;
  failed?: boolean;
}

/**
 * A number inside a tilted ring of ticks. While the quote is out the number drifts and a light
 * circles the ring looking for it; when the contract answers it locks, the padlock shuts and the
 * ticks light up in a wave. The locked number is always the real quote.
 */
export function QuoteRing({ value, hint, unit, lockedLabel, failed }: Props) {
  const locked = value !== null;
  const [drift, setDrift] = useState(hint);
  const [seek, setSeek] = useState(0);

  useEffect(() => {
    if (locked || prefersReducedMotion()) return;
    let v = hint;
    let raf = 0;
    let last = 0;
    const step = (t: number) => {
      if (t - last > 70) {
        last = t;
        v += (Math.random() - 0.5) * hint * 0.03 + (hint - v) * 0.15;
        setDrift(v);
      }
      setSeek((t / 1600) % 1);
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [locked, hint]);

  const ticks = useMemo(
    () =>
      Array.from({ length: TICKS }, (_, i) => {
        const a = (i / TICKS) * Math.PI * 2;
        const cos = Math.cos(a);
        const sin = Math.sin(a);
        const len = 6 + 4 * Math.abs(sin);
        return {
          i,
          x1: CX + RX * cos,
          y1: CY + RY * sin,
          x2: CX + (RX + len) * cos,
          y2: CY + (RY + len * 0.35) * sin,
          front: sin > 0,
        };
      }),
    []
  );
  const seekAngle = seek * Math.PI * 2;
  const shown = locked ? value : drift;

  return (
    <div className="relative mx-auto w-full max-w-[600px]" aria-live="polite">
      <svg viewBox="0 0 600 160" className="w-full" aria-hidden="true">
        {ticks.map((t) => (
          <line
            key={t.i}
            x1={t.x1}
            y1={t.y1}
            x2={t.x2}
            y2={t.y2}
            strokeWidth={t.front ? 1.6 : 1}
            strokeLinecap="round"
            className="transition-[stroke,opacity] duration-300"
            style={{
              stroke: locked ? "#86E8B7" : "#DCD8B1",
              opacity: locked ? (t.front ? 0.85 : 0.4) : t.front ? 0.22 : 0.1,
              transitionDelay: locked ? `${t.i * 6}ms` : "0ms",
            }}
          />
        ))}
        {!locked && !failed && (
          <circle cx={CX + RX * Math.cos(seekAngle)} cy={CY + RY * Math.sin(seekAngle)} r={4} fill="#86E8B7">
            <animate attributeName="opacity" values="1;0.4;1" dur="1.2s" repeatCount="indefinite" />
          </circle>
        )}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <div className="flex items-baseline gap-2">
          {locked ? (
            <Lock aria-hidden="true" className="h-5 w-5 text-[#86E8B7] self-center" />
          ) : (
            <LockOpen aria-hidden="true" className="h-5 w-5 text-[#8a8569] self-center" />
          )}
          <span
            className={`font-display text-4xl sm:text-6xl font-bold tabular-nums transition-colors duration-500 ${locked ? "text-[#DCD8B1] [text-shadow:0_0_24px_rgba(134,232,183,0.35)]" : "text-[#DCD8B1]/55"}`}
          >
            {failed ? "Unavailable" : Math.round(shown ?? hint).toLocaleString("en-US")}
          </span>
          {!failed && <span className="font-mono text-sm text-[#b5b08f]">{unit}</span>}
        </div>
        <span className={`mt-1 font-mono text-[10px] uppercase tracking-[0.18em] ${locked ? "text-[#86E8B7]" : "text-[#8a8569]"}`}>
          {failed ? "price feed stale" : locked ? `quoted · ${lockedLabel}` : "moving · asking the oracle"}
        </span>
      </div>
    </div>
  );
}
