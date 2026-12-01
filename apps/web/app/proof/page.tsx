"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { CheckCircle2, Copy, Cpu, FileCheck2 } from "lucide-react";
import { useAppContext } from "@/components/WalletContext";
import {
  loadCircuitArtifactManifest,
  type CircuitArtifactManifest,
} from "@/lib/manifest";
import {
  buildBrowserWitnessInput,
  randomNonceDecimal,
} from "@/lib/passport";
import { createProtocolClients } from "@/lib/rpc";
import { shortenHash } from "@/lib/amounts";
import { safeRandomId } from "@/lib/crypto-safe";
import type {
  ProverWorkerError,
  ProverWorkerProgress,
  ProverWorkerSuccess,
} from "@/workers/prover.worker";

const PUBLIC_SIGNAL_LABELS = [
  "0: root (Issuer Merkle root)",
  "1: credit_id (Pseudonymous ID)",
  "2: allowance (Global cap)",
  "3: policy_hash (Active market policy)",
  "4: amount (Requested principal)",
  "5: market_binding (XDR ScVal SHA-256)",
  "6: borrower_binding (XDR ScVal SHA-256)",
  "7: nonce (Non-zero per-borrow)",
  "8: nullifier (Replay prevention)",
  "9: epoch (UTC day index)",
  "10: domain (Poseidon3 proof_domain)",
];

export default function ProofWorkbenchPage() {
  const { manifest, wallet, passport, ledgerEpoch } = useAppContext();
  const [circuitMan, setCircuitMan] = useState<CircuitArtifactManifest | null>(null);
  const [onChainVkHex, setOnChainVkHex] = useState<string>("");
  const [marketKey, setMarketKey] = useState<"A" | "B">("A");
  const [stage, setStage] = useState<string | null>(null);
  const [proving, setProving] = useState(false);
  const [output, setOutput] = useState<ProverWorkerSuccess | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    loadCircuitArtifactManifest().then(setCircuitMan).catch(() => {});
  }, []);

  useEffect(() => {
    if (!manifest) return;
    const clients = createProtocolClients(manifest);
    clients.zkVerifier
      .vk_metadata()
      .then((tx) => tx.simulate())
      .then((sim) => {
        const [, vkHashBytes] = sim.result;
        setOnChainVkHex(Buffer.from(vkHashBytes).toString("hex"));
      })
      .catch(() => {});
  }, [manifest]);

  const handleRunProof = async () => {
    if (!manifest || !passport) {
      setError("Load a local ZK Passport (or Ephemeral Lab passport) on /passport first.");
      return;
    }
    setProving(true);
    setError(null);
    setStage("Fetching active policy & verifying circuit artifact integrity...");
    try {
      const targetId =
        marketKey === "A"
          ? manifest.contracts.marketA.contractId
          : manifest.contracts.marketB.contractId;
      const clients = createProtocolClients(manifest);
      const polSim = await (
        await clients.policyRegistry.get_active_policy({ market: targetId })
      ).simulate();
      const policy = polSim.result.unwrap();
      const addr = wallet?.address || manifest.asset.issuer;

      const witnessInput = await buildBrowserWitnessInput({
        cred: passport,
        creditDomainHex: manifest.domains.creditDomainHex,
        borrowerAddress: addr,
        policy: {
          marketAddress: targetId,
          version: policy.version,
          minIncome: policy.min_income,
          maxDtiBps: policy.max_dti_bps,
          minAssets: policy.min_assets,
          collateralBps: policy.collateral_bps,
          aprBps: policy.apr_bps,
          durationSeconds: policy.duration_seconds,
          maxPrincipal: policy.max_principal,
        },
        amount: 30_000_000_000n,
        nonce: randomNonceDecimal(),
        epoch: ledgerEpoch,
      });

      const worker = new Worker(new URL("../../workers/prover.worker.ts", import.meta.url));
      const reqId = safeRandomId();
      const res = await new Promise<ProverWorkerSuccess>((resolve, reject) => {
        worker.onmessage = (e: MessageEvent<ProverWorkerProgress | ProverWorkerSuccess | ProverWorkerError>) => {
          if (e.data.requestId !== reqId) return;
          if (e.data.type === "progress") setStage(e.data.message);
          else if (e.data.type === "success") {
            worker.terminate();
            resolve(e.data);
          } else {
            worker.terminate();
            reject(new Error(e.data.error));
          }
        };
        worker.postMessage({ requestId: reqId, witnessInput });
      });
      setOutput(res);
      setStage(null);
    } catch (err: unknown) {
      setStage(null);
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setProving(false);
    }
  };

  const vkMatchesOnChain =
    circuitMan && onChainVkHex
      ? circuitMan.artifacts.verificationKey.sha256.toLowerCase() === onChainVkHex.toLowerCase()
      : null;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-zinc-50">ZK Proof Workbench</h1>
        <p className="text-sm text-zinc-400 mt-1">
          Inspect WASM/ZKEY SHA-256 verification against on-chain `zk-verifier.vk_metadata()` and
          examine the 11 canonical BN254 `Fr` public signals generated inside the browser Web Worker.
        </p>
      </div>

      {circuitMan && (
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-5 space-y-3 text-xs font-mono">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-sans font-semibold text-zinc-100 flex items-center gap-2">
              <FileCheck2 className="h-4 w-4 text-emerald-400" />
              Circuit `{circuitMan.circuitName}` ({circuitMan.nonLinearConstraints.toLocaleString("en-US")} R1CS constraints, {circuitMan.nPublic} signals)
            </span>
            {vkMatchesOnChain && (
              <span className="px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-emerald-300">
                On-Chain `vk_metadata()` SHA-256 Exact Match
              </span>
            )}
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-zinc-400">
            <div>
              <span className="text-zinc-500">WASM SHA-256 ({(circuitMan.artifacts.wasm.bytes / 1e6).toFixed(2)} MB):</span>
              <div className="text-zinc-200">{shortenHash(circuitMan.artifacts.wasm.sha256, 12, 8)}</div>
            </div>
            <div>
              <span className="text-zinc-500">ZKEY SHA-256 ({(circuitMan.artifacts.zkey.bytes / 1e6).toFixed(2)} MB):</span>
              <div className="text-zinc-200">{shortenHash(circuitMan.artifacts.zkey.sha256, 12, 8)}</div>
            </div>
            <div>
              <span className="text-zinc-500">Verification Key SHA-256:</span>
              <div className="text-zinc-200">{shortenHash(circuitMan.artifacts.verificationKey.sha256, 12, 8)}</div>
            </div>
          </div>
        </div>
      )}

      <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <select
              value={marketKey}
              onChange={(e) => setMarketKey(e.target.value as "A" | "B")}
              className="rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs font-mono text-zinc-100"
            >
              <option value="A">Market A Active Policy</option>
              <option value="B">Market B Active Policy</option>
            </select>
            <button
              onClick={handleRunProof}
              disabled={proving || !passport}
              className="inline-flex items-center gap-2 rounded-lg bg-violet-600 hover:bg-violet-500 disabled:opacity-40 px-4 py-2 text-xs font-medium text-white"
            >
              <Cpu className="h-3.5 w-3.5" />
              <span>{proving ? "Generating..." : "Run Sample 3,000 ZUSD Proof in Worker"}</span>
            </button>
          </div>
          {!passport && (
            <Link href="/passport" className="text-xs text-violet-400 hover:underline">
              Create or import a passport on /passport first
            </Link>
          )}
        </div>

        {stage && <div className="text-xs font-mono text-violet-300">{stage}</div>}
        {error && (
          <div className="p-3 rounded-lg border border-rose-500/30 bg-rose-950/30 text-xs text-rose-200">
            {error}
          </div>
        )}

        {output && (
          <div className="space-y-4 pt-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono text-emerald-300">
              <span className="flex items-center gap-1.5">
                <CheckCircle2 className="h-4 w-4" />
                Verified locally via snarkjs • {output.provingTimeMs} ms ({output.sorobanSignalsHex.length} signals)
              </span>
              <button
                onClick={() =>
                  navigator.clipboard.writeText(
                    JSON.stringify(
                      { proof: output.sorobanProofHex, publicSignalsHex: output.sorobanSignalsHex },
                      null,
                      2
                    )
                  )
                }
                className="inline-flex items-center gap-1 text-zinc-300 hover:text-white border border-zinc-700 rounded px-2 py-1"
              >
                <Copy className="h-3 w-3" /> Copy Soroban Payload
              </button>
            </div>

            <div className="overflow-x-auto border border-zinc-800 rounded-lg">
              <table className="w-full text-left text-xs font-mono">
                <thead className="bg-zinc-950 text-zinc-400 border-b border-zinc-800">
                  <tr>
                    <th className="px-3 py-2">Signal</th>
                    <th className="px-3 py-2">32-Byte Big-Endian BN254 Fr</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-800/70">
                  {output.sorobanSignalsHex.map((hex, i) => (
                    <tr key={i}>
                      <td className="px-3 py-2 text-zinc-300">{PUBLIC_SIGNAL_LABELS[i]}</td>
                      <td className="px-3 py-2 text-violet-300">0x{hex}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
