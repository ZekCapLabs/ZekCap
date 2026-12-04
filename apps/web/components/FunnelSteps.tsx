"use client";

import React from "react";
import Link from "next/link";
import { Check } from "lucide-react";
import { useAppContext } from "./WalletContext";

const STEPS = [
  { n: 1, href: "/passport", label: "Passport", hint: "Create or load ZK passport" },
  { n: 2, href: "/borrow", label: "Borrow", hint: "Wallet, collateral & loan" },
  { n: 3, href: "/portfolio", label: "Repay", hint: "Loans, history & return" },
] as const;

/** The path of a borrower: 1. Passport -> 2. Wallet & Borrow -> 3. Repay. */
export function FunnelSteps({ current }: { current: 1 | 2 | 3 }) {
  const { passport, activeLoanCount } = useAppContext();
  const done: Record<number, boolean> = {
    1: passport?.mode === "issuer_imported" || activeLoanCount > 0,
    2: activeLoanCount > 0,
    3: false,
  };

  return (
    <nav aria-label="Loan steps" className="rounded-xl border border-line bg-card/90">
      <ol className="grid grid-cols-3 divide-x divide-line">
        {STEPS.map((s) => {
          const active = s.n === current;
          const hint = s.hint;
          return (
            <li key={s.n} className="first:[&>a]:rounded-l-xl last:[&>a]:rounded-r-xl">
              <Link
                href={s.href}
                aria-current={active ? "step" : undefined}
                className={`h-full flex flex-col sm:flex-row items-center text-center sm:text-left gap-1.5 sm:gap-3 px-2 sm:px-4 py-3 transition-colors ${
                  active ? "bg-brand/12" : "hover:bg-elevated"
                }`}
              >
                <span
                  className={`h-6 w-6 shrink-0 rounded-full grid place-items-center text-xs font-semibold tabular-nums ${
                    done[s.n]
                      ? "bg-brand/20 text-brand border border-brand/35"
                      : active
                        ? "bg-brand text-brand-ink"
                        : "bg-elevated border border-line text-muted"
                  }`}
                >
                  {done[s.n] ? <Check aria-label="Done" className="h-3.5 w-3.5" /> : s.n}
                </span>
                <span className="min-w-0">
                  <span className={`block font-display text-sm ${active ? "text-ink font-semibold" : "text-ink-2"}`}>
                    {s.label}
                  </span>
                  <span className="hidden sm:block text-xs text-muted">{hint}</span>
                </span>
              </Link>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/** Folds secondary tools away from the main path. */
export function Disclosure({
  title,
  children,
  testId,
}: {
  title: string;
  children: React.ReactNode;
  testId?: string;
}) {
  return (
    <details data-section={testId} className="group rounded-xl border border-line bg-card/85">
      <summary className="cursor-pointer select-none px-4 sm:px-5 py-3.5 text-sm text-ink/85 hover:text-brand transition-colors">
        {title}
      </summary>
      <div className="border-t border-line p-4 sm:p-5">{children}</div>
    </details>
  );
}
