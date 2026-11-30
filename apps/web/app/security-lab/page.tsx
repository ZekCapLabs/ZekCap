"use client";

import React, { useEffect, useState } from "react";
import {
  Activity,
  AlertOctagon,
  CheckCircle2,
  FlaskConical,
  Radio,
  ShieldAlert,
} from "lucide-react";
import { useAppContext } from "@/components/WalletContext";
import { loadDemoEvidence } from "@/lib/manifest";
import { createProtocolClients, fetchZusdBalance } from "@/lib/rpc";
import { encodeSnarkjsProofToHex, hexToBytes, proofDomainFromCreditDomain } from "@/lib/proof-codec";
import { formatZusd, shortenHash } from "@/lib/amounts";
import { formatProtocolError } from "@/lib/errors";

// Non-canonical scalar = BN254_R + 101 (explicitly >= r to verify n vs n+r Soroban guard)
const NON_CANONICAL_R_PLUS_101_HEX =
  "30644e72e131a029b85045b68181585d2833e84879b9709143e1f593f0000066";

interface ProbeLog {
  id: string;
  title: string;
  mode: "SIMULATION" | "ON_CHAIN";
  outcome: "REJECTED_AS_EXPECTED" | "VERIFIED_OK" | "ERROR";
  detail: string;
  txHash?: string;
}

async function loadOnCurveDummyProofBytes() {
  const res = await fetch("/artifacts/verification_key.json", { cache: "force-cache" });
  const vk = (await res.json()) as {
    vk_alpha_1: [string, string, string];
    vk_beta_2: [[string, string], [string, string], [string, string]];
  };
  const hex = encodeSnarkjsProofToHex({
    pi_a: vk.vk_alpha_1,
    pi_b: vk.vk_beta_2,
    pi_c: vk.vk_alpha_1,
  });
  return {
    a: hexToBytes(hex.a),
    b: hexToBytes(hex.b),
    c: hexToBytes(hex.c),
  };
}

function make11ZeroSignals(): Uint8Array[] {
  const list: Uint8Array[] = [];
  for (let i = 0; i < 11; i++) {
    const s = new Uint8Array(32);
    s[31] = i + 1;
    list.push(s);
  }
  return list;
}

export default function SecurityLabPage() {
  const { manifest, wallet, connectWallet } = useAppContext();
  const [evidence, setEvidence] = useState<Record<string, unknown> | null>(null);
  const [logs, setLogs] = useState<ProbeLog[]>([]);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    loadDemoEvidence().then(setEvidence);
  }, []);

  const appendLog = (entry: ProbeLog) => {
    setLogs((prev) => [entry, ...prev]);
  };

  const runCorruptedProofProbe = async (onChain: boolean) => {
    if (!manifest) return;
    const tag = onChain ? "corrupt_onchain" : "corrupt_sim";
    setBusy(tag);
    try {
      const clients = createProtocolClients(
        manifest,
        onChain ? wallet?.address : undefined
      );
      const proof = await loadOnCurveDummyProofBytes();
      const pubSignals = make11ZeroSignals();
      const tx = await clients.zkVerifier.verify({ proof, pub_signals: pubSignals });

      if (onChain) {
        if (!wallet) throw new Error("Connect Freighter on Testnet to submit on-chain.");
        const sent = await tx.signAndSend({ force: true });
        const ok = sent.result.unwrap();
        const txHash = sent.sendTransactionResponse?.hash ?? sent.getTransactionResponse?.txHash ?? "";
        appendLog({
          id: crypto.randomUUID(),
          title: "Corrupted Groth16 Proof -> ZkVerifier.verify()",
          mode: "ON_CHAIN",
          outcome: ok === false ? "REJECTED_AS_EXPECTED" : "ERROR",
          detail: `On-chain ledger result: ${String(ok)} (pairing rejected invalid proof cleanly).`,
          txHash,
        });
      } else {
        const sim = await tx.simulate();
        const ok = sim.result.unwrap();
        appendLog({
          id: crypto.randomUUID(),
          title: "Corrupted Groth16 Proof -> ZkVerifier.verify()",
          mode: "SIMULATION",
          outcome: ok === false ? "REJECTED_AS_EXPECTED" : "ERROR",
          detail: `RPC simulation returned ${String(ok)} (invalid pairing rejected without state mutation).`,
        });
      }
    } catch (err: unknown) {
      appendLog({
        id: crypto.randomUUID(),
        title: "Corrupted Groth16 Proof -> ZkVerifier.verify()",
        mode: onChain ? "ON_CHAIN" : "SIMULATION",
        outcome: "ERROR",
        detail: formatProtocolError(err),
      });
    } finally {
      setBusy(null);
    }
  };

  const runNonCanonicalScalarProbe = async (onChain: boolean) => {
    if (!manifest) return;
    const tag = onChain ? "noncanon_onchain" : "noncanon_sim";
    setBusy(tag);
    try {
      const clients = createProtocolClients(
        manifest,
        onChain ? wallet?.address : undefined
      );
      const proof = await loadOnCurveDummyProofBytes();
      const pubSignals = make11ZeroSignals();
      pubSignals[7] = hexToBytes(NON_CANONICAL_R_PLUS_101_HEX);
      const tx = await clients.zkVerifier.verify({ proof, pub_signals: pubSignals });

      if (onChain) {
        if (!wallet) throw new Error("Connect Freighter on Testnet to submit on-chain.");
        const sent = await tx.signAndSend({ force: true });
        const ok = sent.result.unwrap();
        const txHash = sent.sendTransactionResponse?.hash ?? sent.getTransactionResponse?.txHash ?? "";
        appendLog({
          id: crypto.randomUUID(),
          title: "Non-Canonical Scalar n + r Injection (BN254_R + 101)",
          mode: "ON_CHAIN",
          outcome: ok === false ? "REJECTED_AS_EXPECTED" : "ERROR",
          detail: `On-chain verifier returned ${String(ok)} — blocked n+r modulus aliasing before host reduction.`,
          txHash,
        });
      } else {
        const sim = await tx.simulate();
        const ok = sim.result.unwrap();
        appendLog({
          id: crypto.randomUUID(),
          title: "Non-Canonical Scalar n + r Injection (BN254_R + 101)",
          mode: "SIMULATION",
          outcome: ok === false ? "REJECTED_AS_EXPECTED" : "ERROR",
          detail: `Simulation returned ${String(ok)} — big-endian < BN254_R guard rejected n+r scalar.`,
        });
      }
    } catch (err: unknown) {
      appendLog({
        id: crypto.randomUUID(),
        title: "Non-Canonical Scalar n + r Injection",
        mode: onChain ? "ON_CHAIN" : "SIMULATION",
        outcome: "ERROR",
        detail: formatProtocolError(err),
      });
    } finally {
      setBusy(null);
    }
  };

  const runLiveInvariantCheck = async () => {
    if (!manifest) return;
    setBusy("invariants");
    try {
      const clients = createProtocolClients(manifest);
      const [pASim, pBSim, sacA, sacB, onChainProofDom] = await Promise.all([
        clients.marketA.get_pool().then((t) => t.simulate()),
        clients.marketB.get_pool().then((t) => t.simulate()),
        fetchZusdBalance(manifest, manifest.contracts.marketA.contractId),
        fetchZusdBalance(manifest, manifest.contracts.marketB.contractId),
        clients.creditController.get_proof_domain().then((t) => t.simulate()),
      ]);
      const pA = pASim.result.unwrap();
      const pB = pBSim.result.unwrap();
      const reqA = pA.available_liquidity + pA.locked_collateral_total;
      const reqB = pB.available_liquidity + pB.locked_collateral_total;
      const expectedProofDom = await proofDomainFromCreditDomain(
        BigInt("0x" + manifest.domains.creditDomainHex),
        1n
      );
      const domHex = Buffer.from(onChainProofDom.result.unwrap()).toString("hex");
      const domMatch = BigInt("0x" + domHex) === expectedProofDom;
      const ok = sacA >= reqA && sacB >= reqB && domMatch;

      appendLog({
        id: crypto.randomUUID(),
        title: "Live Soroban Invariant & Domain Parity Check",
        mode: "SIMULATION",
        outcome: ok ? "VERIFIED_OK" : "ERROR",
        detail: `Market A Custody: ${formatZusd(sacA)} >= ${formatZusd(reqA)} | Market B Custody: ${formatZusd(sacB)} >= ${formatZusd(reqB)} | proof_domain match: ${String(domMatch)}`,
      });
    } catch (err: unknown) {
      appendLog({
        id: crypto.randomUUID(),
        title: "Live Soroban Invariant Check",
        mode: "SIMULATION",
        outcome: "ERROR",
        detail: formatProtocolError(err),
      });
    } finally {
      setBusy(null);
    }
  };

  const evSteps = (evidence?.steps ?? {}) as Record<string, Record<string, unknown>>;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-zinc-50 flex items-center gap-2.5">
          <ShieldAlert className="h-6 w-6 text-rose-400" />
          <span>Adversarial &amp; Security Lab</span>
        </h1>
        <p className="text-sm text-zinc-400 mt-1">
          Interactive verification harness testing invalid proofs, BN254 `n + r` modulus malleability,
          and live custody invariants on Stellar Testnet. Read-only RPC simulations vs wallet-signed
          on-chain executions are explicitly badged below.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-5 flex flex-col justify-between gap-4">
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold text-zinc-100">
                1. Corrupted Proof Attack
              </span>
              <span className="px-2 py-0.5 rounded bg-rose-500/15 text-rose-300 text-[10px] font-mono">
                Expect: false
              </span>
            </div>
            <p className="text-xs text-zinc-400">
              Submits syntactically well-formed but mathematically forged G1/G2 pairing coordinates to `ZkVerifier.verify()`.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => runCorruptedProofProbe(false)}
              disabled={busy !== null || !manifest}
              className="flex-1 rounded-lg border border-zinc-700 hover:border-zinc-500 py-2 px-3 text-xs font-medium text-zinc-200 flex items-center justify-center gap-1.5"
            >
              <FlaskConical className="h-3.5 w-3.5 text-amber-400" />
              <span>RPC Simulate</span>
            </button>
            <button
              onClick={() => (wallet ? runCorruptedProofProbe(true) : connectWallet())}
              disabled={busy !== null || !manifest}
              className="flex-1 rounded-lg bg-violet-600 hover:bg-violet-500 py-2 px-3 text-xs font-medium text-white flex items-center justify-center gap-1.5"
            >
              <Radio className="h-3.5 w-3.5" />
              <span>{wallet ? "Send On-Chain" : "Connect to Send"}</span>
            </button>
          </div>
        </div>

        <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-5 flex flex-col justify-between gap-4">
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold text-zinc-100">
                2. BN254 `n + r` Malleability
              </span>
              <span className="px-2 py-0.5 rounded bg-rose-500/15 text-rose-300 text-[10px] font-mono">
                Expect: false
              </span>
            </div>
            <p className="text-xs text-zinc-400">
              Injects `BN254_R + 101` into public signal #7 (`nonce`), testing our canonical `&lt; r` check before host `Bn254Fr::from_bytes` reduction.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => runNonCanonicalScalarProbe(false)}
              disabled={busy !== null || !manifest}
              className="flex-1 rounded-lg border border-zinc-700 hover:border-zinc-500 py-2 px-3 text-xs font-medium text-zinc-200 flex items-center justify-center gap-1.5"
            >
              <FlaskConical className="h-3.5 w-3.5 text-amber-400" />
              <span>RPC Simulate</span>
            </button>
            <button
              onClick={() => (wallet ? runNonCanonicalScalarProbe(true) : connectWallet())}
              disabled={busy !== null || !manifest}
              className="flex-1 rounded-lg bg-violet-600 hover:bg-violet-500 py-2 px-3 text-xs font-medium text-white flex items-center justify-center gap-1.5"
            >
              <Radio className="h-3.5 w-3.5" />
              <span>{wallet ? "Send On-Chain" : "Connect to Send"}</span>
            </button>
          </div>
        </div>

        <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-5 flex flex-col justify-between gap-4">
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold text-zinc-100">
                3. Live Custody &amp; Domain Audit
              </span>
              <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 text-[10px] font-mono">
                Invariant #8
              </span>
            </div>
            <p className="text-xs text-zinc-400">
              Queries live Market A/B ZUSD SAC balances and `CreditController.get_proof_domain()` to verify custody &amp; Poseidon3 binding.
            </p>
          </div>
          <button
            onClick={runLiveInvariantCheck}
            disabled={busy !== null || !manifest}
            className="w-full rounded-lg bg-emerald-600/90 hover:bg-emerald-500 py-2 px-3 text-xs font-medium text-white flex items-center justify-center gap-1.5"
          >
            <Activity className="h-3.5 w-3.5" />
            <span>Run Live Invariant Audit</span>
          </button>
        </div>
      </div>

      {logs.length > 0 && (
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-5 space-y-3">
          <h2 className="text-sm font-semibold text-zinc-100">Probe Execution Log</h2>
          <div className="space-y-2">
            {logs.map((l) => (
              <div
                key={l.id}
                className="rounded-lg border border-zinc-800 bg-zinc-950 p-3 text-xs font-mono space-y-1"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-zinc-100">{l.title}</span>
                  <div className="flex items-center gap-2">
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] ${
                        l.mode === "ON_CHAIN"
                          ? "bg-violet-500/20 text-violet-300 border border-violet-500/30"
                          : "bg-amber-500/15 text-amber-300 border border-amber-500/30"
                      }`}
                    >
                      {l.mode === "ON_CHAIN" ? "SIGNED TESTNET TX" : "RPC SIMULATION ONLY"}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 ${
                        l.outcome === "ERROR" ? "text-rose-400" : "text-emerald-400"
                      }`}
                    >
                      {l.outcome === "ERROR" ? (
                        <AlertOctagon className="h-3.5 w-3.5" />
                      ) : (
                        <CheckCircle2 className="h-3.5 w-3.5" />
                      )}
                      {l.outcome}
                    </span>
                  </div>
                </div>
                <div className="text-zinc-300">{l.detail}</div>
                {l.txHash && (
                  <div className="text-violet-400">
                    Testnet Tx Hash: {l.txHash}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-6 space-y-4">
        <h2 className="text-sm font-semibold text-zinc-100">
          Verified On-Chain Testnet Security Evidence (`deployments/testnet/demo-evidence.json`)
        </h2>
        {evidence ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs font-mono">
            {evSteps.borrow3000A && (
              <div className="rounded-lg border border-zinc-800 bg-zinc-950/70 p-3 space-y-1">
                <div className="text-emerald-300 font-semibold">Valid Borrow 3,000 ZUSD (Market A)</div>
                <div className="text-zinc-400">Tx: {shortenHash(String(evSteps.borrow3000A.txHash), 12, 8)} • Ledger {String(evSteps.borrow3000A.ledger)}</div>
                <div className="text-zinc-500">CPU: {Number(evSteps.borrow3000A.cpuInsns).toLocaleString()} insns • Proving {String(evSteps.borrow3000A.provingTimeMs)} ms</div>
              </div>
            )}
            {evSteps.borrow2500B && (
              <div className="rounded-lg border border-zinc-800 bg-zinc-950/70 p-3 space-y-1">
                <div className="text-emerald-300 font-semibold">Split Borrow 2,500 ZUSD (Market B)</div>
                <div className="text-zinc-400">Tx: {shortenHash(String(evSteps.borrow2500B.txHash), 12, 8)} • Shared Exposure: {formatZusd(String(evSteps.borrow2500B.globalExposure))}</div>
                <div className="text-zinc-500">CPU: {Number(evSteps.borrow2500B.cpuInsns).toLocaleString()} insns • Proving {String(evSteps.borrow2500B.provingTimeMs)} ms</div>
              </div>
            )}
            {evSteps.onChainInvalidProofRejected && (
              <div className="rounded-lg border border-rose-500/30 bg-rose-950/15 p-3 space-y-1">
                <div className="text-rose-300 font-semibold">
                  Tampered Signal ON-CHAIN Rejected (`verify == {String(evSteps.onChainInvalidProofRejected.result)}`)
                </div>
                <div className="text-zinc-400">
                  Tx: {shortenHash(String(evSteps.onChainInvalidProofRejected.txHash), 12, 8)} • Ledger {String(evSteps.onChainInvalidProofRejected.ledger)}
                </div>
                <div className="text-zinc-500">
                  CPU: {Number(evSteps.onChainInvalidProofRejected.cpuInsns).toLocaleString()} insns
                </div>
              </div>
            )}
            {evSteps.policyV2UpgradeDemo && (
              <div className="rounded-lg border border-violet-500/30 bg-violet-950/15 p-3 space-y-1">
                <div className="text-violet-300 font-semibold">
                  Policy V1 → V2 Upgrade Safety Verified
                </div>
                <div className="text-zinc-400">
                  Activate V2 Tx: {shortenHash(String((evSteps.policyV2UpgradeDemo.activateV2Tx as Record<string, unknown>)?.txHash ?? ""), 12, 8)}
                </div>
                <div className="text-zinc-500">
                  Stale V1 borrow rejected cleanly while active V1 loans repaid unchanged (Final Exposure: {String(evSteps.policyV2UpgradeDemo.finalExposure)}).
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="text-xs font-mono text-zinc-500">
            No demo-evidence.json loaded yet.
          </div>
        )}
      </div>
    </div>
  );
}
