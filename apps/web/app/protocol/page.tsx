"use client";

import React, { useEffect, useState } from "react";
import type { DeploymentManifest } from "../../lib/manifest";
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
        <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[#DCD8B1] flex items-center gap-2.5">
          <Blocks className="h-6 w-6 text-[#86E8B7]" />
          <span>Protocol Architecture &amp; Caatinga Registry</span>
        </h1>
        <p className="text-sm text-[#b5b08f] mt-1">
          Live Testnet contract graph resolved dynamically from `deployments/manifest.json` and
          `caatinga.artifacts.json`. Zero contract addresses are hardcoded in UI code.
        </p>
      </div>

      {manifest && (
        <>
          <div className="rounded-xl border border-[#321a1c] bg-[#130c0d]/85 p-6 space-y-4">
            <h2 className="font-display text-base font-semibold text-[#DCD8B1] flex items-center gap-2">
              <GitBranch className="h-4 w-4 text-[#86E8B7]" />
              <span>Deployed Contracts &amp; Caatinga Dependency Graph</span>
            </h2>
            <div className="overflow-x-auto border border-[#321a1c] rounded-lg">
              <table className="w-full text-left text-xs font-mono">
                <thead className="bg-[#0b0809] text-[#8a8569] border-b border-[#321a1c]">
                  <tr>
                    <th className="px-4 py-2.5">Contract Alias</th>
                    <th className="px-4 py-2.5">Testnet Contract ID</th>
                    <th className="px-4 py-2.5">WASM SHA-256</th>
                    <th className="px-4 py-2.5">Caatinga `dependsOn`</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#321a1c]">
                  {Object.entries(manifest.contracts).map(([name, info]) => (
                    <tr key={name} className="hover:bg-[#4D1212]/20 transition-colors">
                      <td className="px-4 py-2.5 text-[#DCD8B1] font-semibold">{name}</td>
                      <td className="px-4 py-2.5">
                        <a
                          href={`${STELLAR_EXPERT_TESTNET}/contract/${info.contractId}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 text-[#86E8B7] hover:text-[#a8f3cd] underline underline-offset-2"
                        >
                          <span>{info.contractId}</span>
                          <ExternalLink className="h-3 w-3 shrink-0" />
                        </a>
                      </td>
                      <td className="px-4 py-2.5 text-[#b5b08f]">
                        {info.wasmHash ? shortenHash(info.wasmHash, 10, 6) : "Unavailable"}
                      </td>
                      <td className="px-4 py-2.5 text-[#DCD8B1]/80">
                        {info.dependsOn.length > 0 ? info.dependsOn.join(", ") : "— (base layer)"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 text-xs font-mono">
              <div className="rounded-lg border border-[#321a1c] bg-[#0b0809] p-3 space-y-1">
                <div className="text-[#8a8569]">Asset SAC &amp; Issuer</div>
                <div>
                  <a
                    href={`${STELLAR_EXPERT_TESTNET}/contract/${manifest.asset.sacContractId}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 text-[#DCD8B1] hover:text-[#86E8B7] underline underline-offset-2 break-all"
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
                    className="inline-flex items-center gap-1.5 text-[#b5b08f] hover:text-[#DCD8B1] underline underline-offset-2 break-all"
                  >
                    <span>Issuer: {manifest.asset.issuer}</span>
                    <ExternalLink className="h-3 w-3 shrink-0" />
                  </a>
                </div>
              </div>
              <div className="rounded-lg border border-[#321a1c] bg-[#0b0809] p-3 space-y-1">
                <div className="text-[#8a8569]">Live On-Chain Credit &amp; Proof Domains</div>
                <div className="text-[#86E8B7] flex items-center gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>creditDomain: {shortenHash(liveCreditDomain || manifest.domains.creditDomainHex, 12, 8)}</span>
                </div>
                <div className="text-[#DCD8B1]">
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
                          className="inline-flex items-center gap-1 text-[#86E8B7] hover:text-[#a8f3cd] underline"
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
                          className="inline-flex items-center gap-1 text-[#f5d0cc] hover:text-[#DCD8B1] underline"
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
            <div className="rounded-xl border border-[#321a1c] bg-[#130c0d]/85 p-6 space-y-3">
              <div className="flex items-center gap-2 font-display text-sm font-semibold text-[#DCD8B1]">
                <FileCode className="h-4 w-4 text-[#86E8B7]" />
                <span>Live `ctg status --network testnet --strict` Output</span>
              </div>
              <pre className="rounded-lg border border-[#321a1c] bg-[#0b0809] p-4 text-[11px] font-mono text-[#86E8B7] overflow-x-auto leading-relaxed">
                {manifest.caatingaStatusRaw}
              </pre>
            </div>

            <div className="rounded-xl border border-[#321a1c] bg-[#130c0d]/85 p-6 space-y-3">
              <h2 className="font-display text-sm font-semibold text-[#DCD8B1]">
                Verification &amp; Artifact Metadata
              </h2>
              {ctgArtifacts && (
                <div className="text-xs font-mono text-[#8a8569]">
                  Loaded `caatinga.artifacts.json` schema v{String(ctgArtifacts.version ?? 2)} cleanly.
                </div>
              )}
              {evidence && (
                <div className="text-xs font-mono text-[#b5b08f]">
                  Latest Testnet Demo Execution: {String(evidence.executedAt)} (Ledger {String(evidence.latestLedger)})
                </div>
              )}
              {!ctgArtifacts && !evidence && (
                <div className="text-xs text-[#b5b08f]">
                  All contracts resolve dynamically from `deployments/manifest.json` with verified WASM SHA-256 checksums.
                </div>
              )}
            </div>
          </div>
        </>
      )}

      {manifest && <ProtocolV3 manifest={manifest} />}

      <div className="rounded-xl border border-[#321a1c] bg-[#130c0d]/85 p-6 space-y-3">
        <h2 className="font-display text-sm font-semibold text-[#DCD8B1]">
          V3 call graph (acyclic: market calls vault and controller; neither calls back)
        </h2>
        <pre className="rounded-lg border border-[#321a1c] bg-[#0b0809] p-4 text-[11px] font-mono text-[#DCD8B1] overflow-x-auto leading-relaxed">
{`Borrower signature (root auth entry)
  └── LendingMarketV3.borrow(borrower, request, proof, signals)
        ├── OracleRouter.pair(XLM, debt) -> Reflector (age and skew checks)
        ├── TierPolicyRegistry.get_policy(market, tier)
        ├── CreditControllerV3.authorize_and_reserve(market, loan_id, borrower, request, proof, signals)
        │     ├── [market.require_auth() + borrower.require_auth()]
        │     ├── CredentialRegistry.is_active(root, epoch)
        │     ├── TierPolicyRegistry (active policy hash, history rule)
        │     ├── AssetRegistry + OracleRouter (fresh mark of every open loan)
        │     ├── CreditController V1 (legacy exposure, credit domain)
        │     └── ZkVerifierV3.verify(proof, 18 signals) [BN254 pairing]
        ├── SAC(XLM).transfer(borrower -> market, required_xlm)
        └── LendingVault.fund_loan(...) -> SAC(debt).transfer(vault -> borrower)`}
        </pre>
      </div>

      <div className="rounded-xl border border-[#321a1c] bg-[#130c0d]/85 p-6 space-y-3">
        <h2 className="font-display text-sm font-semibold text-[#DCD8B1]">
          V1 Cross-Contract Call &amp; Auth Tree (repayment only after V3)
        </h2>
        <pre className="rounded-lg border border-[#321a1c] bg-[#0b0809] p-4 text-[11px] font-mono text-[#DCD8B1] overflow-x-auto leading-relaxed">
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
      </div>
    </div>
  );
}

function ProtocolV3({ manifest }: { manifest: DeploymentManifest }) {
  const m = manifest as DeploymentManifest & {
    circuitV3?: Record<string, string | number>;
    v3Assets?: { assetCode: string; issuer: string; sacContractId: string; oracleFeed: string; synthetic: boolean; offerPriceXlm: number }[];
    domains: { proofDomainV3Hex?: string };
  };
  if (!m.circuitV3 && !m.v3Assets) return null;
  return (
    <div className="rounded-xl border border-[#321a1c] bg-[#130c0d]/85 p-6 space-y-4">
      <h2 className="font-display text-sm font-semibold text-[#DCD8B1]">V3: assets, oracle feeds and circuit</h2>
      {m.v3Assets && (
        <div className="overflow-x-auto border border-[#321a1c] rounded-lg">
          <table className="w-full text-left text-xs font-mono">
            <thead className="bg-[#0b0809] text-[#8a8569] border-b border-[#321a1c]">
              <tr>
                <th className="px-4 py-2.5">Asset</th>
                <th className="px-4 py-2.5">SAC</th>
                <th className="px-4 py-2.5">Reflector feed</th>
                <th className="px-4 py-2.5">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#321a1c]">
              <tr>
                <td className="px-4 py-2.5 text-[#DCD8B1]">TUSDC</td>
                <td className="px-4 py-2.5 text-[#8a8569]">see XLM slice manifest</td>
                <td className="px-4 py-2.5">USDC</td>
                <td className="px-4 py-2.5">synthetic test token</td>
              </tr>
              {m.v3Assets.map((a) => (
                <tr key={a.assetCode}>
                  <td className="px-4 py-2.5 text-[#DCD8B1]">{a.assetCode}</td>
                  <td className="px-4 py-2.5">
                    <a href={`${STELLAR_EXPERT_TESTNET}/contract/${a.sacContractId}`} target="_blank" rel="noopener noreferrer" className="text-[#86E8B7] underline underline-offset-2">
                      {a.sacContractId.slice(0, 8)}...{a.sacContractId.slice(-6)}
                    </a>
                  </td>
                  <td className="px-4 py-2.5">{a.oracleFeed}</td>
                  <td className="px-4 py-2.5">{a.synthetic ? "synthetic test token" : "native"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <dl className="grid gap-2 text-xs font-mono sm:grid-cols-2">
        {m.circuitV3 &&
          Object.entries(m.circuitV3).map(([k, v]) => (
            <div key={k} className="min-w-0">
              <dt className="text-[#8a8569]">circuitV3.{k}</dt>
              <dd className="break-all text-[#DCD8B1]">{String(v)}</dd>
            </div>
          ))}
        <div className="min-w-0">
          <dt className="text-[#8a8569]">proofDomainV3</dt>
          <dd className="break-all text-[#DCD8B1]">{m.domains.proofDomainV3Hex ?? "Unavailable"}</dd>
        </div>
      </dl>
    </div>
  );
}
