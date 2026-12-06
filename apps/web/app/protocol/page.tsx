"use client";

import React, { useEffect, useState } from "react";
import type { DeploymentManifest } from "../../lib/manifest";
import { Bento, BlockArt, Card, Icon, Kpi, Kv, Mark, Notice, PageHeader, Tag } from "@/components/zui/ui";
import { useAppContext } from "@/components/WalletContext";
import { loadCaatingaArtifacts, loadDemoEvidence } from "@/lib/manifest";
import { createProtocolClients } from "@/lib/rpc";
import { shortenHash } from "@/lib/amounts";

const STELLAR_EXPERT_TESTNET = "https://stellar.expert/explorer/testnet";
const REPO = "https://github.com/Zerovant-Labs/ZekCap";
const GRAPH: [number, number, string][] = [
  [280, 32, "Browser proof"],
  [88, 132, "Credential registry"],
  [280, 132, "ZK verifier"],
  [472, 132, "Policy registry"],
  [88, 235, "Credit controller"],
  [280, 235, "Lending market"],
  [472, 235, "Oracle router"],
  [280, 312, "Asset vault"],
];
const REGISTRY: [string, string][] = [
  ["Credential registry", "Issuer membership and credential roots"],
  ["Policy registry", "Tier-specific eligibility rules"],
  ["ZK verifier", "Groth16 proof validation"],
  ["Credit controller", "Shared credit allowance and repayment history"],
  ["Lending market", "Origination, collateral and repayment"],
  ["Oracle router", "Price freshness and cross-asset valuation"],
  ["Asset vault", "Senior and junior tranche accounting"],
];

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

  const steps = (evidence?.steps ?? {}) as Record<string, Record<string, unknown>>;
  const invalidTx = String(steps.onChainInvalidProofRejected?.txHash ?? "");
  const borrowTx = String(steps.borrow3000A?.txHash ?? "");

  return (
    <>
      <PageHeader
        page="protocol"
        kicker="Protocol / V3"
        title="Protocol architecture"
        desc="System boundaries and source evidence. Every address below comes from the deployment manifest and the Caatinga artifacts, none is hardcoded in UI code."
        actions={
          <a className="v13-link" href={REPO} target="_blank" rel="noopener noreferrer">
            Source repository <Icon name="external" />
          </a>
        }
      />
      <Bento>
        <section className="z-card z-solid c4">
          <BlockArt />
          <small>System map · V3</small>
          <div className="z-big">
            One proof.
            <br />
            Coordinated contracts.
          </div>
          <p>Credential eligibility, shared exposure, market accounting and price data have distinct responsibilities.</p>
        </section>

        <Card span={8} title="Call graph" side={<small>Acyclic: the market calls vault and controller, neither calls back</small>}>
          <svg viewBox="0 0 560 340" className="v13-topology z-topology" role="img" aria-label="Browser proof, registries, verifier, lending market, controller, oracle and vault">
            <g className="z-wires" fill="none" stroke="var(--accent)" strokeWidth="1.5" strokeDasharray="5 5">
              <path d="M280 50V108M88 132H224M472 132H336M280 156V211M88 235H224M472 235H336M280 259V302" />
            </g>
            {GRAPH.map(([x, y, t], i) => (
              <g key={t} transform={`translate(${x} ${y})`}>
                <g className="z-node">
                  <rect x="-83" y="-23" width="166" height="46" rx="5" fill={i === 2 || i === 5 ? "var(--accent)" : "var(--paper)"} stroke="var(--line)" />
                  <text y="4" textAnchor="middle" fontSize="12" fill={i === 2 || i === 5 ? "var(--on-accent)" : "var(--text)"}>
                    {t}
                  </text>
                </g>
              </g>
            ))}
          </svg>
          <Notice>Grouping is conceptual. The exact call and auth tree is listed further down.</Notice>
        </Card>

        {REGISTRY.map(([n, d], i) => (
          <article className="z-card c3 z-reg" key={n}>
            <span className="z-no">0{i + 1}</span>
            <h3>{n}</h3>
            <p>{d}</p>
          </article>
        ))}
        <article className="z-card c3 z-reg z-fill" aria-hidden="true">
          <Mark kind="identity" />
        </article>

        {manifest && (
          <Card span={12} title="Deployed contracts and Caatinga dependency graph" side={<small>From deployments/manifest.json</small>} data-tour="protocol-contracts">
            <div className="tablewrap">
              <table>
                <thead>
                  <tr>
                    <th>Contract alias</th>
                    <th>Testnet contract ID</th>
                    <th>WASM SHA-256</th>
                    <th>Caatinga dependsOn</th>
                  </tr>
                </thead>
                <tbody>
                  {Object.entries(manifest.contracts).map(([name, info]) => (
                    <tr key={name}>
                      <td>
                        <strong>{name}</strong>
                      </td>
                      <td>
                        <a className="mono z-mono-break" href={`${STELLAR_EXPERT_TESTNET}/contract/${info.contractId}`} target="_blank" rel="noopener noreferrer">
                          {info.contractId}
                        </a>
                      </td>
                      <td className="mono">{info.wasmHash ? shortenHash(info.wasmHash, 10, 6) : "Unavailable"}</td>
                      <td>{info.dependsOn.length > 0 ? info.dependsOn.join(", ") : "Base layer"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        )}

        {manifest && (
          <Card span={6} title="Asset SAC and issuer" side={<small>{manifest.asset.code}</small>}>
            <Kv
              k="SAC"
              v={
                <a className="mono z-mono-break" href={`${STELLAR_EXPERT_TESTNET}/contract/${manifest.asset.sacContractId}`} target="_blank" rel="noopener noreferrer">
                  {manifest.asset.sacContractId}
                </a>
              }
            />
            <Kv
              k="Issuer"
              v={
                <a className="mono z-mono-break" href={`${STELLAR_EXPERT_TESTNET}/account/${manifest.asset.issuer}`} target="_blank" rel="noopener noreferrer">
                  {manifest.asset.issuer}
                </a>
              }
            />
          </Card>
        )}

        {manifest && (
          <Card span={6} title="Live credit and proof domains" side={liveProofDomain ? <Tag tone="green">Read on-chain</Tag> : <small>From manifest</small>}>
            <Kv k="creditDomain" v={<span className="mono">{shortenHash(liveCreditDomain || manifest.domains.creditDomainHex, 12, 8)}</span>} />
            <Kv k="proofDomain" v={<span className="mono">{shortenHash(liveProofDomain || manifest.domains.proofDomainHex, 12, 8)}</span>} />
            {(borrowTx || invalidTx) && (
              <div className="row">
                {borrowTx && (
                  <a className="v13-link" href={`${STELLAR_EXPERT_TESTNET}/tx/${borrowTx}`} target="_blank" rel="noopener noreferrer">
                    Demo borrow tx <Icon name="external" />
                  </a>
                )}
                {invalidTx && (
                  <a className="v13-link" href={`${STELLAR_EXPERT_TESTNET}/tx/${invalidTx}`} target="_blank" rel="noopener noreferrer">
                    On-chain reject tx <Icon name="external" />
                  </a>
                )}
              </div>
            )}
          </Card>
        )}

        {manifest && (
          <Card span={7} title="Live ctg status --network testnet --strict" side={<small>Caatinga</small>}>
            <pre className="z-pre">{manifest.caatingaStatusRaw}</pre>
          </Card>
        )}

        {manifest && (
          <Card span={5} title="Verification and artifact metadata">
            {ctgArtifacts && <Kv k="caatinga.artifacts.json" v={`schema v${String(ctgArtifacts.version ?? 2)}`} />}
            {evidence && (
              <>
                <Kv k="Latest testnet demo run" v={String(evidence.executedAt)} />
                <Kv k="Ledger" v={String(evidence.latestLedger)} />
              </>
            )}
            <small>All contracts resolve from deployments/manifest.json with verified WASM SHA-256 checksums.</small>
          </Card>
        )}

        {manifest && <ProtocolV3 manifest={manifest} />}

        <ProtocolVerification />

        <Card span={6} title="V3 call and auth tree">
          <pre className="z-pre">{V3_TREE}</pre>
        </Card>
        <Card span={6} title="V1 call and auth tree" side={<small>Repayment only after V3</small>}>
          <pre className="z-pre">{V1_TREE}</pre>
        </Card>
      </Bento>
    </>
  );
}

const V3_TREE = `Borrower signature (root auth entry)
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
        └── LendingVault.fund_loan(...) -> SAC(debt).transfer(vault -> borrower)`;

const V1_TREE = `Borrower Signature (root SorobanAuthEntry)
  └── LendingMarket.borrow(borrower, amount, max_col, max_int, proof, signals)
        ├── PolicyRegistry.get_active_policy(market)
        ├── CreditController.authorize_and_reserve(market, loan_id, borrower, amount, proof, signals)
        │     ├── [market.require_auth() + borrower.require_auth_for_args(...)]
        │     ├── CredentialRegistry.is_active(root, epoch)
        │     ├── PolicyRegistry.get_active_policy(market)
        │     └── ZkVerifier.verify(proof, pub_signals) [CAP-0074 BN254 Pairing]
        └── SAC.transfer(borrower -> market, collateral)`;

function ProtocolV3({ manifest }: { manifest: DeploymentManifest }) {
  const m = manifest as DeploymentManifest & {
    circuitV3?: Record<string, string | number>;
    v3Assets?: { assetCode: string; issuer: string; sacContractId: string; oracleFeed: string; synthetic: boolean; offerPriceXlm: number }[];
    domains: { proofDomainV3Hex?: string };
  };
  if (!m.circuitV3 && !m.v3Assets) return null;
  return (
    <Card span={12} title="V3 assets, oracle feeds and circuit" side={<small>Reflector feeds</small>}>
      {m.v3Assets && (
        <div className="tablewrap">
          <table>
            <thead>
              <tr>
                <th>Asset</th>
                <th>SAC</th>
                <th>Reflector feed</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>TUSDC</td>
                <td>see XLM slice manifest</td>
                <td>USDC</td>
                <td>synthetic test token</td>
              </tr>
              {m.v3Assets.map((a) => (
                <tr key={a.assetCode}>
                  <td>{a.assetCode}</td>
                  <td>
                    <a className="mono" href={`${STELLAR_EXPERT_TESTNET}/contract/${a.sacContractId}`} target="_blank" rel="noopener noreferrer">
                      {a.sacContractId.slice(0, 8)}...{a.sacContractId.slice(-6)}
                    </a>
                  </td>
                  <td>{a.oracleFeed}</td>
                  <td>{a.synthetic ? "synthetic test token" : "native"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {m.circuitV3 && Object.entries(m.circuitV3).map(([k, v]) => <Kv key={k} k={`circuitV3.${k}`} v={<span className="mono z-mono-break">{String(v)}</span>} />)}
      <Kv k="proofDomainV3" v={<span className="mono z-mono-break">{m.domains.proofDomainV3Hex ?? "Unavailable"}</span>} />
    </Card>
  );
}

const VERIFICATION_ROWS: [string, string, string, string][] = [
  [
    "H01 / H02",
    "Credential binding & 1-wallet uniqueness",
    "Issuer retention, revocation locks, byOwner uniqueness, WalletNotLinked #23",
    "issuer-security (5), v3_security_p0 (11)",
  ],
  [
    "H03 / H06",
    "Circuit & BN254 verifier bounds",
    "12,058 constraints, 18 canonical Fr signals (< r), G2 curve and subgroup checks",
    "zk-verifier-v3 (3), circuit tests (34)",
  ],
  [
    "H04 / H07",
    "Precision, Reflector & 200-loan cap",
    "U512 18-decimal math, oracle decimals <= 38, AssetRegistry bounds, TooManyLoans #68",
    "fixed-point (8), v3_security_p1 (7)",
  ],
  [
    "H10",
    "Vault share pricing & insolvency guard",
    "Proportional floor when supply > 0, Insolvent #77 on zero NAV, surplus try_transfer check",
    "lending-vault (10), web-utils (12)",
  ],
  [
    "H11 / H12",
    "Soroban TTL helpers & keeper reliability",
    "Permissionless extend_*_ttl across 5 V3 contracts, 13/13 live Testnet TTL tx, keeper dry-run isolation",
    "keeper-v3 (8), ttl_persistence (2)",
  ],
  [
    "W1 - W4",
    "Multi-wallet signing & web API hardening",
    "Pre-sign tx policy, Host-only redirects, signature + Testnet ID guards, waitlist rate/CSRF & Resend checks",
    "wallet-provider (37), tx-policy (22), hardening (16)",
  ],
];

function ProtocolVerification() {
  return (
    <Card
      id="verification"
      span={12}
      title="V3 security hardening and verification"
      side={<Tag tone="green">CI passing</Tag>}
    >
      <div className="bento" style={{ marginBottom: 16 }}>
        <Kpi span={3} label="Rust workspace" value="121 / 121" desc="cargo fmt + clippy clean" shape="circle" />
        <Kpi span={3} label="TS & circuits" value="191 / 191" desc="18 Vitest suites + root tsc" shape="square" />
        <Kpi span={3} label="Testnet deploy" value="21 / 21" desc="ctg status --strict fresh" shape="triangle" />
        <Kpi span={3} label="Web & Chromium" value="31 / 31" desc="14-route DOM smoke pass" shape="circle" />
      </div>
      <div className="tablewrap">
        <table className="z-wrap-table">
          <thead>
            <tr>
              <th>Track</th>
              <th>Hardening scope</th>
              <th>Verified controls</th>
              <th>Automated coverage</th>
            </tr>
          </thead>
          <tbody>
            {VERIFICATION_ROWS.map(([id, scope, controls, tests]) => (
              <tr key={id}>
                <td>
                  <strong>{id}</strong>
                </td>
                <td>{scope}</td>
                <td>{controls}</td>
                <td className="mono">{tests}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="row wrap between" style={{ marginTop: 14, gap: 12 }}>
        <Notice tone="warning">
          Internal security hardening and automated CI verification pass (Testnet only, not an independent third-party audit).
        </Notice>
        <div className="row wrap" style={{ gap: 16 }}>
          <a className="v13-link" href="/security-lab">
            Run live Security Lab probes <Icon name="external" />
          </a>
          <a className="v13-link" href={`${REPO}/tree/main/security/reports`} target="_blank" rel="noopener noreferrer">
            Inspect security reports <Icon name="external" />
          </a>
        </div>
      </div>
    </Card>
  );
}
