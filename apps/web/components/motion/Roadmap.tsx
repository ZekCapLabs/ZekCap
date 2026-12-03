"use client";

import React from "react";
import { useScrollProgress } from "../../lib/motion";

type Stage = "Live on Testnet" | "Next" | "Then" | "After an audit";

const TRACK: { stage: Stage; title: string; text: string }[] = [
  {
    stage: "Live on Testnet",
    title: "A credit passport in zero knowledge",
    text: "An original Groth16 circuit (CreditAuthorizationV3, 12,058 constraints, 18 public signals) proves in your browser that you meet a tier's rules. One USD credit limit holds across every asset.",
  },
  {
    stage: "Live on Testnet",
    title: "Passports bound to your wallet",
    text: "A stolen passport file cannot open a loan. The owner can link a second wallet and unlink it again.",
  },
  {
    stage: "Live on Testnet",
    title: "Borrow four assets against XLM",
    text: "tUSDC, tEURC, tUSDT0 and tETH against native XLM, priced live by Reflector, 7 to 180 days, with liquidation below maintenance.",
  },
  {
    stage: "Live on Testnet",
    title: "Repay on time, lock less",
    text: "The shared controller records repayments. Sapphire 100%, Emerald 90% and Diamond 70% open after enough on-time loans, with the cover tranche reserving the gap.",
  },
  {
    stage: "Live on Testnet",
    title: "Senior and cover vaults",
    text: "Each asset has its own vault: a lending tranche paid by interest and a first-loss cover tranche paid by the premium.",
  },
  {
    stage: "After an audit",
    title: "Mainnet",
    text: "Only after an external audit, a multi-party trusted setup and real assets in place of the test tokens.",
  },
];

/** The protocol's track, drawn by the scroll: each point lights up as the line reaches it. */
export function Roadmap() {
  const { ref, p } = useScrollProgress<HTMLOListElement>(0.8, 0.6);

  return (
    <section aria-labelledby="track-title">
      <p className="font-mono text-xs uppercase tracking-[0.14em] text-[#86E8B7]">The track</p>
      <h2 id="track-title" className="mt-3 font-display text-3xl sm:text-4xl lg:text-[42px] font-bold tracking-[-0.03em] text-[#DCD8B1] leading-[1.06]">
        Shipped on Testnet. Next in line.
      </h2>
      <p className="mt-4 max-w-2xl text-[15px] leading-relaxed text-[#b5b08f]">
        What runs today, and what comes next. No launch dates: a step moves up only when it works on
        the ledger.
      </p>

      <ol ref={ref} className="relative mt-10 space-y-8 pl-10 sm:pl-14">
        <span aria-hidden="true" className="absolute left-[11px] sm:left-[19px] top-1 bottom-1 w-px bg-[#4D1212]" />
        <span
          aria-hidden="true"
          className="absolute left-[11px] sm:left-[19px] top-1 w-px bg-gradient-to-b from-[#DCD8B1] to-[#86E8B7] shadow-[0_0_12px_rgba(134,232,183,0.6)]"
          style={{ height: `calc(${(p * 100).toFixed(1)}% - 0.5rem)` }}
        />
        {TRACK.map((s, i) => {
          const at = TRACK.length === 1 ? 0 : i / (TRACK.length - 1);
          const reached = p >= at - 0.001;
          const live = s.stage === "Live on Testnet";
          return (
            <li key={s.title} className="relative">
              <span
                aria-hidden="true"
                className={`absolute -left-10 sm:-left-14 top-1 grid h-6 w-6 sm:h-10 sm:w-10 place-items-center rounded-full border transition-all duration-500 ${
                  reached
                    ? live
                      ? "border-[#86E8B7] bg-[#86E8B7]/15 shadow-[0_0_18px_rgba(134,232,183,0.45)]"
                      : "border-[#DCD8B1]/70 bg-[#DCD8B1]/5"
                    : "border-[#4D1212] bg-[#140708]"
                }`}
              >
                <span className={`h-1.5 w-1.5 sm:h-2 sm:w-2 rounded-full transition-colors duration-500 ${reached ? (live ? "bg-[#86E8B7]" : "bg-[#DCD8B1]") : "bg-[#4D1212]"}`} />
              </span>
              <div
                className="transition-all duration-700"
                style={{ opacity: reached ? 1 : 0.25, transform: reached ? "none" : "translateY(10px)" }}
              >
                <span
                  className={`font-mono text-[10px] uppercase tracking-[0.16em] ${live ? "text-[#86E8B7]" : "text-[#8a8569]"}`}
                >
                  {String(i + 1).padStart(2, "0")} · {s.stage}
                </span>
                <h3 className="mt-1.5 font-display text-xl sm:text-2xl font-semibold text-[#DCD8B1]">{s.title}</h3>
                <p className="mt-2 max-w-2xl text-sm leading-relaxed text-[#b5b08f]">{s.text}</p>
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
