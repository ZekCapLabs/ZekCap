"use client";

import React from "react";
import type { ProofV3Stage } from "@/lib/prove-v3";
import { TxProgressDialog, TxReceiptDialog, type TxReceiptData } from "./TxModals";

export interface LoanReceiptData {
  loanId: string;
  idNum: string;
  assetSymbol: string;
  tierName: string;
  netReceived: string;
  lockedXlm: string;
  totalDue: string;
  dueAt: string;
  txHash: string;
  recordedAt: string;
  provingTimeMs?: number;
}

export function BorrowProgressDialog({
  open,
  onClose,
  assetSymbol,
  principalText,
  lockedXlmText,
  tierName,
  days,
  totalDueText,
  stage,
  workerStage,
  busy,
  hasProof,
  provingTimeMs,
  err,
  onBorrow,
}: {
  open: boolean;
  onClose: () => void;
  assetSymbol: string;
  principalText: string;
  lockedXlmText: string;
  tierName: string;
  days: number;
  totalDueText: string;
  stage: string | null;
  workerStage: ProofV3Stage | null;
  busy: string | null;
  hasProof: boolean;
  provingTimeMs?: number;
  err: string | null;
  onBorrow: () => void;
}) {
  const active = stage !== null || busy !== null;

  let activeStep = 0;
  if (busy !== null) activeStep = 3;
  else if (hasProof) activeStep = 3;
  else if (workerStage === "self_verifying" || workerStage === "encoding") activeStep = 2;
  else if (workerStage === "proving") activeStep = 1;
  else activeStep = 0;

  const steps = [
    "Prepare private witness & verify circuit artifacts",
    "Generate BN254 Groth16 proof in Web Worker",
    "Verify zero-knowledge proof locally (18 public signals)",
    busy === "price"
      ? "Wait for fresh Reflector oracle price & wallet signature"
      : "Simulate transaction & sign in your wallet",
    "Confirm loan settlement on Stellar Testnet",
  ];

  const statusText =
    busy === "price"
      ? "Waiting for the next XLM price from Reflector…"
      : busy === "borrow"
        ? "Waiting for wallet signature and Stellar confirmation…"
        : stage ?? (hasProof ? `Proof verified locally in ${((provingTimeMs ?? 0) / 1000).toFixed(1)} s` : "Preparing");

  return (
    <TxProgressDialog
      id="borrow-progress-modal"
      open={open}
      title={hasProof && !busy ? "Proof ready to borrow" : "Processing zero-knowledge loan"}
      summary={[
        { label: "Borrowing", value: `${principalText} ${assetSymbol}` },
        { label: "Collateral to lock", value: `${lockedXlmText} XLM` },
        { label: "Collateral tier", value: tierName },
        { label: "Term", value: `${days} days` },
        { label: "Total due at term", value: `${totalDueText} ${assetSymbol}` },
      ]}
      steps={steps}
      activeStep={activeStep}
      statusText={statusText}
      statusBadge={active ? "In progress" : hasProof ? "Ready for signature" : "Stopped"}
      busy={active}
      error={err}
      action={
        hasProof || active
          ? {
              label: active ? statusText : `Borrow: lock ${lockedXlmText} XLM, get ${principalText} ${assetSymbol}`,
              disabled: !hasProof || active,
              onClick: onBorrow,
            }
          : undefined
      }
      closeLabel={hasProof && !active ? "Keep form open" : "Close"}
      onClose={onClose}
    />
  );
}

export function LoanReceiptDialog({
  open,
  receipt,
  onClose,
  onOpenLoan,
}: {
  open: boolean;
  receipt: LoanReceiptData | null;
  onClose: () => void;
  onOpenLoan: () => void;
}) {
  if (!receipt) return null;

  const data: TxReceiptData = {
    title: `Loan #${receipt.idNum} receipt`,
    serial: `STELLAR TESTNET · ${receipt.assetSymbol} LOAN #${receipt.idNum}`,
    headline: `You received ${receipt.netReceived} ${receipt.assetSymbol}`,
    rows: [
      { label: "Loan account", value: `${receipt.assetSymbol} #${receipt.idNum}` },
      { label: "Collateral tier", value: receipt.tierName },
      { label: "Locked collateral", value: `${receipt.lockedXlm} XLM` },
      { label: "Total due at term", value: `${receipt.totalDue} ${receipt.assetSymbol}` },
      { label: "Scheduled due date", value: receipt.dueAt },
    ],
    txHash: receipt.txHash,
    recordedAt: receipt.recordedAt,
    note: `Zero-knowledge proof verified locally${receipt.provingTimeMs ? ` in ${(receipt.provingTimeMs / 1000).toFixed(1)} s` : ""} and settled on Stellar Testnet.`,
    completedTitle: "Borrow transaction complete",
    completedSteps: [
      "Private witness built in browser",
      "Groth16 proof verified locally",
      "Signed in your wallet & submitted to Stellar",
      `Loan #${receipt.idNum} opened & collateral locked`,
    ],
    primaryLabel: `Open loan #${receipt.idNum}`,
  };

  return <TxReceiptDialog id="loan-receipt-modal" open={open} receipt={data} onClose={onClose} onPrimary={onOpenLoan} />;
}
