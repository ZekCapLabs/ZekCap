"use client";

import React, { useState } from "react";
import type { DeploymentManifest } from "@/lib/manifest";
import type { LoanRow } from "@/lib/v3-account";
import {
  LoanState,
  UNIT,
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
import { useTxFlow, type TxReceiptData } from "./TxModals";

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
  const flow = useTxFlow();
  const { loan, asset, health } = row;
  const due = loanDue(row);
  const held = balances?.assets[asset.key];
  const short = held && held.balance < due ? due - held.balance : 0n;
  const liq = health ? liquidationXlmPrice(due, (health.total_due_usd * 10n ** 7n) / (due === 0n ? 1n : due), loan.locked_xlm, health.maintenance_bps) : null;

  const runAction = async (
    label: string,
    title: string,
    summary: { label: string; value: React.ReactNode }[],
    steps: string[],
    f: (advance: (stepIdx: number, status?: string) => void) => Promise<{ text: string; receipt: TxReceiptData }>
  ) => {
    setBusy(label);
    setErr(null);
    try {
      await flow.run({
        title,
        summary,
        steps,
        execute: async (advance) => {
          const { text, receipt } = await f(advance);
          await onDone({ text, txHash: receipt.txHash });
          return receipt;
        },
      });
    } finally {
      setBusy(null);
    }
  };

  const repay = () =>
    runAction(
      "repay",
      `Repaying ${asset.symbol} loan #${loan.id.toString()}`,
      [
        { label: "Loan account", value: `${asset.symbol} #${loan.id.toString()}` },
        { label: "Total repayment", value: `${formatUnits(due)} ${asset.symbol}` },
        { label: "Collateral unlocked", value: `${formatUnits(loan.locked_xlm)} XLM` },
      ],
      [
        "Simulate repayment with market contract",
        "Sign repayment in wallet",
        "Confirm repayment & unlock XLM on Stellar",
      ],
      async (advance) => {
        const tx = await marketClient(manifest, asset, wallet).repay({ payer: wallet, loan_id: loan.id });
        if (tx.simulation && "error" in tx.simulation) throw new Error(String(tx.simulation.error));
        advance(1, "Waiting for wallet signature…");
        const sent = await tx.signAndSend();
        sent.result.unwrap();
        advance(2, "Confirming settlement on Stellar Testnet…");
        const txHash = extractSentTxHash(sent, tx);
        recordLoanTx(wallet, loanSlugKey(asset.slug, loan.id), "repay", txHash);
        const text = `Repaid ${formatUnits(due)} ${asset.symbol}. ${formatUnits(loan.locked_xlm)} XLM is back in your wallet`;
        return {
          text,
          receipt: {
            title: `Repayment receipt · #${loan.id.toString()}`,
            serial: `STELLAR TESTNET · ${asset.symbol} REPAYMENT`,
            headline: `Repaid ${formatUnits(due)} ${asset.symbol}`,
            rows: [
              { label: "Loan account", value: `${asset.symbol} #${loan.id.toString()}` },
              { label: "Principal repaid", value: `${formatUnits(loan.principal)} ${asset.symbol}` },
              { label: "Interest & cover", value: `${formatUnits(loan.interest + loan.premium)} ${asset.symbol}` },
              { label: "Collateral returned", value: `${formatUnits(loan.locked_xlm)} XLM` },
            ],
            txHash,
            recordedAt: new Date().toLocaleString(),
            note: "Loan closed on-chain and locked XLM collateral returned to your wallet.",
            completedTitle: "Repayment transaction complete",
            completedSteps: [
              "Repayment simulated against market contract",
              "Signed in wallet & submitted to Stellar",
              `Settled & unlocked ${formatUnits(loan.locked_xlm)} XLM`,
            ],
            toastText: text,
            primaryHref: "/dashboard/history",
            primaryLabel: "View Activity",
          },
        };
      }
    );

  const buy = () =>
    runAction(
      "buy",
      held && !held.trustline ? `Adding ${asset.symbol} trustline & buying` : `Buying ${asset.symbol} test asset`,
      [
        { label: "Asset", value: asset.symbol },
        { label: "Target amount", value: `${formatUnits(short)} ${asset.symbol}` },
      ],
      [
        "Prepare test DEX order & trustline transaction",
        "Sign in wallet",
        "Confirm balance update on Stellar",
      ],
      async (advance) => {
        advance(1, "Waiting for wallet signature…");
        const hash = await setupAsset(manifest, asset, wallet, short + UNIT / 100n, held?.trustline ?? false);
        advance(2, "Confirming asset delivery on Stellar…");
        const text = `Bought ${formatUnits(short)} ${asset.symbol} with test XLM`;
        return {
          text,
          receipt: {
            title: `${asset.symbol} purchase receipt`,
            serial: `STELLAR TESTNET · DEX / ${asset.symbol}`,
            headline: `Received ≈ ${formatUnits(short)} ${asset.symbol}`,
            rows: [
              { label: "Asset", value: asset.symbol },
              { label: "Trustline", value: "Enabled" },
            ],
            txHash: hash,
            recordedAt: new Date().toLocaleString(),
            note: "Funded wallet balance for repayment using test XLM.",
            completedTitle: "Asset purchase complete",
            completedSteps: [
              "Built Stellar order transaction",
              "Signed in wallet & confirmed",
            ],
            toastText: text,
          },
        };
      }
    );

  const add = () =>
    runAction(
      "add",
      `Adding collateral to #${loan.id.toString()}`,
      [
        { label: "Loan account", value: `${asset.symbol} #${loan.id.toString()}` },
        { label: "XLM to add", value: `${topUp || "0"} XLM` },
      ],
      [
        "Simulate collateral top-up",
        "Sign in wallet",
        "Update collateral lock on Stellar",
      ],
      async (advance) => {
        const amount = parseUnits(topUp, 7);
        const tx = await marketClient(manifest, asset, wallet).add_collateral({ loan_id: loan.id, amount });
        if (tx.simulation && "error" in tx.simulation) throw new Error(String(tx.simulation.error));
        advance(1, "Waiting for wallet signature…");
        const sent = await tx.signAndSend();
        sent.result.unwrap();
        advance(2, "Updating position health…");
        const txHash = extractSentTxHash(sent, tx);
        recordLoanTx(wallet, loanSlugKey(asset.slug, loan.id), "add_collateral", txHash);
        setTopUp("");
        const text = `Added ${formatUnits(amount)} XLM to loan #${loan.id}`;
        return {
          text,
          receipt: {
            title: `Collateral top-up receipt`,
            serial: `STELLAR TESTNET · COLLATERAL #${loan.id.toString()}`,
            headline: `Added ${formatUnits(amount)} XLM`,
            rows: [
              { label: "Loan account", value: `${asset.symbol} #${loan.id.toString()}` },
              { label: "XLM added", value: `${formatUnits(amount)} XLM` },
              { label: "New locked total", value: `${formatUnits(loan.locked_xlm + amount)} XLM` },
            ],
            txHash,
            recordedAt: new Date().toLocaleString(),
            note: "Additional collateral locked cleanly in the market contract.",
            completedTitle: "Collateral top-up complete",
            completedSteps: [
              "Top-up simulated with market contract",
              "Signed in wallet & locked on-chain",
            ],
            toastText: text,
          },
        };
      }
    );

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
