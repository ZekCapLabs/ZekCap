"use client";

import React, { useState } from "react";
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
import { Icon, Notice } from "@/components/zui/ui";
import { shortenHash } from "@/lib/amounts";
import { extractSentTxHash, loanSlugKey, recordLoanTx, type LoanTxSummary } from "@/lib/v3-tx";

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
      const txHash = extractSentTxHash(sent, tx);
      recordLoanTx(wallet, loanSlugKey(asset.slug, loan.id), "repay", txHash);
      return {
        text: `Repaid ${formatUnits(due)} ${asset.symbol}. ${formatUnits(loan.locked_xlm)} XLM is back in your wallet`,
        txHash,
      };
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
      const txHash = extractSentTxHash(sent, tx);
      recordLoanTx(wallet, loanSlugKey(asset.slug, loan.id), "add_collateral", txHash);
      setTopUp("");
      return { text: `Added ${formatUnits(amount)} XLM to loan #${loan.id}`, txHash };
    });

  return (
    <div className="stack z-loan-actions">
      {!compact && (
        <div className="z-facts">
          <div>
            <small>Locked</small>
            <strong>{formatUnits(loan.locked_xlm)} XLM</strong>
          </div>
          <div>
            <small>To repay</small>
            <strong>
              {formatUnits(due)} {asset.symbol}
            </strong>
          </div>
          <div>
            <small>Due</small>
            <strong>{fmtDate(loan.due_at)}</strong>
          </div>
          <div>
            <small>Liquidation if XLM below</small>
            <strong className="amber">{liq ? `$${liq.toFixed(4)}` : "-"}</strong>
          </div>
        </div>
      )}
      {health && (health.liquidatable || health.overdue) && (
        <Notice tone="warning">
          {health.overdue
            ? "This loan is past due. Repay now; until then no new loan can open."
            : "Collateral is below the maintenance level. Add XLM or repay before someone starts a liquidation."}
        </Notice>
      )}
      {loan.state === LoanState.Liquidating && (
        <Notice tone="warning">A liquidation was started. You can still repay or add collateral during the cure window.</Notice>
      )}
      {held && !held.trustline ? (
        <button type="button" className="block" onClick={buy} disabled={busy !== null}>
          {busy === "buy" ? "Waiting for signature…" : `Add ${asset.symbol} trustline and buy ${formatUnits(due)}`}
        </button>
      ) : short > 0n ? (
        <button type="button" className="block" onClick={buy} disabled={busy !== null}>
          {busy === "buy" ? "Waiting for signature…" : `Buy ${formatUnits(short)} ${asset.symbol} with test XLM`}
        </button>
      ) : (
        <button type="button" className="primary block" onClick={repay} disabled={busy !== null}>
          {busy === "repay" ? "Simulating, then waiting for signature…" : `Repay ${formatUnits(due)} ${asset.symbol}`}
        </button>
      )}
      <div className="row">
        <input
          aria-label="XLM to add"
          placeholder="XLM to add"
          inputMode="decimal"
          value={topUp}
          onChange={(e) => setTopUp(e.target.value)}
        />
        <button type="button" onClick={add} disabled={busy !== null || !topUp}>
          {busy === "add" ? "Waiting…" : "Add collateral"}
        </button>
      </div>
      {health && (
        <small>
          Collateral worth {formatUsd(health.collateral_usd)} against {formatUsd(health.total_due_usd)} owed. Repayment never needs a new proof.
        </small>
      )}
      {err && <Notice tone="danger">{err}</Notice>}
    </div>
  );
}

export function TxNotice({ msg }: { msg: { text: string; txHash: string } | null }) {
  if (!msg) return null;
  return (
    <Notice tone="success">
      {msg.text}.{" "}
      {msg.txHash && (
        <a className="v13-link" target="_blank" rel="noopener noreferrer" href={explorerTx(msg.txHash)}>
          View transaction <Icon name="external" />
        </a>
      )}
    </Notice>
  );
}

export function LoanTxLinks({
  tx,
  compact = false,
  showHash = false,
}: {
  tx?: LoanTxSummary | null;
  compact?: boolean;
  showHash?: boolean;
}) {
  if (!tx) return null;
  const { repayTxHash, borrowTxHash, lastTxHash } = tx;
  if (!repayTxHash && !borrowTxHash && !lastTxHash) return null;

  const label = (full: string, short: string, hash: string) => {
    const base = compact ? short : full;
    return showHash ? `${base} (${shortenHash(hash)})` : base;
  };

  return (
    <span className="row wrap">
      {repayTxHash && (
        <a className="v13-link" target="_blank" rel="noopener noreferrer" href={explorerTx(repayTxHash)}>
          {label("Repay transaction", "Repay", repayTxHash)} <Icon name="external" />
        </a>
      )}
      {borrowTxHash && (
        <a className="v13-link" target="_blank" rel="noopener noreferrer" href={explorerTx(borrowTxHash)}>
          {label("Borrow transaction", "Borrow", borrowTxHash)} <Icon name="external" />
        </a>
      )}
      {!repayTxHash && !borrowTxHash && lastTxHash && (
        <a className="v13-link" target="_blank" rel="noopener noreferrer" href={explorerTx(lastTxHash)}>
          {label("View transaction", "View", lastTxHash)} <Icon name="external" />
        </a>
      )}
    </span>
  );
}
