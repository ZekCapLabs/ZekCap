"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useAppContext } from "@/components/WalletContext";
import { LoanActions, STATE_LABEL, TxNotice, loanDue } from "@/components/v3/LoanActions";
import {
  LoanState,
  TIERS,
  assetBySlug,
  assetIssuer,
  explainV3Error,
  explorerContract,
  fetchBalances,
  fmtDate,
  formatUnits,
  formatUsd,
  hasV3,
  marketClient,
  parseUnits,
  type WalletBalances,
} from "@/lib/v3";
import type { LoanRow } from "@/lib/v3-account";

export default function LoanPage() {
  const params = useParams<{ id: string }>();
  const { manifest, wallet } = useAppContext();
  const [row, setRow] = useState<LoanRow | null>(null);
  const [recovery, setRecovery] = useState<{ owed: bigint; paid: bigint } | null>(null);
  const [balances, setBalances] = useState<WalletBalances | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ text: string; txHash: string } | null>(null);
  const [payInput, setPayInput] = useState("");
  const [paying, setPaying] = useState(false);

  const raw = decodeURIComponent(params.id ?? "");
  const dash = raw.lastIndexOf("-");
  const asset = dash > 0 ? assetBySlug(raw.slice(0, dash)) : null;
  const loanId = dash > 0 && /^\d+$/.test(raw.slice(dash + 1)) ? BigInt(raw.slice(dash + 1)) : null;

  const load = useCallback(async () => {
    if (!hasV3(manifest) || !asset || loanId === null) return;
    try {
      const m = marketClient(manifest, asset);
      const r = (await m.get_loan({ loan_id: loanId })).result;
      if (!r.isOk()) throw new Error(explainV3Error(r.unwrapErr?.() ?? "Loan not found"));
      const loan = r.unwrap();
      const h = loan.state === LoanState.Active || loan.state === LoanState.Liquidating ? (await m.health({ loan_id: loanId })).result : null;
      setRow({ asset, loan, health: h && h.isOk() ? h.unwrap() : null });
      const rc = (await m.get_recovery({ loan_id: loanId })).result;
      setRecovery(rc ? { owed: rc.owed, paid: rc.paid } : null);
      if (wallet) setBalances(await fetchBalances(wallet.address, assetIssuer(manifest)));
    } catch (e) {
      setErr(explainV3Error(e));
    }
  }, [manifest, asset, loanId, wallet]);

  useEffect(() => {
    load();
  }, [load]);

  const payShortfall = async () => {
    if (!hasV3(manifest) || !wallet || !asset || loanId === null || !recovery) return;
    setPaying(true);
    setErr(null);
    try {
      const amount = payInput ? parseUnits(payInput, 7) : recovery.owed;
      if (amount <= 0n || amount > recovery.owed) throw new Error(`Enter an amount up to ${formatUnits(recovery.owed, 7, 7)}`);
      const tx = await marketClient(manifest, asset, wallet.address).resolve_default({ payer: wallet.address, loan_id: loanId, amount });
      if (tx.simulation && "error" in tx.simulation) throw new Error(String(tx.simulation.error));
      const sent = await tx.signAndSend();
      setMsg({ text: `Paid ${formatUnits(amount)} ${asset.symbol} against the shortfall`, txHash: sent.sendTransactionResponse?.hash ?? "" });
      setPayInput("");
      await load();
    } catch (e) {
      setErr(explainV3Error(e));
    } finally {
      setPaying(false);
    }
  };

  if (!asset || loanId === null) {
    return <p className="text-sm text-[#b5b08f]">Unknown loan. Links look like /dashboard/loans/tusdc-1.</p>;
  }
  const loan = row?.loan;
  const mine = loan && wallet && loan.borrower === wallet.address;
  const open = loan && (loan.state === LoanState.Active || loan.state === LoanState.Liquidating);

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <Link href="/dashboard" className="text-sm text-[#86E8B7] underline underline-offset-4">Back to dashboard</Link>
      <header>
        <p className="font-mono text-xs uppercase tracking-[0.12em] text-[#86E8B7]">{asset.symbol} loan #{loanId.toString()}</p>
        <h1 className="mt-2 font-display text-3xl font-semibold text-[#DCD8B1]">
          {loan ? `${formatUnits(loan.principal)} ${asset.symbol}` : "Loading..."}
        </h1>
        {loan && <p className="mt-1 text-sm text-[#b5b08f]">{STATE_LABEL[loan.state]} · {TIERS[loan.tier_id]?.name} tier · policy v{loan.policy_version}</p>}
      </header>
      {err && <p role="alert" className="text-sm text-rose-300">{err}</p>}
      <TxNotice msg={msg} />

      {loan && (
        <dl className="grid gap-x-8 gap-y-3 rounded-2xl border border-[#4D1212] p-5 text-sm sm:grid-cols-2">
          <R k="Principal" v={`${formatUnits(loan.principal)} ${asset.symbol}`} />
          <R k="Received after reserve" v={`${formatUnits(loan.net_received)} ${asset.symbol}`} />
          <R k="Interest (fixed)" v={`${formatUnits(loan.interest)} ${asset.symbol}`} />
          <R k="Cover premium" v={`${formatUnits(loan.premium)} ${asset.symbol}`} />
          <R k="Reserve" v={`${formatUnits(loan.reserve)} ${asset.symbol}`} />
          <R k="Total to repay" v={`${formatUnits(row ? loanDue(row) : 0n)} ${asset.symbol}`} />
          <R k="Locked XLM" v={formatUnits(loan.locked_xlm)} />
          <R k="Collateral / maintenance" v={`${loan.collateral_bps / 100}% / ${loan.maintenance_bps / 100}%`} />
          <R k="Booked value at opening" v={formatUsd(loan.booked_usd)} />
          <R k="Opened" v={fmtDate(loan.opened_at)} />
          <R k="Due" v={fmtDate(loan.due_at)} />
          {row?.health && <R k="Health now" v={`${(Number(row.health.health_bps) / 100).toFixed(1)}%${row.health.liquidatable ? " (liquidatable)" : ""}${row.health.overdue ? " (overdue)" : ""}`} />}
          {loan.settled_at > 0n && <R k="Closed" v={fmtDate(loan.settled_at)} />}
          {recovery && <R k="Shortfall after sale" v={`${formatUnits(recovery.owed)} ${asset.symbol} still owed, ${formatUnits(recovery.paid)} paid`} />}
        </dl>
      )}

      {open && mine && manifest && row && (
        <section className="rounded-2xl border border-[#4D1212] p-5">
          <LoanActions
            manifest={manifest}
            wallet={wallet!.address}
            row={row}
            balances={balances}
            onDone={async (m) => {
              setMsg(m);
              await load();
            }}
          />
        </section>
      )}
      {recovery && recovery.owed > 0n && wallet && manifest && (
        <section className="rounded-2xl border border-amber-400/40 p-5 space-y-3">
          <h2 className="font-display text-lg font-semibold text-[#DCD8B1]">Pay the shortfall</h2>
          <p className="text-xs text-[#b5b08f]">
            The sale of the XLM did not cover this loan. Until the shortfall is paid, the passport cannot open new loans (unresolved
            default). Anyone can pay; partial payments count.
          </p>
          <div className="flex gap-2">
            <input
              value={payInput}
              onChange={(e) => setPayInput(e.target.value)}
              inputMode="decimal"
              aria-label={`Amount in ${asset.symbol}`}
              placeholder={formatUnits(recovery.owed, 7, 7).replace(/,/g, "")}
              className="flex-1 rounded-lg border border-[#4D1212] bg-[#140708] px-3 py-2 font-mono text-[#DCD8B1]"
            />
            <button onClick={payShortfall} disabled={paying} className="rounded-lg bg-[#86E8B7] px-4 py-2 text-sm font-semibold text-[#140708] disabled:opacity-40">
              {paying ? "Waiting for signature..." : "Pay"}
            </button>
          </div>
        </section>
      )}
      {open && !mine && <p className="text-xs text-[#8a8569]">Only the borrower wallet can repay or add collateral from here.</p>}
      {manifest && (
        <a className="text-xs text-[#86E8B7] underline underline-offset-4" target="_blank" rel="noopener noreferrer" href={explorerContract(manifest.contracts[asset.market].contractId)}>
          Market contract on Stellar Expert
        </a>
      )}
    </div>
  );
}

function R({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex justify-between gap-4">
      <dt className="text-[#8a8569]">{k}</dt>
      <dd className="font-mono text-right text-[#DCD8B1]">{v}</dd>
    </div>
  );
}
