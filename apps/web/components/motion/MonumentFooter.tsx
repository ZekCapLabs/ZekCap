"use client";

import React from "react";
import Link from "next/link";
import { useInView } from "../../lib/motion";

const REPO = "https://github.com/integral-830/ZekCap";

const COLUMNS: { title: string; links: { label: string; href: string; external?: boolean }[] }[] = [
  {
    title: "Borrow",
    links: [
      { label: "Against XLM", href: "/borrow/xlm" },
      { label: "ZUSD pools", href: "/borrow" },
      { label: "My loans", href: "/portfolio" },
      { label: "Get a passport", href: "/passport" },
    ],
  },
  {
    title: "Lend",
    links: [
      { label: "Pools", href: "/markets" },
      { label: "How a loan works", href: "#how-it-works" },
    ],
  },
  {
    title: "Verify",
    links: [
      { label: "Security Lab", href: "/security-lab" },
      { label: "Proof Workbench", href: "/proof" },
      { label: "Contracts", href: "/protocol" },
    ],
  },
  {
    title: "Source",
    links: [
      { label: "GitHub", href: REPO, external: true },
      { label: "Threat model", href: `${REPO}/blob/main/docs/THREAT_MODEL.md`, external: true },
      { label: "Design decisions", href: `${REPO}/tree/main/docs/adr`, external: true },
    ],
  },
];

/* Fine grain for the lettering, drawn once as an image so nothing re-renders a filter on paint. */
const GRAIN =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='240' height='240'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='3' stitchTiles='stitch'/%3E%3CfeColorMatrix values='0 0 0 0 0.86 0 0 0 0 0.85 0 0 0 0 0.69 0 0 0 0.55 0'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E\")";

/**
 * The closing plate: the directory arrives column by column and link by link, the hairline draws
 * outward, and the wordmark rises out of its mask last.
 */
export function MonumentFooter({ status }: { status: React.ReactNode }) {
  const { ref, seen } = useInView<HTMLElement>(0.15);
  const ease = "cubic-bezier(0.22,1,0.36,1)";
  const rise = (delay: number): React.CSSProperties => ({
    opacity: seen ? 1 : 0,
    transform: seen ? "none" : "translateY(14px)",
    transition: `opacity 700ms ${ease} ${delay}ms, transform 700ms ${ease} ${delay}ms`,
  });

  return (
    <footer ref={ref} className="relative overflow-hidden border-t border-[#321a1c] bg-[#0b0809] text-[#8a8569]">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 pt-16 sm:pt-20">
        <div className="grid gap-10 lg:grid-cols-12">
          <div className="lg:col-span-4" style={rise(0)}>
            <p className="font-display text-xl font-semibold text-[#DCD8B1]">Private credit on Stellar.</p>
            <p className="mt-3 max-w-sm text-sm leading-relaxed">
              Prove you qualify without showing what you earn. One credit limit across every pool,
              checked on-chain.
            </p>
          </div>
          <nav aria-label="Footer" className="grid grid-cols-2 gap-8 sm:grid-cols-4 lg:col-span-8">
            {COLUMNS.map((col, ci) => (
              <div key={col.title}>
                <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-[#86E8B7]" style={rise(120 + ci * 90)}>
                  {col.title}
                </p>
                <ul className="mt-4 space-y-2.5 text-sm">
                  {col.links.map((l, li) => (
                    <li key={l.label} style={rise(180 + ci * 90 + li * 60)}>
                      {l.external ? (
                        <a href={l.href} target="_blank" rel="noopener noreferrer" className="hover:text-[#DCD8B1] transition-colors">
                          {l.label}
                        </a>
                      ) : (
                        <Link href={l.href} className="hover:text-[#DCD8B1] transition-colors">
                          {l.label}
                        </Link>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>
        </div>

        <div
          aria-hidden="true"
          className="mt-14 h-px bg-gradient-to-r from-transparent via-[#4D1212] to-transparent"
          style={{ transform: seen ? "scaleX(1)" : "scaleX(0)", transition: `transform 1200ms ${ease} 400ms` }}
        />

        <div className="overflow-hidden pt-6" aria-hidden="true">
          <div
            className="select-none text-center font-display font-bold leading-[0.82] tracking-[-0.06em] text-transparent"
            style={{
              fontSize: "clamp(5rem, 24vw, 22rem)",
              backgroundImage: `${GRAIN}, linear-gradient(180deg, #f5f1d6 0%, #cfc9a3 45%, #6b5a45 80%, #2a1214 100%)`,
              backgroundSize: "240px 240px, 100% 100%",
              WebkitBackgroundClip: "text",
              backgroundClip: "text",
              filter: "drop-shadow(0 18px 40px rgba(134,232,183,0.08))",
              transform: seen ? "translateY(0)" : "translateY(105%)",
              transition: `transform 1400ms ${ease} 700ms`,
            }}
          >
            ZekCap
          </div>
        </div>
      </div>
      <div className="border-t border-[#321a1c]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-5 flex flex-col gap-3 text-xs sm:flex-row sm:items-center sm:justify-between">
          <div>{status}</div>
          <a href="#" className="hover:text-[#DCD8B1] transition-colors" onClick={(e) => { e.preventDefault(); window.scrollTo({ top: 0, behavior: "smooth" }); }}>
            Back to top ↑
          </a>
        </div>
      </div>
    </footer>
  );
}
