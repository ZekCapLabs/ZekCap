"use client";

import React, { useEffect, useState } from "react";
import { Card, Icon, Tag } from "../zui/ui";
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
    <Card span={12} title="V3: multi-asset loans and tiers" side={<small>scripts/demo-v3.ts</small>}>
      <small>
        Run {ev ? new Date(ev.executedAt).toUTCString() : "?"}. On-chain rows are submitted transactions; simulation rows are refusals the RPC
        returned before signing and are labelled as such.
      </small>
      {!ev && <p className="empty">Evidence unavailable</p>}
      {ev && (
        <div className="z-split z-split-top">
          <div>
            <small>On-chain execution</small>
            {onChain.map((r) => (
              <div key={r.title} className="z-ledger-row">
                <strong>{r.title}</strong>
                {r.ref ? (
                  <a className="v13-link" href={explorerTx(r.ref.txHash)} target="_blank" rel="noopener noreferrer">
                    {r.note}, ledger {r.ref.ledger ?? "?"} <Icon name="external" />
                  </a>
                ) : (
                  <small>Unavailable</small>
                )}
              </div>
            ))}
          </div>
          <div>
            <small>Simulation (not submitted)</small>
            {simulated.map((r) => (
              <div key={r.title} className="z-ledger-row">
                <strong>{r.title}</strong>
                <span>
                  <Tag tone="red">{r.error ? `#${code(r.error)} ${explainV3Error(r.error).split(".")[0]}` : "Unavailable"}</Tag>
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
      <small>Run against the live V3 verifier (simulation, no signing)</small>
      {PROBES.map((p) => (
        <div key={p.key} className="row between z-ledger-row">
          <span className="z-grow">
            <strong>{p.title}</strong>
            <small>Expected: {p.expect}</small>
          </span>
          {results[p.key] && <span className="mono">Observed: {results[p.key]}</span>}
          <button type="button" className="small" onClick={() => run(p.key)} disabled={busy !== null || !vec}>
            {busy === p.key ? "Simulating…" : "Run"}
          </button>
        </div>
      ))}
    </Card>
  );
}
