"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { CheckCircle2, Lock, XCircle } from "lucide-react";
import { useAppContext } from "../WalletContext";
import { QuoteRing } from "../motion/QuoteRing";
import { sacBalance } from "../../lib/xlm";
import {
  DAY,
  TIERS,
  UNIT,
  V3_ASSETS,
  formatUnits,
  formatUsd,
  hasV3,
  liquidationXlmPrice,
  marketClient,
  vaultClient,
  type QuoteV3,
  type V3AssetInfo,
} from "../../lib/v3";

const H2 = "font-display text-3xl sm:text-4xl lg:text-[42px] font-bold tracking-[-0.03em] text-[#DCD8B1] leading-[1.06]";
const KICKER = "font-mono text-xs uppercase tracking-[0.14em] text-[#86E8B7]";
const OPEN_TIERS = TIERS.filter((t) => t.terms.minCount === 0n);
const pct = (bps: bigint | number) => Number(bps) / 100;

/** Live quote from a V3 market contract, which prices XLM and the debt asset with Reflector. */
export function LiveQuoteV3() {
  const { manifest } = useAppContext();
  const [asset, setAsset] = useState<V3AssetInfo>(V3_ASSETS[0]);
  const [tierId, setTierId] = useState(OPEN_TIERS[0].id);
  const [quote, setQuote] = useState<QuoteV3 | null>(null);
  const [state, setState] = useState<"loading" | "ok" | "unavailable">("loading");
  const days = 30n;
  const amount = asset.sample;

  useEffect(() => {
    if (!hasV3(manifest)) return;
    let cancelled = false;
    const run = (unlock: boolean) => {
      const started = Date.now();
      if (unlock) setState("loading");
      return marketClient(manifest, asset)
        .quote({ tier_id: tierId, principal: amount, duration: days * DAY })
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
  }, [manifest, asset, tierId, amount, days]);

  const tier = TIERS[tierId];
  const liq = quote ? liquidationXlmPrice(quote.total_due, quote.debt_price, quote.required_xlm, quote.maintenance_bps) : null;

  return (
    <section aria-labelledby="quote-title" className="grid gap-10 lg:grid-cols-12 lg:items-center">
      <div className="lg:col-span-5">
        <p className={KICKER}>The front door</p>
        <h2 id="quote-title" className={`mt-3 ${H2}`}>
          Know exactly what you lock.
        </h2>
        <p className="mt-4 text-[15px] leading-relaxed text-[#b5b08f]">
          Pick an asset and a tier. The market contract prices your XLM and the asset with the Reflector
          oracle and quotes the exact collateral, interest and liquidation price before you sign anything.
        </p>
        <p className="mt-4 text-xs text-[#8a8569]">
          Live quote from Stellar Testnet for a 30-day loan. tUSDC, tEURC, tUSDT0 and tETH are project-issued test
          tokens priced through the USDC, EURC, USDT and ETH feeds.
        </p>
      </div>
      <div className="lg:col-span-7 rounded-2xl border border-[#4D1212] bg-[#4D1212]/20 p-5 sm:p-7">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Asset">
          {V3_ASSETS.map((a) => (
            <button
              key={a.key}
              onClick={() => setAsset(a)}
              aria-pressed={asset.key === a.key}
              className={`rounded-lg px-3.5 py-2 font-mono text-sm ${asset.key === a.key ? "bg-[#DCD8B1] text-[#140708]" : "border border-[#4D1212] text-[#DCD8B1]"}`}
            >
              {a.symbol}
            </button>
          ))}
          <span className="mx-1 self-center text-[#4D1212]" aria-hidden="true">|</span>
          {OPEN_TIERS.map((t) => (
            <button
              key={t.id}
              onClick={() => setTierId(t.id)}
              aria-pressed={tierId === t.id}
              className={`rounded-lg px-3.5 py-2 text-sm ${tierId === t.id ? "bg-[#86E8B7] text-[#140708] font-semibold" : "border border-[#4D1212] text-[#DCD8B1]"}`}
            >
              {t.name} · {pct(t.terms.collateralBps)}%
            </button>
          ))}
        </div>
        <div className="mt-6">
          <div className="text-center text-xs uppercase tracking-[0.12em] text-[#8a8569]">You lock</div>
          <QuoteRing
            value={quote && state === "ok" ? Number(quote.required_xlm / UNIT) : null}
            hint={0}
            unit="XLM"
            lockedLabel={quote ? `Reflector ${new Date(Number(quote.price_timestamp) * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : ""}
            failed={state === "unavailable"}
          />
          <div className="mt-1 text-center text-sm text-[#b5b08f]">
            to receive <span className="font-mono text-[#86E8B7]">{formatUnits(amount, 7, 3)} {asset.symbol}</span> on the {tier.name} tier
          </div>
        </div>
        <dl className="mt-6 grid grid-cols-2 gap-4 border-t border-[#4D1212] pt-5 text-sm sm:grid-cols-4">
          <div><dt className="text-[#8a8569]">Interest</dt><dd className="font-mono text-[#DCD8B1]">{quote ? formatUnits(quote.interest, 7, 4) : "-"}</dd></div>
          <div><dt className="text-[#8a8569]">Repay</dt><dd className="font-mono text-[#DCD8B1]">{quote ? formatUnits(quote.total_due, 7, 4) : "-"}</dd></div>
          <div><dt className="text-[#8a8569]">XLM now</dt><dd className="font-mono text-[#DCD8B1]">{quote ? formatUsd(quote.xlm_price, 4) : "-"}</dd></div>
          <div><dt className="text-[#8a8569]">Liquidation below</dt><dd className="font-mono text-amber-200">{liq ? `$${liq.toFixed(4)}` : "-"}</dd></div>
        </dl>
        <Link href="/dashboard/borrow" className="mt-6 inline-block rounded-xl bg-[#86E8B7] hover:bg-[#a2f2ca] px-5 py-3 text-sm font-semibold text-[#140708]">
          Take a loan
        </Link>
      </div>
    </section>
  );
}

const RULE: Record<string, string> = {
  Sapphire: "10 on-time repayments, over $1,000 repaid",
  Emerald: "50 on-time repayments, over $5,000 repaid",
  Diamond: "100 on-time repayments, over $10,000 repaid",
};

/** Five tiers from the tier registry seed; the three lower-collateral tiers need on-chain history. */
export function TierLadderV3() {
  return (
    <section aria-labelledby="tiers-title">
      <p className={KICKER}>Earn your rate</p>
      <h2 id="tiers-title" className={`mt-3 ${H2}`}>
        Repay on time, lock less XLM.
      </h2>
      <p className="mt-4 max-w-2xl text-[15px] leading-relaxed text-[#b5b08f]">
        Every loan needs a valid passport. New borrowers start at 150% or 130% collateral. The shared credit
        controller records each on-time repayment; enough of them unlock lower collateral, with the vault&apos;s cover
        tranche reserving the gap. One late payment, default or liquidation closes the lower tiers.
      </p>
      <ol className="mt-8 grid gap-3 sm:grid-cols-5">
        {TIERS.map((t) => {
          const open = t.terms.minCount === 0n;
          return (
            <li key={t.id} className={open ? "rounded-xl border border-[#86E8B7]/40 bg-[#86E8B7]/[0.05] p-4" : "rounded-xl border border-dashed border-[#4D1212] p-4"}>
              <div className={`flex items-center gap-1.5 text-sm font-semibold ${open ? "text-[#DCD8B1]" : "text-[#b5b08f]"}`}>
                {!open && <Lock aria-hidden="true" className="h-3.5 w-3.5" />} {t.name}
              </div>
              <div className={`mt-2 font-display text-3xl font-bold tabular-nums ${open ? "text-[#86E8B7]" : "text-[#DCD8B1]"}`}>
                {pct(t.terms.collateralBps)}%
              </div>
              <p className="mt-2 text-xs text-[#b5b08f]">
                {open ? "Open to new borrowers." : `${RULE[t.name]}.`} {pct(t.terms.aprBps)}% APR
                {t.terms.guaranteeAprBps > 0n ? ` + ${pct(t.terms.guaranteeAprBps)}% cover` : ""}. Liquidation below {pct(t.terms.maintenanceBps)}%.
              </p>
              <p className={`mt-2 font-mono text-[10px] uppercase tracking-[0.12em] ${open ? "text-[#86E8B7]" : "text-[#8a8569]"}`}>
                {open ? "Open" : "Needs history"}
              </p>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

interface Check {
  label: string;
  detail: string;
  ok: boolean | null;
}

/** Vault and market balances read from the chain on page load. */
export function SolvencyCheckV3() {
  const { manifest } = useAppContext();
  const [checks, setChecks] = useState<Check[]>([]);

  useEffect(() => {
    if (!hasV3(manifest)) return;
    let cancelled = false;
    (async () => {
      const out: Check[] = await Promise.all(
        V3_ASSETS.map(async (a): Promise<Check[]> => {
          try {
            const [cfg, state, locked] = await Promise.all([
              marketClient(manifest, a).get_config().then((r) => r.result.unwrap()),
              vaultClient(manifest, a).get_state().then((r) => r.result),
              marketClient(manifest, a).locked_xlm().then((r) => r.result),
            ]);
            const vaultId = manifest.contracts[a.vault].contractId;
            const marketId = manifest.contracts[a.market].contractId;
            const [cash, xlm] = await Promise.all([sacBalance(manifest, cfg.debt, vaultId), sacBalance(manifest, cfg.xlm, marketId)]);
            const owed = state.senior_cash + state.junior_cash;
            return [
              {
                label: `${a.symbol} vault holds the cash it reports`,
                detail: `${cash === null ? "?" : formatUnits(cash, 7, 2)} held ≥ ${formatUnits(owed, 7, 2)} senior + cover cash`,
                ok: cash === null ? null : cash >= owed,
              },
              {
                label: `${a.symbol} market holds all locked XLM`,
                detail: `${xlm === null ? "?" : formatUnits(xlm, 7, 0)} held ≥ ${formatUnits(locked, 7, 0)} locked`,
                ok: xlm === null ? null : xlm >= locked,
              },
            ];
          } catch {
            return [{ label: `${a.symbol} vault and market`, detail: "Unavailable", ok: null }];
          }
        })
      ).then((rows) => rows.flat());
      try {
        const ev = await fetch("/deployments/v3-evidence.json").then((r) => (r.ok ? r.json() : null));
        if (ev?.verifierRejects?.returned === false) {
          out.push({ label: "Mutated proof rejected on the ledger", detail: `V3 verifier returned false, tx ${String(ev.verifierRejects.txHash).slice(0, 10)}...`, ok: true });
        }
      } catch {
        /* evidence file optional */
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
        Read from Stellar Testnet when this page opened. Each vault must hold the cash its two tranches report,
        each market must hold every XLM it has locked, and the verifier must refuse a tampered proof.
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
