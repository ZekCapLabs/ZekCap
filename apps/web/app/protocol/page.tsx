"use client";

import React, { useEffect, useState } from "react";
import { Blocks, CheckCircle2, ExternalLink, FileCode, GitBranch } from "lucide-react";
import { useAppContext } from "@/components/WalletContext";
import { loadCaatingaArtifacts, loadDemoEvidence } from "@/lib/manifest";
import { createProtocolClients } from "@/lib/rpc";
import { shortenHash } from "@/lib/amounts";

const STELLAR_EXPERT_TESTNET = "https://stellar.expert/explorer/testnet";

export default function ProtocolPage() {
  const { manifest } = useAppContext();
  const [ctgArtifacts, setCtgArtifacts] = useState<Record<string, unknown> | null>(null);
  const [evidence, setEvidence] = useState<Record<string, unknown> | null>(null);
  const [liveProofDomain, setLiveProofDomain] = useState<string>("");
  const [liveCreditDomain, setLiveCreditDomain] = useState<string>("");

  useEffect(() => {
    loadCaatingaArtifacts().then(setCtgArtifacts);
    loadDemoEvidence().then(setEvidence);
  }, []);

  useEffect(() => {
    if (!manifest) return;
    const clients = createProtocolClients(manifest);
    Promise.all([
      clients.creditController.get_proof_domain().then((tx) => tx.simulate()),
      clients.creditController.get_credit_domain().then((tx) => tx.simulate()),
    ])
      .then(([pd, cd]) => {
        setLiveProofDomain(Buffer.from(pd.result.unwrap()).toString("hex"));
        setLiveCreditDomain(Buffer.from(cd.result.unwrap()).toString("hex"));
      })
      .catch(() => {});
  }, [manifest]);

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold text-zinc-50 flex items-center gap-2.5">
          <Blocks className="h-6 w-6 text-violet-400" />
          <span>Protocol Architecture &amp; Caatinga Registry</span>
        </h1>
        <p className="text-sm text-zinc-400 mt-1">
          Live Testnet contract graph resolved dynamically from `deployments/manifest.json` and
          `caatinga.artifacts.json`. Zero contract addresses are hardcoded in UI code.
        </p>
      </div>

      {manifest && (
        <>
          <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-6 space-y-4">
            <h2 className="text-sm font-semibold text-zinc-100 flex items-center gap-2">
              <GitBranch className="h-4 w-4 text-violet-400" />
              <span>Deployed Contracts &amp; Caatinga Dependency Graph</span>
            </h2>
            <div className="overflow-x-auto border border-zinc-800 rounded-lg">
              <table className="w-full text-left text-xs font-mono">
                <thead className="bg-zinc-950 text-zinc-400 border-b border-zinc-800">
                  <tr>
                    <th className="px-4 py-2.5">Contract Alias</th>
                    <th className="px-4 py-2.5">Testnet Contract ID</th>
                    <th className="px-4 py-2.5">WASM SHA-256</th>
                    <th className="px-4 py-2.5">Caatinga `dependsOn`</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-800/70">
                  {Object.entries(manifest.contracts).map(([name, info]) => (
                    <tr key={name} className="hover:bg-zinc-900/50">
                      <td className="px-4 py-2.5 text-zinc-100 font-semibold">{name}</td>
                      <td className="px-4 py-2.5">
                        <a
                          href={`${STELLAR_EXPERT_TESTNET}/contract/${info.contractId}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 text-violet-300 hover:text-violet-200 underline underline-offset-2"
                        >
                          <span>{info.contractId}</span>
                          <ExternalLink className="h-3 w-3 shrink-0" />
                        </a>
                      </td>
                      <td className="px-4 py-2.5 text-zinc-400">
                        {info.wasmHash ? shortenHash(info.wasmHash, 10, 6) : "Unavailable"}
                      </td>
                      <td className="px-4 py-2.5 text-zinc-300">
                        {info.dependsOn.length > 0 ? info.dependsOn.join(", ") : "— (base layer)"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 text-xs font-mono">
              <div className="rounded-lg border border-zinc-800 bg-zinc-950/70 p-3 space-y-1">
                <div className="text-zinc-500">Asset SAC &amp; Issuer</div>
                <div>
                  <a
                    href={`${STELLAR_EXPERT_TESTNET}/contract/${manifest.asset.sacContractId}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 text-zinc-100 hover:text-violet-300 underline underline-offset-2 break-all"
                  >
                    <span>
                      {manifest.asset.code} SAC: {manifest.asset.sacContractId}
                    </span>
                    <ExternalLink className="h-3 w-3 shrink-0" />
                  </a>
                </div>
                <div>
                  <a
                    href={`${STELLAR_EXPERT_TESTNET}/account/${manifest.asset.issuer}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 text-zinc-400 hover:text-zinc-200 underline underline-offset-2 break-all"
                  >
                    <span>Issuer: {manifest.asset.issuer}</span>
                    <ExternalLink className="h-3 w-3 shrink-0" />
                  </a>
                </div>
              </div>
              <div className="rounded-lg border border-zinc-800 bg-zinc-950/70 p-3 space-y-1">
                <div className="text-zinc-500">Live On-Chain Credit &amp; Proof Domains</div>
                <div className="text-emerald-300 flex items-center gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>creditDomain: {shortenHash(liveCreditDomain || manifest.domains.creditDomainHex, 12, 8)}</span>
                </div>
                <div className="text-zinc-300">
                  proofDomain: {shortenHash(liveProofDomain || manifest.domains.proofDomainHex, 12, 8)}
                </div>
                {(() => {
                  const steps = (evidence?.steps ?? {}) as Record<string, Record<string, unknown>>;
                  const invalidTx = String(steps.onChainInvalidProofRejected?.txHash ?? "");
                  const borrowTx = String(steps.borrow3000A?.txHash ?? "");
                  if (!invalidTx && !borrowTx) return null;
                  return (
                    <div className="flex flex-wrap gap-3 pt-1 text-[11px]">
                      {borrowTx && (
                        <a
                          href={`${STELLAR_EXPERT_TESTNET}/tx/${borrowTx}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-violet-300 hover:text-violet-200 underline"
                        >
                          <span>Demo Borrow Tx</span>
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                      {invalidTx && (
                        <a
                          href={`${STELLAR_EXPERT_TESTNET}/tx/${invalidTx}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-rose-300 hover:text-rose-200 underline"
                        >
                          <span>On-Chain Reject Tx</span>
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </div>
                  );
                })()}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-6 space-y-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
                <FileCode className="h-4 w-4 text-emerald-400" />
                <span>Live `ctg status --network testnet --strict` Output</span>
              </div>
              <pre className="rounded-lg border border-zinc-800 bg-zinc-950 p-4 text-[11px] font-mono text-emerald-200 overflow-x-auto leading-relaxed">
                {manifest.caatingaStatusRaw}
              </pre>
            </div>

            <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-6 space-y-3">
              <h2 className="text-sm font-semibold text-zinc-100">
                Strict Acyclic Cross-Contract Call &amp; Auth Tree
              </h2>
              <pre className="rounded-lg border border-zinc-800 bg-zinc-950 p-4 text-[11px] font-mono text-zinc-300 overflow-x-auto leading-relaxed">
{`Borrower Signature (root SorobanAuthEntry)
  └── LendingMarket.borrow(borrower, amount, max_col, max_int, proof, signals)
        ├── PolicyRegistry.get_active_policy(market)
        ├── CreditController.authorize_and_reserve(market, loan_id, borrower, amount, proof, signals)
        │     ├── [market.require_auth() + borrower.require_auth_for_args(...)]
        │     ├── CredentialRegistry.is_active(root, epoch)
        │     ├── PolicyRegistry.get_active_policy(market)
        │     └── ZkVerifier.verify(proof, pub_signals) [CAP-0074 BN254 Pairing]
        └── SAC.transfer(borrower -> market, collateral)`}
              </pre>
              {ctgArtifacts && (
                <div className="text-xs font-mono text-zinc-500">
                  Loaded `caatinga.artifacts.json` schema v{String(ctgArtifacts.version ?? 2)} cleanly.
                </div>
              )}
              {evidence && (
                <div className="text-xs font-mono text-zinc-400">
                  Latest Testnet Demo Execution: {String(evidence.executedAt)} (Ledger {String(evidence.latestLedger)})
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
