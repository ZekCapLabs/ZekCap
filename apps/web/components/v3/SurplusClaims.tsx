"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useAppContext } from "../WalletContext";
import { TxNotice } from "./LoanActions";
import { V3_ASSETS, explainV3Error, formatUnits, hasV3, vaultClient, type V3AssetInfo } from "../../lib/v3";

/** Sale proceeds above a liquidated loan's debt wait in the vault until the borrower claims them. */
export function SurplusClaims() {
  const { manifest, wallet } = useAppContext();
  const [rows, setRows] = useState<{ asset: V3AssetInfo; amount: bigint }[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ text: string; txHash: string } | null>(null);

  const load = useCallback(async () => {
    if (!hasV3(manifest) || !wallet) return;
    const out = await Promise.all(
      V3_ASSETS.map(async (asset) => ({
        asset,
        amount: (await vaultClient(manifest, asset).claimable_surplus({ borrower: wallet.address })).result,
      }))
    );
    setRows(out.filter((r) => r.amount > 0n));
  }, [manifest, wallet]);

  useEffect(() => {
    load().catch(() => setRows([]));
  }, [load]);

  const claim = async (asset: V3AssetInfo) => {
    if (!hasV3(manifest) || !wallet) return;
    setBusy(asset.key);
    setErr(null);
    try {
      const tx = await vaultClient(manifest, asset, wallet.address).claim_surplus({ borrower: wallet.address });
      if (tx.simulation && "error" in tx.simulation) throw new Error(String(tx.simulation.error));
      const sent = await tx.signAndSend();
      setMsg({ text: `Claimed ${formatUnits(sent.result.unwrap())} ${asset.symbol}`, txHash: sent.sendTransactionResponse?.hash ?? "" });
      await load();
    } catch (e) {
      setErr(explainV3Error(e));
    } finally {
      setBusy(null);
    }
  };

  if (rows.length === 0 && !msg) return null;
  return (
    <section className="rounded-2xl border border-[#86E8B7]/40 p-5 space-y-3">
      <h2 className="font-display text-lg font-semibold text-[#DCD8B1]">Sale surplus to claim</h2>
      <p className="text-xs text-[#8a8569]">A liquidation sold your XLM for more than the loan owed. The difference is yours.</p>
      {err && <p role="alert" className="text-sm text-rose-300">{err}</p>}
      <TxNotice msg={msg} />
      {rows.map((r) => (
        <div key={r.asset.key} className="flex items-center justify-between gap-3">
          <span className="font-mono text-[#DCD8B1]">{formatUnits(r.amount, 7, 4)} {r.asset.symbol}</span>
          <button onClick={() => claim(r.asset)} disabled={busy !== null} className="rounded-lg bg-[#86E8B7] px-4 py-2 text-sm font-semibold text-[#140708] disabled:opacity-40">
            {busy === r.asset.key ? "Waiting for signature..." : "Claim"}
          </button>
        </div>
      ))}
    </section>
  );
}
