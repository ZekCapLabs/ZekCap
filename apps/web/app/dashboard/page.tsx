"use client";

import React, { useMemo, useState } from "react";
import { SurplusClaims } from "@/components/v3/SurplusClaims";
import Link from "next/link";
import { AlertTriangle, ArrowRight, Wallet } from "lucide-react";
import { useAppContext } from "@/components/WalletContext";
import { LoanActions, STATE_LABEL, TxNotice, loanDue } from "@/components/v3/LoanActions";
import { usePassportV3 } from "@/lib/passport-v3";
import { isOpen, useV3Account } from "@/lib/v3-account";
import { TIERS, fmtDate, formatUnits, formatUsd, hasV3, tierGates, V3_ASSETS } from "@/lib/v3";

export default function DashboardPage() {
  const { manifest, wallet, walletBusy, connectWallet, ledgerTimestampSec } = useAppContext();
  const passport = usePassportV3();
  const account = useV3Account(manifest, wallet?.address ?? null, passport);
  const [msg, setMsg] = useState<{ text: string; txHash: string } | null>(null);

  const open = account.loans.filter((r) => isOpen(r.loan));
  const gates = useMemo(() => tierGates(account.history), [account.history]);
  const best = [...gates].reverse().find((g) => g.unlocked);
  const nextDue = open.length ? open.reduce((a, b) => (a.loan.due_at < b.loan.due_at ? a : b)) : null;
  const lockedXlm = open.reduce((s, r) => s + r.loan.locked_xlm, 0n);
  const alerts = open.filter((r) => r.health && (r.health.liquidatable || r.health.overdue));
  const allowance = passport ? BigInt(passport.envelope.attributes.allowance) : null;

  if (!wallet) {
    return (
      <div data-tour="dashboard-stats" className="max-w-xl mx-auto space-y-5 text-center rounded-2xl border border-line bg-card p-8">
        <h1 className="font-display text-3xl font-semibold text-ink">Dashboard</h1>
        <p className="text-sm text-ink-2">Connect a Varial wallet on Stellar Testnet to see your credit tier, shared USD limit, and open loans.</p>
        <button onClick={connectWallet} disabled={walletBusy} className="rounded-lg bg-brand px-5 py-3 text-sm font-semibold text-brand-ink inline-flex items-center gap-2">
          <Wallet aria-hidden="true" className="h-4 w-4" /> Connect Varial
        </button>
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto space-y-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="font-mono text-xs uppercase tracking-[0.12em] text-brand">Dashboard</p>
          <h1 className="mt-2 font-display text-3xl font-semibold text-ink">Your loans</h1>
          <p className="mt-1 font-mono text-xs text-muted">{wallet.address}</p>
        </div>
        <Link href="/dashboard/borrow" className="rounded-lg bg-brand px-5 py-3 text-sm font-semibold text-brand-ink inline-flex items-center gap-2">
          Borrow <ArrowRight aria-hidden="true" className="h-4 w-4" />
        </Link>
      </header>

      {!hasV3(manifest) && <p className="text-sm text-ink-2">V3 markets are not in this deployment.</p>}
      {account.error && <p role="alert" className="text-sm text-danger">Could not read the chain: {account.error}</p>}
      <TxNotice msg={msg} />

      <SurplusClaims />

      {alerts.length > 0 && (
        <div role="alert" className="flex gap-2 rounded-lg border border-warn-line bg-warn-bg p-3 text-sm text-warn">
          <AlertTriangle aria-hidden="true" className="h-4 w-4 shrink-0 mt-0.5" />
          {alerts.length} loan{alerts.length > 1 ? "s need" : " needs"} attention: past due or below the maintenance level.
        </div>
      )}

      {!passport && (
        <div className="rounded-xl border border-line-strong p-5 text-sm text-ink-2">
          No passport loaded. You can still repay and manage open loans. To borrow,{" "}
          <Link href="/onboarding?next=/dashboard/borrow" className="text-brand underline underline-offset-4">import a schema 3 passport</Link>.
        </div>
      )}

      <section data-tour="dashboard-stats" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Tier unlocked by history" value={best ? best.tier.name : "-"} hint={passport ? undefined : "needs a passport"} />
        <Stat label="Open loans" value={`${open.length} / 8`} />
        <Stat
          label="Credit used (booked USD)"
          value={account.riskUsd !== null && allowance !== null ? `${formatUsd(account.riskUsd, 0)} / ${formatUsd(allowance, 0)}` : "-"}
        />
        <Stat label="Locked XLM" value={formatUnits(lockedXlm)} />
        <Stat label="Next due" value={nextDue ? fmtDate(nextDue.loan.due_at) : "-"} hint={nextDue ? `${nextDue.asset.symbol} #${nextDue.loan.id}` : undefined} />
        {V3_ASSETS.map((a) => {
          const sum = open.filter((r) => r.asset.key === a.key).reduce((s, r) => s + r.loan.principal, 0n);
          return <Stat key={a.key} label={`Borrowed ${a.symbol}`} value={formatUnits(sum)} />;
        })}
      </section>

      <section aria-labelledby="open-title" className="space-y-3">
        <h2 id="open-title" className="font-display text-xl font-semibold text-ink">Open loans</h2>
        {account.loading && open.length === 0 ? (
          <p className="text-sm text-muted">Reading four markets...</p>
        ) : open.length === 0 ? (
          <p className="text-sm text-muted">No open V3 loans for this wallet.</p>
        ) : (
          <ul className="space-y-3">
            {open.map((r) => (
              <li key={`${r.asset.key}-${r.loan.id}`} className="rounded-xl border border-line-strong p-4 sm:p-5 space-y-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="text-ink">
                    {r.asset.symbol} #{r.loan.id.toString()} · {TIERS[r.loan.tier_id]?.name} · {formatUnits(r.loan.principal)} {r.asset.symbol}
                    <span className="ml-2 rounded border border-line-strong px-1.5 py-0.5 text-[10px] uppercase text-muted">test token</span>
                  </span>
                  <span className={`font-mono text-sm ${r.health && r.health.health_bps < BigInt(r.health.maintenance_bps + 1000) ? "text-warn" : "text-brand"}`}>
                    {STATE_LABEL[r.loan.state]} · health {r.health ? `${(Number(r.health.health_bps) / 100).toFixed(1)}%` : "unavailable"}
                  </span>
                </div>
                <p className="text-xs text-muted">
                  Due {fmtDate(r.loan.due_at)} ({Math.max(0, Math.ceil((Number(r.loan.due_at) - ledgerTimestampSec) / 86400))} days) · total {formatUnits(loanDue(r))} {r.asset.symbol}
                </p>
                {manifest && (
                  <LoanActions
                    manifest={manifest}
                    wallet={wallet.address}
                    row={r}
                    balances={account.balances}
                    compact
                    onDone={async (m) => {
                      setMsg(m);
                      await account.refresh();
                    }}
                  />
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="flex flex-wrap gap-4 text-sm">
        <Link href="/dashboard/history" className="text-brand underline underline-offset-4">Closed loans and repayment history</Link>
        <Link href="/profile" className="text-brand underline underline-offset-4">Passport and tier progress</Link>
        <Link href="/vaults" className="text-brand underline underline-offset-4">Fund a vault</Link>
      </div>
    </div>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-xl border border-line-strong p-4">
      <div className="text-xs text-muted">{label}</div>
      <div className="mt-1 font-mono text-lg text-ink">{value}</div>
      {hint && <div className="text-xs text-muted">{hint}</div>}
    </div>
  );
}
