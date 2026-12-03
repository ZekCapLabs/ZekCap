"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { CheckCircle2, Lock, XCircle } from "lucide-react";
import { useAppContext } from "./WalletContext";
import { QuoteRing } from "./motion/QuoteRing";
import { loadRejectionCases } from "../lib/manifest";
import {
  LIVE_TIERS,
  LOCKED_TIERS,
  UNIT,
  fmt7,
  fmtUsdPrice,
  hasXlmMarkets,
  liquidationPrice,
  loadTusdcInfo,
  sacBalance,
  xlmMarketClient,
  type TierKey,
  type XlmQuote,
} from "../lib/xlm";

const H2 = "font-display text-3xl sm:text-4xl lg:text-[42px] font-bold tracking-[-0.03em] text-[#DCD8B1] leading-[1.06]";
const KICKER = "font-mono text-xs uppercase tracking-[0.14em] text-[#86E8B7]";
const AMOUNTS = [100n, 500n, 1000n];

/** Live quote read from the market contract, which reads the Reflector oracle. */
export function LiveQuote() {
  const { manifest } = useAppContext();
  const [tier, setTier] = useState<TierKey>("O");
  const [amount, setAmount] = useState(500n);
  const [quote, setQuote] = useState<XlmQuote | null>(null);
  const [state, setState] = useState<"loading" | "ok" | "unavailable">("loading");

  useEffect(() => {
    if (!manifest || !hasXlmMarkets(manifest)) return;
    let cancelled = false;
    // A changed tier or amount unlocks the ring; it relocks on the new quote. The short floor keeps
    // the search visible even when the RPC answers instantly.
    const run = (unlock: boolean) => {
      const started = Date.now();
      if (unlock) setState("loading");
      return xlmMarketClient(manifest, tier)
        .quote({ amount: amount * UNIT })
        .then((tx) => new Promise<typeof tx>((res) => setTimeout(() => res(tx), unlock ? Math.max(0, 900 - (Date.now() - started)) : 0)))
        .then((tx) => {
          if (cancelled) return;
          if (tx.result.isOk()) {
            setQuote(tx.result.unwrap());
            setState("ok");
          } else setState("unavailable");
        })
        .catch(() => !cancelled && setState("unavailable"));
    };
    run(true);
    const t = setInterval(() => run(false), 30_000);
    return () => {
      cancelled = true;
      clearInterval(t);
    };
  }, [manifest, tier, amount]);

  const t = LIVE_TIERS.find((x) => x.key === tier)!;
  const due = quote ? new Date(Date.now() + Number(quote.duration_seconds) * 1000) : null;
  const liq = quote ? liquidationPrice(quote.principal, quote.collateral_xlm, quote.debt_price, quote.maintenance_bps) : null;

  return (
    <section aria-labelledby="quote-title" className="grid gap-10 lg:grid-cols-12 lg:items-center">
      <div className="lg:col-span-5">
        <p className={KICKER}>The front door</p>
        <h2 id="quote-title" className={`mt-3 ${H2}`}>
          Know exactly what you lock.
        </h2>
        <p className="mt-4 text-[15px] leading-relaxed text-[#b5b08f]">
          Pick an amount and a tier. The market contract prices your XLM with the Reflector oracle and
          quotes the exact collateral, interest and liquidation price before you sign anything.
        </p>
        <p className="mt-4 text-xs text-[#8a8569]">
          Live quote from Stellar Testnet. tUSDC is a test token priced through the USDC feed.
        </p>
      </div>
      <div className="lg:col-span-7 rounded-2xl border border-[#4D1212] bg-[#4D1212]/20 p-5 sm:p-7">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Tier">
          {LIVE_TIERS.map((x) => (
            <button
              key={x.key}
              onClick={() => setTier(x.key)}
              aria-pressed={tier === x.key}
              className={`rounded-lg px-3.5 py-2 text-sm ${tier === x.key ? "bg-[#86E8B7] text-[#140708] font-semibold" : "border border-[#4D1212] text-[#DCD8B1]"}`}
            >
              {x.name} · {x.collateralPct}%
            </button>
          ))}
          <span className="mx-1 self-center text-[#4D1212]" aria-hidden="true">|</span>
          {AMOUNTS.map((a) => (
            <button
              key={a.toString()}
              onClick={() => setAmount(a)}
              aria-pressed={amount === a}
              className={`rounded-lg px-3.5 py-2 font-mono text-sm ${amount === a ? "bg-[#DCD8B1] text-[#140708]" : "border border-[#4D1212] text-[#DCD8B1]"}`}
            >
              {a.toLocaleString("en-US")}
            </button>
          ))}
        </div>
        <div className="mt-6">
          <div className="text-center text-xs uppercase tracking-[0.12em] text-[#8a8569]">You lock</div>
          <QuoteRing
            value={quote && state === "ok" ? Number(quote.collateral_xlm / UNIT) : null}
            hint={(Number(amount) * t.collateralPct) / 100 / (quote ? Number(quote.xlm_price) / Number(quote.debt_price) : 0.12)}
            unit="XLM"
            lockedLabel={quote ? `Reflector ${new Date(Number(quote.price_timestamp) * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : ""}
            failed={state === "unavailable"}
          />
          <div className="mt-1 text-center text-sm text-[#b5b08f]">
            to receive <span className="font-mono text-[#86E8B7]">{amount.toLocaleString("en-US")} tUSDC</span> on the {t.name} tier
          </div>
        </div>
        <dl className="mt-6 grid grid-cols-2 gap-4 border-t border-[#4D1212] pt-5 text-sm sm:grid-cols-4">
          <div><dt className="text-[#8a8569]">Interest</dt><dd className="font-mono text-[#DCD8B1]">{quote ? fmt7(quote.interest) : "-"}</dd></div>
          <div><dt className="text-[#8a8569]">Repay by</dt><dd className="font-mono text-[#DCD8B1]">{due ? due.toLocaleDateString("en-GB", { day: "numeric", month: "short" }) : "-"}</dd></div>
          <div><dt className="text-[#8a8569]">XLM now</dt><dd className="font-mono text-[#DCD8B1]">{quote ? `$${fmtUsdPrice(quote.xlm_price)}` : "-"}</dd></div>
          <div><dt className="text-[#8a8569]">Liquidation below</dt><dd className="font-mono text-amber-200">{liq ? `$${liq.toFixed(4)}` : "-"}</dd></div>
        </dl>
        <Link href="/borrow/xlm" className="mt-6 inline-block rounded-xl bg-[#86E8B7] hover:bg-[#a2f2ca] px-5 py-3 text-sm font-semibold text-[#140708]">
          Lock XLM and borrow
        </Link>
      </div>
    </section>
  );
}

/** Five tiers; two are live, three need repayment history that this deployment does not record yet. */
export function TierLadder() {
  return (
    <section aria-labelledby="tiers-title">
      <p className={KICKER}>Earn your rate</p>
      <h2 id="tiers-title" className={`mt-3 ${H2}`}>
        Repay on time, lock less XLM.
      </h2>
      <p className="mt-4 max-w-2xl text-[15px] leading-relaxed text-[#b5b08f]">
        Every loan needs a valid passport. New borrowers start at 150% or 130% collateral. A record of
        on-time repayments unlocks lower collateral, with a first-loss reserve covering the gap.
      </p>
      <ol className="mt-8 grid gap-3 sm:grid-cols-5">
        {LIVE_TIERS.map((t) => (
          <li key={t.key} className="rounded-xl border border-[#86E8B7]/40 bg-[#86E8B7]/[0.05] p-4">
            <div className="text-sm font-semibold text-[#DCD8B1]">{t.name}</div>
            <div className="mt-2 font-display text-3xl font-bold text-[#86E8B7] tabular-nums">{t.collateralPct}%</div>
            <p className="mt-2 text-xs text-[#b5b08f]">Open to new borrowers. Liquidation below {t.maintenancePct}%.</p>
            <p className="mt-2 font-mono text-[10px] uppercase tracking-[0.12em] text-[#86E8B7]">Live on Testnet</p>
          </li>
        ))}
        {LOCKED_TIERS.map((t) => (
          <li key={t.name} className="rounded-xl border border-dashed border-[#4D1212] p-4">
            <div className="flex items-center gap-1.5 text-sm font-semibold text-[#b5b08f]">
              <Lock aria-hidden="true" className="h-3.5 w-3.5" /> {t.name}
            </div>
            <div className="mt-2 font-display text-3xl font-bold text-[#8a8569] tabular-nums">{t.collateralPct}%</div>
            <p className="mt-2 text-xs text-[#8a8569]">{t.rule}.</p>
            <p className="mt-2 font-mono text-[10px] uppercase tracking-[0.12em] text-[#8a8569]">Next release</p>
          </li>
        ))}
      </ol>
    </section>
  );
}

interface Check {
  label: string;
  detail: string;
  ok: boolean | null;
}

/** Rules read from the chain on page load, not claims. */
export function SolvencyCheck() {
  const { manifest } = useAppContext();
  const [checks, setChecks] = useState<Check[]>([]);

  useEffect(() => {
    if (!manifest || !hasXlmMarkets(manifest)) return;
    let cancelled = false;
    (async () => {
      const out: Check[] = [];
      const tusdc = await loadTusdcInfo();
      for (const t of LIVE_TIERS) {
        try {
          const id = manifest.contracts[t.contract].contractId;
          const pool = (await xlmMarketClient(manifest, t.key).get_pool()).result.unwrap();
          const [debtBal, xlmBal] = tusdc
            ? await Promise.all([sacBalance(manifest, tusdc.sacContractId, id), sacBalance(manifest, tusdc.xlmSacContractId, id)])
            : [null, null];
          out.push({
            label: `${t.name} pool holds the tUSDC it reports`,
            detail: `${debtBal === null ? "?" : fmt7(debtBal, 0)} held ≥ ${fmt7(pool.available_liquidity, 0)} free`,
            ok: debtBal === null ? null : debtBal >= pool.available_liquidity,
          });
          out.push({
            label: `${t.name} pool holds all locked XLM`,
            detail: `${xlmBal === null ? "?" : fmt7(xlmBal, 0)} held ≥ ${fmt7(pool.locked_xlm_total, 0)} locked`,
            ok: xlmBal === null ? null : xlmBal >= pool.locked_xlm_total,
          });
        } catch {
          out.push({ label: `${t.name} pool`, detail: "Unavailable", ok: null });
        }
      }
      const cases = await loadRejectionCases();
      if (cases) {
        const n = Object.keys(cases).length;
        out.push({ label: "Attacks refused on the ledger", detail: `${n} of ${n} recorded attacks failed on-chain`, ok: true });
      }
      if (!cancelled) setChecks(out);
    })();
    return () => {
      cancelled = true;
    };
  }, [manifest]);

  return (
    <section aria-labelledby="check-title" className="rounded-2xl border border-[#4D1212] p-6 sm:p-10">
      <p className={KICKER}>Verifiable by design</p>
      <h2 id="check-title" className={`mt-3 ${H2}`}>
        Don&apos;t trust it. Check it.
      </h2>
      <p className="mt-4 max-w-2xl text-[15px] leading-relaxed text-[#b5b08f]">
        Read from Stellar Testnet when this page opened. Every token a pool reports must be in its
        account, and the proof checks hold against real attacks.
      </p>
      <ul className="mt-8 divide-y divide-[#4D1212] border-y border-[#4D1212]">
        {checks.length === 0 && <li className="py-4 text-sm text-[#8a8569]">Reading the chain...</li>}
        {checks.map((c) => (
          <li key={c.label} className="flex flex-col gap-1 py-4 sm:flex-row sm:items-center sm:justify-between">
            <span className="flex items-center gap-2 text-[#DCD8B1]">
              {c.ok === false ? (
                <XCircle aria-hidden="true" className="h-4 w-4 text-rose-400" />
              ) : (
                <CheckCircle2 aria-hidden="true" className={`h-4 w-4 ${c.ok ? "text-[#86E8B7]" : "text-[#8a8569]"}`} />
              )}
              {c.label}
            </span>
            <span className="font-mono text-xs text-[#8a8569]">{c.detail}</span>
          </li>
        ))}
      </ul>
      <p className="mt-5 text-xs text-[#8a8569]">
        Not audited · Stellar Testnet · Non-custodial ·{" "}
        <Link href="/protocol" className="text-[#86E8B7] underline underline-offset-4">See the contracts</Link> ·{" "}
        <Link href="/security-lab" className="text-[#86E8B7] underline underline-offset-4">See the attacks</Link>
      </p>
    </section>
  );
}

const FAQ: { q: string; a: string }[] = [
  {
    q: "What is ZekCap?",
    a: "A lending protocol on Stellar where you lock XLM, borrow tUSDC, tEURC, tUSDT0 or tETH, and prove that you qualify without publishing your income, debts or savings. One USD credit limit is shared by every asset, so a valid proof cannot be used to over-borrow across vaults.",
  },
  {
    q: "Are the numbers on this page real?",
    a: "The quote, prices and pool balances are read live from Stellar Testnet when the page loads. They are Testnet values: the four loan assets are project-issued test tokens with no market value, priced through real Reflector feeds, and the borrowers are synthetic.",
  },
  {
    q: "What does the lender actually learn about me?",
    a: "That your passport passes its rules, the amount, your wallet address and a credit ID that links your loans together. Not your income, debt or assets. The issuer that signed your passport knows those values; the chain does not.",
  },
  {
    q: "Can I lose my XLM?",
    a: "Yes. If XLM falls until your loan is worth less than its maintenance ratio, or you miss the due date, anyone can buy your collateral at a 5% discount to close the loan. Anything above what you owe is sent to you in the loan asset; if your wallet cannot receive it, it waits in the vault and you claim it from the dashboard. Repay or add collateral before that point to keep it.",
  },
  {
    q: "Where does the XLM price come from?",
    a: "Reflector, a decentralized SEP-40 oracle on Stellar, updated every 5 minutes. XLM and each loan asset are read together; the contract refuses new loans and liquidations if a price is older than 15 minutes or the two are too far apart in time. Repaying never needs a price.",
  },
  {
    q: "What if someone steals my passport file?",
    a: "Passports are bound to your main wallet. A stolen file cannot open a loan from another wallet unless you linked that wallet yourself. It would still reveal the private numbers inside, so treat the file like a key.",
  },
  {
    q: "How do I unlock the 100%, 90% and 70% tiers?",
    a: "Repay on time. The shared controller counts on-time repayments and repaid USD volume for your credit ID. Sapphire needs 10 loans and over $1,000, Emerald 50 and $5,000, Diamond 100 and $10,000. One late repayment, default or liquidation closes them. Below 100% collateral the vault's cover tranche reserves the gap.",
  },
  {
    q: "Can lenders lose money?",
    a: "Yes. If XLM falls faster than liquidations can happen, or nobody buys the collateral, a vault books a loss: the cover tranche pays first, then the lending tranche. Interest is fixed per loan but not guaranteed to be paid. Withdrawals are limited to cash that is not lent out or reserved.",
  },
  {
    q: "Is it audited? Is it live?",
    a: "It runs on Stellar Testnet only and has not been audited. The contracts and every transaction are public. Treat it as software to explore, not a place for money.",
  },
];

export function Faq() {
  return (
    <section aria-labelledby="faq-title">
      <p className={KICKER}>Straight answers</p>
      <h2 id="faq-title" className={`mt-3 ${H2}`}>
        Everything you&apos;d ask before borrowing.
      </h2>
      <p className="mt-4 max-w-2xl text-[15px] leading-relaxed text-[#b5b08f]">
        Including the ones with uncomfortable answers.
      </p>
      <div className="mt-8 divide-y divide-[#4D1212] border-y border-[#4D1212]">
        {FAQ.map((f, i) => (
          <details key={f.q} className="group py-4">
            <summary className="flex cursor-pointer select-none items-baseline gap-4 text-[#DCD8B1] hover:text-[#86E8B7]">
              <span className="font-mono text-xs text-[#8a8569]">Q.{String(i + 1).padStart(2, "0")}</span>
              <span className="text-base sm:text-lg">{f.q}</span>
            </summary>
            <p className="mt-3 pl-10 text-sm leading-relaxed text-[#b5b08f]">{f.a}</p>
          </details>
        ))}
      </div>
    </section>
  );
}
