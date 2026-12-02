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
  const { appMode, wallet, zusdBalance, passport, activeLoanCount } = useAppContext();
  const isProd = appMode === "production";
  const done: Record<number, boolean> = {
    1: isReadyToBorrow({ wallet, zusdBalance, passport }) || activeLoanCount > 0,
    2: activeLoanCount > 0,
    3: false,
  };

  return (
    <nav aria-label="Loan steps" className="rounded-xl border border-[#321a1c] bg-[#130c0d]/85">
      <ol className="grid grid-cols-3 divide-x divide-[#321a1c]">
        {STEPS.map((s) => {
          const active = s.n === current;
          const hint = s.n === 1 && isProd ? "Wallet & verified passport" : s.hint;
          return (
            <li key={s.n} className="first:[&>a]:rounded-l-xl last:[&>a]:rounded-r-xl">
              <Link
                href={s.href}
                aria-current={active ? "step" : undefined}
                className={`h-full flex flex-col sm:flex-row items-center text-center sm:text-left gap-1.5 sm:gap-3 px-2 sm:px-4 py-3 transition-colors ${
                  active ? "bg-[#4D1212]/45" : "hover:bg-[#1c1012]"
                }`}
              >
                <span
                  className={`h-6 w-6 shrink-0 rounded-full grid place-items-center text-xs font-semibold tabular-nums ${
                    done[s.n]
                      ? "bg-[#86E8B7]/20 text-[#86E8B7] border border-[#86E8B7]/35"
                      : active
                        ? "bg-[#86E8B7] text-[#140708]"
                        : "bg-[#1c1012] border border-[#321a1c] text-[#8a8569]"
                  }`}
                >
                  {done[s.n] ? <Check aria-label="Done" className="h-3.5 w-3.5" /> : s.n}
                </span>
                <span className="min-w-0">
                  <span className={`block font-display text-sm ${active ? "text-[#DCD8B1] font-semibold" : "text-[#b5b08f]"}`}>
                    {s.label}
                  </span>
                  <span className="hidden sm:block text-xs text-[#8a8569]">{hint}</span>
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
    <details data-section={testId} className="group rounded-xl border border-[#321a1c] bg-[#130c0d]/70">
      <summary className="cursor-pointer select-none px-4 sm:px-5 py-3.5 text-sm text-[#DCD8B1]/85 hover:text-[#86E8B7] transition-colors">
        {title}
      </summary>
      <div className="border-t border-[#321a1c] p-4 sm:p-5">{children}</div>
    </details>
  );
}
