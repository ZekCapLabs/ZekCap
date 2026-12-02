"use client";

import React from "react";
import Link from "next/link";
import { Check } from "lucide-react";
import { useAppContext } from "./WalletContext";
import { isReadyToBorrow } from "../lib/funnel";

const STEPS = [
  { n: 1, href: "/passport", label: "Get ready", hint: "Wallet, test money, passport" },
  { n: 2, href: "/borrow", label: "Borrow", hint: "Prove and sign" },
  { n: 3, href: "/portfolio", label: "Repay", hint: "Get your collateral back" },
] as const;

/** The path of a borrower. Each page is one step. */
export function FunnelSteps({ current }: { current: 1 | 2 | 3 }) {
  const { wallet, zusdBalance, passport, activeLoanCount } = useAppContext();
  const done: Record<number, boolean> = {
    1: isReadyToBorrow({ wallet, zusdBalance, passport }) || activeLoanCount > 0,
    2: activeLoanCount > 0,
    3: false,
  };

  return (
    <nav aria-label="Loan steps" className="rounded-xl border border-zinc-800 bg-zinc-900/40">
      <ol className="grid grid-cols-3 divide-x divide-zinc-800">
        {STEPS.map((s) => {
          const active = s.n === current;
          return (
            <li key={s.n} className="first:[&>a]:rounded-l-xl last:[&>a]:rounded-r-xl">
              <Link
                href={s.href}
                aria-current={active ? "step" : undefined}
                className={`h-full flex flex-col sm:flex-row items-center text-center sm:text-left gap-1.5 sm:gap-3 px-2 sm:px-4 py-3 transition-colors ${
                  active ? "bg-violet-600/15" : "hover:bg-zinc-900"
                }`}
              >
                <span
                  className={`h-6 w-6 shrink-0 rounded-full grid place-items-center text-xs font-semibold tabular-nums ${
                    done[s.n]
                      ? "bg-emerald-500/20 text-emerald-300"
                      : active
                        ? "bg-violet-600 text-white"
                        : "bg-zinc-800 text-zinc-400"
                  }`}
                >
                  {done[s.n] ? <Check aria-label="Done" className="h-3.5 w-3.5" /> : s.n}
                </span>
                <span className="min-w-0">
                  <span className={`block text-sm ${active ? "text-zinc-50 font-medium" : "text-zinc-300"}`}>
                    {s.label}
                  </span>
                  <span className="hidden sm:block text-xs text-zinc-500">{s.hint}</span>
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
    <details data-section={testId} className="group rounded-xl border border-zinc-800 bg-zinc-900/30">
      <summary className="cursor-pointer select-none px-4 sm:px-5 py-3.5 text-sm text-zinc-300 hover:text-zinc-100">
        {title}
      </summary>
      <div className="border-t border-zinc-800 p-4 sm:p-5">{children}</div>
    </details>
  );
}
