"use client";

import React, { createContext, useCallback, useContext, useState } from "react";
import { useRouter } from "next/navigation";
import { ZDialog, zuiToast } from "@/components/zui/Dialog";
import { Icon, Kv, Notice, Tag } from "@/components/zui/ui";
import { shortenHash } from "@/lib/amounts";
import { explainV3Error, explorerTx } from "@/lib/v3";

export interface TxKvRow {
  label: string;
  value: React.ReactNode;
}

export interface TxReceiptData {
  title: string;
  serial: string;
  headline: string;
  rows: TxKvRow[];
  txHash: string;
  recordedAt: string;
  badge?: string;
  note?: string;
  completedTitle: string;
  completedSteps: string[];
  toastText?: string;
  primaryHref?: string;
  primaryLabel?: string;
}

export function TxProgressDialog({
  id = "tx-progress-modal",
  open,
  title,
  summary,
  steps,
  activeStep,
  statusText,
  statusBadge,
  busy,
  error,
  action,
  closeLabel = "Close",
  onClose,
}: {
  id?: string;
  open: boolean;
  title: string;
  summary: TxKvRow[];
  steps: string[];
  activeStep: number;
  statusText: string;
  statusBadge?: string;
  busy: boolean;
  error: string | null;
  action?: { label: string; disabled?: boolean; onClick: () => void };
  closeLabel?: string;
  onClose: () => void;
}) {
  return (
    <ZDialog id={id} open={open} title={title} onClose={onClose} dismissible={!busy}>
      <div className="stack">
        {summary.length > 0 && (
          <div>
            {summary.map((item) => (
              <Kv key={item.label} k={item.label} v={item.value} />
            ))}
          </div>
        )}

        <details className="thought" open>
          <summary>
            <span>{statusText}</span>
            <small>{statusBadge ?? (busy ? "In progress" : error ? "Failed" : "Stopped")}</small>
          </summary>
          <ol>
            {steps.map((label, i) => {
              const completed = i < activeStep;
              const isCurrent = i === activeStep && (busy || (!error && activeStep < steps.length));
              return (
                <li key={label} className={completed ? "completed" : isCurrent ? "active" : undefined}>
                  <Icon name={completed ? "check" : "info"} />
                  <span>{label}</span>
                </li>
              );
            })}
          </ol>
        </details>

        {error && <Notice tone="danger">{error}</Notice>}

        <div className="row wrap">
          {action && (
            <button type="button" className="primary" onClick={action.onClick} disabled={action.disabled}>
              {action.label}
            </button>
          )}
          <button type="button" onClick={onClose} disabled={busy}>
            {closeLabel}
          </button>
        </div>
      </div>
    </ZDialog>
  );
}

export function TxReceiptDialog({
  id = "tx-receipt-modal",
  open,
  receipt,
  onClose,
  onPrimary,
}: {
  id?: string;
  open: boolean;
  receipt: TxReceiptData | null;
  onClose: () => void;
  onPrimary?: () => void;
}) {
  if (!receipt) return null;

  return (
    <ZDialog id={id} open={open} title={receipt.title} onClose={onClose}>
      <div className="printer">
        <div className="row between">
          <strong>zekcap. / receipt</strong>
          <Tag tone="green">On-chain</Tag>
        </div>
        <div className="printer-slot" />
      </div>

      <div className="printer-paper">
        <div className="serial">{receipt.serial}</div>
        <h2 style={{ fontSize: 21, margin: "12px 0" }}>{receipt.headline}</h2>
        {receipt.rows.map((row) => (
          <Kv key={row.label} k={row.label} v={row.value} />
        ))}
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
        <div className="stamp">{receipt.badge ?? "CONFIRMED"}</div>
        {receipt.note && <p style={{ color: "#51485e", fontSize: 11 }}>{receipt.note}</p>}
      </div>

      <details className="thought" open>
        <summary>
          <span>{receipt.completedTitle}</span>
          <small>Settled on-chain</small>
        </summary>
        <ol>
          {receipt.completedSteps.map((step) => (
            <li key={step} className="completed">
              <Icon name="check" />
              <span>{step}</span>
            </li>
          ))}
        </ol>
      </details>

      <div className="row wrap">
        {receipt.primaryLabel && onPrimary && (
          <button type="button" className="primary" onClick={onPrimary}>
            {receipt.primaryLabel} <Icon name="arrow" />
          </button>
        )}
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

export interface TxFlowRunOptions {
  title: string;
  summary: TxKvRow[];
  steps: string[];
  execute: (advanceStep: (stepIndex: number, status?: string) => void) => Promise<TxReceiptData>;
}

interface TxFlowContextValue {
  busy: boolean;
  run: (opts: TxFlowRunOptions) => Promise<TxReceiptData | null>;
}

const TxFlowContext = createContext<TxFlowContextValue>({
  busy: false,
  run: async () => null,
});

export function useTxFlow() {
  return useContext(TxFlowContext);
}

export function TxFlowProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [progress, setProgress] = useState<{
    open: boolean;
    title: string;
    summary: TxKvRow[];
    steps: string[];
    activeStep: number;
    statusText: string;
    busy: boolean;
    error: string | null;
  }>({
    open: false,
    title: "",
    summary: [],
    steps: [],
    activeStep: 0,
    statusText: "",
    busy: false,
    error: null,
  });
  const [receipt, setReceipt] = useState<TxReceiptData | null>(null);
  const [receiptOpen, setReceiptOpen] = useState(false);

  const run = useCallback(async ({ title, summary, steps, execute }: TxFlowRunOptions): Promise<TxReceiptData | null> => {
    setReceiptOpen(false);
    setProgress({
      open: true,
      title,
      summary,
      steps,
      activeStep: 0,
      statusText: steps[0] ?? "Preparing transaction…",
      busy: true,
      error: null,
    });

    const advanceStep = (stepIndex: number, status?: string) => {
      setProgress((prev) => ({
        ...prev,
        activeStep: stepIndex,
        statusText: status ?? prev.steps[stepIndex] ?? prev.statusText,
      }));
    };

    try {
      const done = await execute(advanceStep);
      setProgress((prev) => ({ ...prev, open: false, busy: false }));
      setReceipt(done);
      setReceiptOpen(true);
      if (done.toastText) zuiToast(done.toastText);
      return done;
    } catch (e) {
      const message = explainV3Error(e);
      setProgress((prev) => ({
        ...prev,
        busy: false,
        error: message,
        statusText: "Transaction halted",
      }));
      return null;
    }
  }, []);

  return (
    <TxFlowContext.Provider value={{ busy: progress.busy, run }}>
      {children}
      <TxProgressDialog
        open={progress.open}
        title={progress.title}
        summary={progress.summary}
        steps={progress.steps}
        activeStep={progress.activeStep}
        statusText={progress.statusText}
        busy={progress.busy}
        error={progress.error}
        onClose={() => {
          if (!progress.busy) setProgress((p) => ({ ...p, open: false }));
        }}
      />
      <TxReceiptDialog
        open={receiptOpen}
        receipt={receipt}
        onClose={() => setReceiptOpen(false)}
        onPrimary={
          receipt?.primaryHref
            ? () => {
                const href = receipt.primaryHref!;
                setReceiptOpen(false);
                router.push(href);
              }
            : undefined
        }
      />
    </TxFlowContext.Provider>
  );
}
