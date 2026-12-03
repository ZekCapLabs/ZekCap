"use client";

import React from "react";
import Link from "next/link";
import { useAppContext } from "@/components/WalletContext";
import { STATE_LABEL } from "@/components/v3/LoanActions";
import { usePassportV3 } from "@/lib/passport-v3";
import { isOpen, useV3Account } from "@/lib/v3-account";
import { TIERS, fmtDate, formatUnits, formatUsd } from "@/lib/v3";

export default function HistoryPage() {
  const { manifest, wallet } = useAppContext();
  const passport = usePassportV3();
  const account = useV3Account(manifest, wallet?.address ?? null, passport);
  const closed = account.loans.filter((r) => !isOpen(r.loan));
  const h = account.history;

  return (
    <div className="max-w-5xl mx-auto space-y-8">
      <header>
        <p className="font-mono text-xs uppercase tracking-[0.12em] text-[#86E8B7]">History</p>
        <h1 className="mt-2 font-display text-3xl font-semibold text-[#DCD8B1]">Closed loans and repayment record</h1>
        <p className="mt-2 text-sm text-[#b5b08f]">
          Loans are read from the four market contracts; the record below is the controller&apos;s ledger for your
          passport. Nothing here can be edited.
        </p>
      </header>
      {!wallet && <p className="text-sm text-[#b5b08f]">Connect a wallet to see its loans.</p>}
      {account.error && <p role="alert" className="text-sm text-rose-300">{account.error}</p>}

      {h ? (
        <section className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
          <S k="Qualifying principal repaid" v={formatUsd(h.qualified_principal_usd, 0)} />
          <S k="Qualifying loans" v={String(h.qualifying_count)} />
          <S k="Lifetime repaid" v={formatUsd(h.lifetime_repaid_usd, 0)} />
          <S k="Loans closed" v={String(h.total_closed)} />
          <S k="Late / defaults / liquidations" v={`${h.late_count} / ${h.default_count} / ${h.liquidation_count}`} />
        </section>
      ) : (
        wallet && (
          <p className="text-sm text-[#8a8569]">
            Load your passport on the <Link className="text-[#86E8B7] underline" href="/profile">profile</Link> page to see its record.
          </p>
        )
      )}
      <p className="text-xs text-[#8a8569]">
        A loan counts toward tiers when it is at least $100, runs at least 7 days, stays open at least 7 days and is
        repaid on time. Only one counting loan per asset can be open at a time. Lifetime totals include loans that do
        not count.
      </p>

      <section className="space-y-3">
        <h2 className="font-display text-xl font-semibold text-[#DCD8B1]">Closed loans</h2>
        {closed.length === 0 ? (
          <p className="text-sm text-[#8a8569]">{account.loading ? "Reading..." : "No closed V3 loans for this wallet."}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs text-[#8a8569]">
                <tr>
                  <th className="py-2 pr-4 font-normal">Loan</th>
                  <th className="py-2 pr-4 font-normal">Tier</th>
                  <th className="py-2 pr-4 font-normal">Principal</th>
                  <th className="py-2 pr-4 font-normal">Opened</th>
                  <th className="py-2 pr-4 font-normal">Due</th>
                  <th className="py-2 pr-4 font-normal">Closed</th>
                  <th className="py-2 font-normal">Outcome</th>
                </tr>
              </thead>
              <tbody className="font-mono text-[#DCD8B1]">
                {closed.map((r) => (
                  <tr key={`${r.asset.key}-${r.loan.id}`} className="border-t border-[#4D1212]">
                    <td className="py-2 pr-4">
                      <Link className="text-[#86E8B7] underline" href={`/dashboard/loans/${r.asset.slug}-${r.loan.id}`}>
                        {r.asset.symbol} #{r.loan.id.toString()}
                      </Link>
                    </td>
                    <td className="py-2 pr-4">{TIERS[r.loan.tier_id]?.name}</td>
                    <td className="py-2 pr-4">{formatUnits(r.loan.principal)}</td>
                    <td className="py-2 pr-4">{fmtDate(r.loan.opened_at)}</td>
                    <td className="py-2 pr-4">{fmtDate(r.loan.due_at)}</td>
                    <td className="py-2 pr-4">{r.loan.settled_at > 0n ? fmtDate(r.loan.settled_at) : "-"}</td>
                    <td className="py-2">
                      {STATE_LABEL[r.loan.state]}
                      {r.loan.settled_at > r.loan.due_at && r.loan.state === 2 ? " (late)" : ""}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

function S({ k, v }: { k: string; v: string }) {
  return (
    <div className="rounded-xl border border-[#4D1212] p-4">
      <div className="text-xs text-[#8a8569]">{k}</div>
      <div className="mt-1 font-mono text-lg text-[#DCD8B1]">{v}</div>
    </div>
  );
}
