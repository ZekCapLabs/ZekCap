"use client";

import React from "react";
import { ZDialog } from "@/components/zui/Dialog";
import { Icon, Kv, Notice, Tag } from "@/components/zui/ui";
import { shortenHash } from "@/lib/amounts";
import type { ProofV3Stage } from "@/lib/prove-v3";
import { explorerTx } from "@/lib/v3";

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
      ? "Wait for fresh Reflector oracle price & Varial signature"
      : "Simulate transaction & sign in Varial wallet",
    "Confirm loan settlement on Stellar Testnet",
  ];

  const statusText =
    busy === "price"
      ? "Waiting for the next XLM price from Reflector…"
      : busy === "borrow"
        ? "Waiting for wallet signature and Stellar confirmation…"
        : stage ?? (hasProof ? `Proof verified locally in ${((provingTimeMs ?? 0) / 1000).toFixed(1)} s` : "Preparing");

  return (
    <ZDialog
      id="borrow-progress-modal"
      open={open}
      title={hasProof && !busy ? "Proof ready to borrow" : "Processing zero-knowledge loan"}
      onClose={onClose}
      dismissible={!active}
    >
      <div className="stack">
        <div>
          <Kv k="Borrowing" v={`${principalText} ${assetSymbol}`} />
          <Kv k="Collateral to lock" v={`${lockedXlmText} XLM`} />
          <Kv k="Collateral tier" v={tierName} />
          <Kv k="Term" v={`${days} days`} />
          <Kv k="Total due at term" v={`${totalDueText} ${assetSymbol}`} />
        </div>

        <details className="thought" open>
          <summary>
            <span>{statusText}</span>
            <small>{active ? "In progress" : hasProof ? "Ready for signature" : "Stopped"}</small>
          </summary>
          <ol>
            {steps.map((label, i) => {
              const completed = i < activeStep;
              const isCurrent = i === activeStep && (active || (hasProof && i === 3 && !err));
              return (
                <li key={label} className={completed ? "completed" : isCurrent ? "active" : undefined}>
                  <Icon name={completed ? "check" : "info"} />
                  <span>{label}</span>
                </li>
              );
            })}
          </ol>
        </details>

        {err && <Notice tone="danger">{err}</Notice>}

        <div className="row wrap">
          {(hasProof || active) && (
            <button type="button" className="primary" onClick={onBorrow} disabled={!hasProof || active}>
              {active ? (
                statusText
              ) : (
                <>
                  Borrow: lock {lockedXlmText} XLM, get {principalText} {assetSymbol} <Icon name="arrow" />
                </>
              )}
            </button>
          )}
          <button type="button" onClick={onClose} disabled={active}>
            {hasProof && !active ? "Keep form open" : "Close"}
          </button>
        </div>
      </div>
    </ZDialog>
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

  return (
    <ZDialog id="loan-receipt-modal" open={open} title={`Loan #${receipt.idNum} receipt`} onClose={onClose}>
      <div className="printer">
        <div className="row between">
          <strong>zekcap. / receipt</strong>
          <Tag tone="green">On-chain</Tag>
        </div>
        <div className="printer-slot" />
      </div>

      <div className="printer-paper">
        <div className="serial">
          STELLAR TESTNET · {receipt.assetSymbol} LOAN #{receipt.idNum}
        </div>
        <h2 style={{ fontSize: 21, margin: "12px 0" }}>
          You received {receipt.netReceived} {receipt.assetSymbol}
        </h2>
        <Kv k="Loan account" v={`${receipt.assetSymbol} #${receipt.idNum}`} />
        <Kv k="Collateral tier" v={receipt.tierName} />
        <Kv k="Locked collateral" v={`${receipt.lockedXlm} XLM`} />
        <Kv k="Total due at term" v={`${receipt.totalDue} ${receipt.assetSymbol}`} />
        <Kv k="Scheduled due date" v={receipt.dueAt} />
        {receipt.txHash && (
          <Kv
            k="Transaction"
            v={
              <a className="v13-link" target="_blank" rel="noopener noreferrer" href={explorerTx(receipt.txHash)}>
                {shortenHash(receipt.txHash)} <Icon name="external" />
              </a>
            }
          />
        )}
        <Kv k="Recorded at" v={receipt.recordedAt} />
        <div className="stamp">CONFIRMED</div>
        <p style={{ color: "#51485e", fontSize: 11 }}>
          Zero-knowledge proof verified locally
          {receipt.provingTimeMs ? ` in ${(receipt.provingTimeMs / 1000).toFixed(1)} s` : ""} and settled on Stellar Testnet.
        </p>
      </div>

      <details className="thought" open>
        <summary>
          <span>Borrow transaction complete</span>
          <small>Settled on-chain</small>
        </summary>
        <ol>
          <li className="completed">
            <Icon name="check" />
            <span>Private witness built in browser</span>
          </li>
          <li className="completed">
            <Icon name="check" />
            <span>Groth16 proof verified locally</span>
          </li>
          <li className="completed">
            <Icon name="check" />
            <span>Signed in Varial &amp; submitted to Stellar</span>
          </li>
          <li className="completed">
            <Icon name="check" />
            <span>Loan #{receipt.idNum} opened &amp; collateral locked</span>
          </li>
        </ol>
      </details>

      <div className="row wrap">
        <button type="button" className="primary" onClick={onOpenLoan}>
          Open loan #{receipt.idNum} <Icon name="arrow" />
        </button>
        {receipt.txHash && (
          <a className="v13-link" target="_blank" rel="noopener noreferrer" href={explorerTx(receipt.txHash)}>
            View transaction <Icon name="external" />
          </a>
        )}
        <button type="button" onClick={onClose}>
          Done
        </button>
      </div>
    </ZDialog>
  );
}
