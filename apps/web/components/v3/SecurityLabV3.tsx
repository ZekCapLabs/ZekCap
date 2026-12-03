"use client";

import React, { useEffect, useState } from "react";
import { ExternalLink, Play } from "lucide-react";
import { useAppContext } from "../WalletContext";
import { hexToBytes } from "../../../../sdk/credentials/codec";
import { PUBLIC_SIGNAL_NAMES_V3 } from "../../../../sdk/credentials/v3";
import { explainV3Error, explorerTx, hasV3, verifierClient } from "../../lib/v3";

const R = BigInt("0x30644e72e131a029b85045b68181585d2833e84879b9709143e1f593f0000001");
const be32 = (v: bigint) => hexToBytes(v.toString(16).padStart(64, "0"));

interface Vector {
  publicSignals: string[];
  proof: { a: string; b: string; c: string };
}

interface TxRef {
  txHash: string;
  ledger?: number;
}

interface Evidence {
  executedAt: string;
  verifier: string;
  controller: string;
  verifierAccepts?: TxRef & { returned: boolean };
  verifierRejects?: TxRef & { returned: boolean; mutated: string };
  borrowUsdc?: TxRef & { bookedUsd: string };
  borrowEurc?: TxRef & { bookedUsd: string; priorRiskUsd: string };
  understatedRiskRefused?: { mode: string; error: string };
  replayRefused?: { mode: string; error: string };
  sapphireLocked?: { mode: string; error: string };
  healthyLiquidationRefused?: { mode: string; error: string };
  repayUsdc?: TxRef;
  repayEurc?: TxRef;
}

type Probe = "valid" | "mutated" | "nPlusR" | "short";
const PROBES: { key: Probe; title: string; expect: string }[] = [
  { key: "valid", title: "Recorded valid V3 proof", expect: "true" },
  { key: "mutated", title: "Same proof, principal + 1", expect: "false" },
  { key: "nPlusR", title: "Nullifier replaced by nullifier + r (same field element)", expect: "false (scalar >= r is refused before hashing)" },
  { key: "short", title: "17 signals instead of 18", expect: "error: InvalidEncoding" },
];

const code = (e: string | undefined) => e?.match(/#(\d+)/)?.[1] ?? "?";

export function SecurityLabV3() {
  const { manifest } = useAppContext();
  const [ev, setEv] = useState<Evidence | null>(null);
  const [vec, setVec] = useState<Vector | null>(null);
  const [results, setResults] = useState<Partial<Record<Probe, string>>>({});
  const [busy, setBusy] = useState<Probe | null>(null);

  useEffect(() => {
    fetch("/deployments/v3-evidence.json").then((r) => (r.ok ? r.json() : null)).then(setEv).catch(() => setEv(null));
    fetch("/deployments/v3-proof-vector.json").then((r) => (r.ok ? r.json() : null)).then(setVec).catch(() => setVec(null));
  }, []);

  const run = async (p: Probe) => {
    if (!hasV3(manifest) || !vec) return;
    setBusy(p);
    try {
      const sig = vec.publicSignals.map((s) => be32(BigInt(s)));
      const nullifierIdx = PUBLIC_SIGNAL_NAMES_V3.indexOf("nullifier");
      const principalIdx = PUBLIC_SIGNAL_NAMES_V3.indexOf("principal");
      if (p === "mutated") sig[principalIdx] = be32(BigInt(vec.publicSignals[principalIdx]) + 1n);
      if (p === "nPlusR") sig[nullifierIdx] = be32(BigInt(vec.publicSignals[nullifierIdx]) + R);
      const signals = p === "short" ? sig.slice(0, 17) : sig;
      const proof = { a: hexToBytes(vec.proof.a), b: hexToBytes(vec.proof.b), c: hexToBytes(vec.proof.c) };
      const tx = await verifierClient(manifest).verify({ proof, pub_signals: signals });
      const r = tx.result;
      const simErr = tx.simulation && "error" in tx.simulation ? String(tx.simulation.error) : "";
      setResults((x) => ({
        ...x,
        [p]: r.isOk() ? `returned ${r.unwrap()}` : `error: ${r.unwrapErr().message || explainV3Error(simErr || r.unwrapErr())}`,
      }));
    } catch (e) {
      setResults((x) => ({ ...x, [p]: explainV3Error(e) }));
    } finally {
      setBusy(null);
    }
  };

  if (!hasV3(manifest)) return null;

  const onChain: { title: string; ref?: TxRef; note: string }[] = ev
    ? [
        { title: "V3 verifier accepts a valid 18-signal proof", ref: ev.verifierAccepts, note: "returned true" },
        { title: "V3 verifier rejects the same proof with principal + 1", ref: ev.verifierRejects, note: "returned false" },
        { title: "Borrow tUSDC on Quartz with a proof", ref: ev.borrowUsdc, note: "loan opened" },
        { title: "Borrow tEURC on Onyx; prior risk includes the tUSDC loan", ref: ev.borrowEurc, note: "loan opened" },
        { title: "Repay tUSDC: XLM returned, history +1", ref: ev.repayUsdc, note: "repaid" },
        { title: "Repay tEURC", ref: ev.repayEurc, note: "repaid" },
      ]
    : [];
  const simulated: { title: string; error?: string }[] = ev
    ? [
        { title: "Valid proof that understates existing risk", error: ev.understatedRiskRefused?.error },
        { title: "Replay of a used proof (same nullifier)", error: ev.replayRefused?.error },
        { title: "Sapphire tier without repayment history", error: ev.sapphireLocked?.error },
        { title: "Liquidation of a healthy loan", error: ev.healthyLiquidationRefused?.error },
      ]
    : [];

  return (
    <section className="space-y-4 rounded-xl border border-[#86E8B7]/30 bg-[#86E8B7]/[0.03] p-5">
      <div>
        <h2 className="font-display text-lg font-semibold text-[#DCD8B1]">V3: multi-asset loans and tiers</h2>
        <p className="mt-0.5 text-xs text-[#8a8569]">
          From <span className="font-mono">scripts/demo-v3.ts</span>, run {ev ? new Date(ev.executedAt).toUTCString() : "?"}. On-chain rows are
          submitted transactions; simulation rows are refusals the RPC returned before signing and are labelled as such.
        </p>
      </div>
      {!ev && <p className="text-xs font-mono text-[#8a8569]">Evidence unavailable</p>}
      {ev && (
        <>
          <h3 className="text-sm font-medium text-[#DCD8B1]">On-chain execution</h3>
          <ul className="divide-y divide-[#321a1c] rounded-lg border border-[#4D1212]">
            {onChain.map((r) => (
              <li key={r.title} className="flex flex-col gap-1 p-3 sm:flex-row sm:items-center sm:justify-between">
                <span className="text-sm text-[#DCD8B1]">{r.title}</span>
                {r.ref ? (
                  <a href={explorerTx(r.ref.txHash)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs text-[#86E8B7]">
                    {r.note}, ledger {r.ref.ledger ?? "?"} <ExternalLink className="h-3 w-3" />
                  </a>
                ) : (
                  <span className="text-xs text-[#8a8569]">Unavailable</span>
                )}
              </li>
            ))}
          </ul>
          <h3 className="text-sm font-medium text-[#DCD8B1]">Simulation (not submitted)</h3>
          <ul className="divide-y divide-[#321a1c] rounded-lg border border-[#4D1212]">
            {simulated.map((r) => (
              <li key={r.title} className="flex flex-col gap-1 p-3 sm:flex-row sm:items-center sm:justify-between">
                <span className="text-sm text-[#DCD8B1]">{r.title}</span>
                <span className="rounded bg-[#4D1212] px-2 py-0.5 font-mono text-[11px] text-[#f5d0cc]">
                  {r.error ? `#${code(r.error)} ${explainV3Error(r.error).split(".")[0]}` : "Unavailable"}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
      <h3 className="text-sm font-medium text-[#DCD8B1]">Run against the live V3 verifier (simulation, no signing)</h3>
      <ul className="divide-y divide-[#321a1c] rounded-lg border border-[#4D1212]">
        {PROBES.map((p) => (
          <li key={p.key} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <div className="text-sm text-[#DCD8B1]">{p.title}</div>
              <div className="text-xs text-[#8a8569]">Expected: {p.expect}</div>
            </div>
            <div className="flex items-center gap-3">
              {results[p.key] && <span className="font-mono text-xs text-[#DCD8B1]">Observed: {results[p.key]}</span>}
              <button
                onClick={() => run(p.key)}
                disabled={busy !== null || !vec}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#86E8B7]/50 px-3 py-1.5 text-xs text-[#86E8B7] disabled:opacity-40"
              >
                <Play aria-hidden="true" className="h-3 w-3" /> {busy === p.key ? "Simulating..." : "Run"}
              </button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
