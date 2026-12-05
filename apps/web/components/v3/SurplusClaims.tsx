"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useAppContext } from "../WalletContext";
import { TxNotice } from "./LoanActions";
import { useTxFlow } from "./TxModals";
import { Card, Coin, Notice } from "@/components/zui/ui";
import { extractSentTxHash } from "../../lib/v3-tx";
import { V3_ASSETS, formatUnits, hasV3, vaultClient, type V3AssetInfo } from "../../lib/v3";

/** Sale proceeds above a liquidated loan's debt wait in the vault until the borrower claims them. */
export function SurplusClaims() {
  const { manifest, wallet } = useAppContext();
  const flow = useTxFlow();
  const [rows, setRows] = useState<{ asset: V3AssetInfo; amount: bigint }[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ text: string; txHash: string } | null>(null);

  const load = useCallback(async () => {
    if (!hasV3(manifest) || !wallet) return;
    const settled = await Promise.allSettled(
      V3_ASSETS.map(async (asset) => ({
        asset,
        amount: (await vaultClient(manifest, asset).claimable_surplus({ borrower: wallet.address })).result,
      }))
    );
    const out = settled
      .filter((r): r is PromiseFulfilledResult<{ asset: V3AssetInfo; amount: bigint }> => r.status === "fulfilled")
      .map((r) => r.value)
      .filter((r) => r.amount > 0n);
    setRows(out);
  }, [manifest, wallet]);

  useEffect(() => {
    load().catch(() => setRows([]));
  }, [load]);

  const claim = async (asset: V3AssetInfo, amount: bigint) => {
    if (!hasV3(manifest) || !wallet) return;
    setBusy(asset.key);
    setErr(null);
    try {
      await flow.run({
        title: `Claiming ${asset.symbol} sale surplus`,
        summary: [
          { label: "Vault", value: `${asset.symbol} vault` },
          { label: "Claimable surplus", value: `${formatUnits(amount, 7, 4)} ${asset.symbol}` },
        ],
        steps: [
          "Simulate surplus claim with vault contract",
          "Sign claim in wallet",
          "Confirm transfer to your wallet on Stellar",
        ],
        execute: async (advance) => {
          const tx = await vaultClient(manifest, asset, wallet.address).claim_surplus({ borrower: wallet.address });
          if (tx.simulation && "error" in tx.simulation) throw new Error(String(tx.simulation.error));
          advance(1, "Waiting for wallet signature…");
          const sent = await tx.signAndSend();
          const claimed = sent.result.unwrap();
          advance(2, "Confirming settlement on Stellar Testnet…");
          const txHash = extractSentTxHash(sent, tx);
          const text = `Claimed ${formatUnits(claimed)} ${asset.symbol}`;
          setMsg({ text, txHash });
          await load();
          return {
            title: `${asset.symbol} surplus receipt`,
            serial: `STELLAR TESTNET · SURPLUS CLAIM`,
            headline: `Claimed ${formatUnits(claimed)} ${asset.symbol}`,
            rows: [
              { label: "Vault", value: `${asset.symbol} vault` },
              { label: "Surplus received", value: `${formatUnits(claimed)} ${asset.symbol}` },
            ],
            txHash,
            recordedAt: new Date().toLocaleString(),
            note: "Remaining collateral sale proceeds transferred from the vault to your wallet.",
            completedTitle: "Surplus claim complete",
            completedSteps: [
              "Simulated claim against vault contract",
              "Signed in wallet & settled on Stellar",
            ],
            toastText: text,
          };
        },
      });
    } finally {
      setBusy(null);
    }
  };

  if (rows.length === 0 && !msg) return null;
  return (
    <Card span={12} title="Sale surplus to claim" side={<small>Liquidation proceeds</small>}>
      <p>A liquidation sold your XLM for more than the loan owed. The difference is yours.</p>
      {err && <Notice tone="danger">{err}</Notice>}
      <TxNotice msg={msg} />
      <div className="stack">
        {rows.map((r) => (
          <div key={r.asset.key} className="row between wrap">
            <div className="row">
              <Coin symbol={r.asset.symbol} />
              <strong>
                {formatUnits(r.amount, 7, 4)} {r.asset.symbol}
              </strong>
            </div>
            <button type="button" className="primary small" onClick={() => claim(r.asset, r.amount)} disabled={busy !== null}>
              {busy === r.asset.key ? "Waiting for signature…" : "Claim surplus"}
            </button>
          </div>
        ))}
      </div>
    </Card>
  );
}
