"use client";

import React, { useState } from "react";
import Link from "next/link";
import type { DeploymentManifest } from "@/lib/manifest";
import type { LoanRow } from "@/lib/v3-account";
import {
  LoanState,
  UNIT,
  explainV3Error,
  explorerTx,
  fmtDate,
  formatUnits,
  formatUsd,
  liquidationXlmPrice,
  marketClient,
  parseUnits,
  setupAsset,
  type WalletBalances,
} from "@/lib/v3";

export const STATE_LABEL: Record<number, string> = {
  [LoanState.Active]: "Active",
  [LoanState.Liquidating]: "Liquidation started",
  [LoanState.Repaid]: "Repaid",
  [LoanState.Defaulted]: "Defaulted",
  [LoanState.Liquidated]: "Collateral sold",
};

export function loanDue(r: LoanRow) {
  return r.loan.principal + r.loan.interest + r.loan.premium;
}

/** Repay and add collateral for one open loan. Repayment never needs a new proof. */
export function LoanActions({
  manifest,
  wallet,
  row,
  balances,
  onDone,
  compact,
}: {
  manifest: DeploymentManifest;
  wallet: string;
  row: LoanRow;
  balances: WalletBalances | null;
  onDone: (msg: { text: string; txHash: string }) => Promise<void> | void;
  compact?: boolean;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [topUp, setTopUp] = useState("");
  const { loan, asset, health } = row;
  const due = loanDue(row);
  const held = balances?.assets[asset.key];
  const short = held && held.balance < due ? due - held.balance : 0n;
  const liq = health ? liquidationXlmPrice(due, (health.total_due_usd * 10n ** 7n) / (due === 0n ? 1n : due), loan.locked_xlm, health.maintenance_bps) : null;

  const run = async (label: string, f: () => Promise<{ text: string; txHash: string }>) => {
    setBusy(label);
    setErr(null);
    try {
      await onDone(await f());
    } catch (e) {
      setErr(explainV3Error(e));
    } finally {
      setBusy(null);
    }
  };

  const repay = () =>
    run("repay", async () => {
      const tx = await marketClient(manifest, asset, wallet).repay({ payer: wallet, loan_id: loan.id });
      if (tx.simulation && "error" in tx.simulation) throw new Error(String(tx.simulation.error));
      const sent = await tx.signAndSend();
      sent.result.unwrap();
      return { text: `Repaid ${formatUnits(due)} ${asset.symbol}. ${formatUnits(loan.locked_xlm)} XLM is back in your wallet`, txHash: sent.sendTransactionResponse?.hash ?? "" };
    });

  const buy = () =>
    run("buy", async () => {
      const hash = await setupAsset(manifest, asset, wallet, short + UNIT / 100n, held?.trustline ?? false);
      return { text: `Bought ${formatUnits(short)} ${asset.symbol} with test XLM`, txHash: hash };
    });

  const add = () =>
    run("add", async () => {
      const amount = parseUnits(topUp, 7);
      const tx = await marketClient(manifest, asset, wallet).add_collateral({ loan_id: loan.id, amount });
      if (tx.simulation && "error" in tx.simulation) throw new Error(String(tx.simulation.error));
      const sent = await tx.signAndSend();
      sent.result.unwrap();
      setTopUp("");
      return { text: `Added ${formatUnits(amount)} XLM to loan #${loan.id}`, txHash: sent.sendTransactionResponse?.hash ?? "" };
    });

  return (
    <div className="space-y-3">
      {!compact && (
        <dl className="grid gap-2 text-xs sm:grid-cols-4">
          <div><dt className="text-[#8a8569]">Locked</dt><dd className="font-mono text-[#DCD8B1]">{formatUnits(loan.locked_xlm)} XLM</dd></div>
          <div><dt className="text-[#8a8569]">To repay</dt><dd className="font-mono text-[#DCD8B1]">{formatUnits(due)} {asset.symbol}</dd></div>
          <div><dt className="text-[#8a8569]">Due</dt><dd className="font-mono text-[#DCD8B1]">{fmtDate(loan.due_at)}</dd></div>
          <div><dt className="text-[#8a8569]">Liquidation if XLM below</dt><dd className="font-mono text-amber-200">{liq ? `$${liq.toFixed(4)}` : "-"}</dd></div>
        </dl>
      )}
      {health && (health.liquidatable || health.overdue) && (
        <p className="text-xs text-amber-200">
          {health.overdue ? "This loan is past due. Repay now; until then no new loan can open." : "Collateral is below the maintenance level. Add XLM or repay before someone starts a liquidation."}
        </p>
      )}
      {loan.state === LoanState.Liquidating && (
        <p className="text-xs text-amber-200">A liquidation was started. You can still repay or add collateral during the cure window.</p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {held && !held.trustline ? (
          <button onClick={buy} disabled={busy !== null} className="rounded-lg border border-[#86E8B7]/60 px-4 py-2 text-sm text-[#86E8B7]">
            {busy === "buy" ? "Waiting..." : `Add ${asset.symbol} trustline and buy ${formatUnits(due)}`}
          </button>
        ) : short > 0n ? (
          <button onClick={buy} disabled={busy !== null} className="rounded-lg border border-[#86E8B7]/60 px-4 py-2 text-sm text-[#86E8B7]">
            {busy === "buy" ? "Waiting..." : `Buy ${formatUnits(short)} ${asset.symbol} with test XLM`}
          </button>
        ) : (
          <button onClick={repay} disabled={busy !== null} className="rounded-lg bg-[#86E8B7] px-4 py-2 text-sm font-semibold text-[#140708]">
            {busy === "repay" ? "Simulating, then waiting for signature..." : `Repay ${formatUnits(due)} ${asset.symbol}`}
          </button>
        )}
        <input
          aria-label="XLM to add"
          placeholder="XLM to add"
          inputMode="decimal"
          value={topUp}
          onChange={(e) => setTopUp(e.target.value)}
          className="w-32 rounded-lg border border-[#4D1212] bg-[#140708] px-3 py-2 font-mono text-sm text-[#DCD8B1]"
        />
        <button onClick={add} disabled={busy !== null || !topUp} className="rounded-lg border border-[#4D1212] px-4 py-2 text-sm text-[#DCD8B1] disabled:opacity-40">
          {busy === "add" ? "Waiting..." : "Add collateral"}
        </button>
        {compact && (
          <Link href={`/dashboard/loans/${asset.slug}-${loan.id}`} className="text-sm text-[#86E8B7] underline underline-offset-4">
            Details
          </Link>
        )}
      </div>
      {health && <p className="text-xs text-[#8a8569]">Collateral worth {formatUsd(health.collateral_usd)} against {formatUsd(health.total_due_usd)} owed.</p>}
      {err && <p role="alert" className="text-xs text-rose-300">{err}</p>}
    </div>
  );
}

export function TxNotice({ msg }: { msg: { text: string; txHash: string } | null }) {
  if (!msg) return null;
  return (
    <div className="rounded-xl border border-[#86E8B7]/35 bg-[#86E8B7]/[0.08] p-4 text-sm text-[#DCD8B1]">
      {msg.text}.{" "}
      {msg.txHash && (
        <a className="text-[#86E8B7] underline underline-offset-4" target="_blank" rel="noopener noreferrer" href={explorerTx(msg.txHash)}>
          View transaction
        </a>
      )}
    </div>
  );
}
