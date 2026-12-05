"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useAppContext } from "@/components/WalletContext";
import { PassportLoader } from "@/components/zui/PassportLoader";
import { ArrowLink, Bar, BlockArt, Card, Gem, Icon, Kv, Notice, PageHeader, PassportCard, Tag } from "@/components/zui/ui";
import { attributesV3, screenTier, SCREEN_LABELS, setPassportV3, usePassportV3 } from "@/lib/passport-v3";
import { useV3Account } from "@/lib/v3-account";
import {
  DAY,
  TIERS,
  USD,
  controllerClient,
  explainV3Error,
  explorerTx,
  fmtDate,
  formatUsd,
  hasV3,
  tierGates,
} from "@/lib/v3";
import { PUBLIC_SIGNAL_NAMES_V3 } from "../../../../sdk/credentials/v3";

interface ArtifactManifest {
  circuitName: string;
  nonLinearConstraints: number;
  nPublic: number;
  artifacts: Record<string, { path?: string; bytes: number; sha256: string }>;
}

const FLAG_NAMES = ["Identity verified", "Income verified", "No delinquency on file"];

export default function ProfilePage() {
  const { manifest, wallet, walletBusy, connectWallet, ledgerEpoch } = useAppContext();
  const passport = usePassportV3();
  const account = useV3Account(manifest, wallet?.address ?? null, passport);
  const [reveal, setReveal] = useState(false);
  const [artifacts, setArtifacts] = useState<ArtifactManifest | null>(null);
  const [studio, setStudio] = useState(false);
  useEffect(() => {
    if (window.location.hash === "#proof") setStudio(true);
  }, []);
  const [linkMsg, setLinkMsg] = useState<string | null>(null);

  useEffect(() => {
    fetch("/artifacts/v3/manifest.json", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then(setArtifacts)
      .catch(() => setArtifacts(null));
  }, []);

  const gates = useMemo(() => tierGates(account.history), [account.history]);
  const attrs = passport ? attributesV3(passport) : null;
  const eligibility = useMemo(() => {
    if (!passport) return [];
    return TIERS.map((t) => ({
      tier: t,
      fails: screenTier(passport, t.terms, {
        requestUsd: 100n * USD,
        priorRiskUsd: account.riskUsd ?? 0n,
        duration: 30n * DAY,
        epoch: ledgerEpoch,
      }),
    }));
  }, [passport, account.riskUsd, ledgerEpoch]);

  const owner = passport?.envelope.owner;
  const bound = owner && BigInt("0x" + owner.bindingHex) !== 0n;
  const otherOwner = bound && wallet && owner?.address && owner.address !== wallet.address ? owner.address : null;

  const unlink = async () => {
    if (!hasV3(manifest) || !wallet || !otherOwner) return;
    setLinkMsg(null);
    try {
      const tx = await controllerClient(manifest, wallet.address).unlink_wallet({ by: wallet.address, owner: otherOwner, wallet: wallet.address });
      const sent = await tx.signAndSend();
      sent.result.unwrap();
      setLinkMsg(`Unlinked. ${explorerTx(sent.sendTransactionResponse?.hash ?? "")}`);
    } catch (e) {
      setLinkMsg(explainV3Error(e));
    }
  };

  const current = [...gates].reverse().find((g) => g.unlocked);
  const h = account.history;

  return (
    <>
      <PageHeader
        page="passport"
        kicker="Identity / Credential"
        title="Credit passport"
        desc="Passport and credit history: your credit identity, privacy boundary and repayment reputation."
        actions={
          passport ? (
            <button type="button" className="small" onClick={() => setPassportV3(null)}>
              Remove from this browser
            </button>
          ) : (
            <ArrowLink href="/onboarding">Getting started</ArrowLink>
          )
        }
      />
      <div className="bento">
        <section className="z-card z-solid c5 z-stage">
          <BlockArt />
          <Tag tone={passport ? "green" : ""}>{passport ? "Passport loaded" : "Not loaded"}</Tag>
          <PassportCard
            bottomLeft={passport ? passport.envelope.subjectRef.toUpperCase().slice(0, 22) : "NOT LOADED"}
            bottomRight={passport ? `${(current?.tier.name ?? "Quartz").toUpperCase()} / ${Number((current?.tier ?? TIERS[0]).terms.collateralBps) / 100}%` : "PROOF REQUIRED"}
          />
          <div>
            <h2>Private witness. Public proof.</h2>
            <small>V3 · Stellar Testnet</small>
          </div>
        </section>

        <div className="c7 z-stack">
          <Card span={12} title="Identity, without exposure" side={<small>Credential</small>} data-tour="passport-import">
            {!passport && <PassportLoader />}
            {passport && attrs && (
              <>
                <Kv k="Credential schema" v="V3" />
                <Kv k="Issuer" v={<span className="z-mono-break">{passport.envelope.issuerAddress}</span>} />
                <Kv k="Root version" v={String(passport.envelope.rootVersion)} />
                <Kv k="Issued (UTC day)" v={`${attrs.issuanceEpoch} (${fmtDate(Number(attrs.issuanceEpoch) * 86400)})`} />
                <Kv k="Expires (UTC day)" v={`${attrs.expiryEpoch} (${fmtDate(Number(attrs.expiryEpoch) * 86400)})`} />
                <Kv k="Credit limit (public in every proof)" v={formatUsd(attrs.allowance, 0)} />
                <Kv k="Owner" v={bound ? <span className="z-mono-break">{owner!.address ?? "bound"}</span> : "Unbound demo passport"} />
                <Kv k="Storage" v="This browser only" />
                <button type="button" className="ghost small" onClick={() => setReveal((r) => !r)} aria-pressed={reveal}>
                  <Icon name="lock" /> {reveal ? "Hide private values" : "Show private values (this screen only)"}
                </button>
                {reveal && (
                  <div className="z-reveal">
                    <Kv k="Monthly income" v={formatUsd(attrs.income, 0)} />
                    <Kv k="Monthly debt" v={formatUsd(attrs.monthlyDebt, 0)} />
                    <Kv k="Liquid assets" v={formatUsd(attrs.liquidAssets, 0)} />
                    <Kv k="Total assets" v={formatUsd(attrs.totalAssets, 0)} />
                    <Kv k="Liabilities" v={formatUsd(attrs.liabilities, 0)} />
                    <Kv k="Relationship since" v={fmtDate(Number(attrs.relationshipStartEpoch) * 86400)} />
                    <Kv k="Flags" v={FLAG_NAMES.filter((_, i) => (attrs.riskFlags >> BigInt(i)) & 1n).join(", ") || "none"} />
                  </div>
                )}
                <Notice>
                  The issuer knows these values: it attested them. The chain never sees them. Never enter real financial data.
                </Notice>
              </>
            )}
          </Card>

          <Card span={12} title="Privacy boundary">
            <div className="z-split">
              <div>
                <small>Private witness</small>
                <strong>Income, debt, assets, secret</strong>
              </div>
              <div>
                <small>Public output</small>
                <strong>Credit ID, allowance, loan data</strong>
              </div>
            </div>
            <Kv k="Proof system" v="Groth16 / BN254" />
            <Kv k="Public signals" v={`${PUBLIC_SIGNAL_NAMES_V3.length} in V3`} />
            <small>
              The issuer can know the original credential data. Your loans are linkable to each other through the public credit ID, and the
              credit limit and loan sizes are public. The proof is not blanket anonymity.
            </small>
          </Card>

          <Card span={12} title="Wallet access">
            {wallet ? (
              <div className="row between">
                <Icon name="wallet" />
                <span className="z-grow z-mono-break">{wallet.address}</span>
                <Tag tone="violet">{otherOwner ? "Linked" : bound ? "Owner" : "Connected"}</Tag>
              </div>
            ) : (
              <button type="button" className="primary" onClick={() => void connectWallet()} disabled={walletBusy}>
                {walletBusy ? "Connecting…" : "Connect wallet"}
              </button>
            )}
            <p>Network: {manifest?.networkPassphrase ?? "unknown"}. A connected wallet is not a verification.</p>
            {otherOwner && (
              <>
                <p>
                  This passport belongs to <span className="z-mono-break">{otherOwner}</span>. Linking another wallet needs signatures from both
                  wallets in one transaction (<code>link_wallet</code>), which a single browser wallet cannot give. Use the Stellar CLI with both
                  keys, or borrow from the owner wallet. Either wallet can remove a link alone.
                </p>
                <div>
                  <button type="button" className="small" onClick={unlink}>
                    Unlink this wallet
                  </button>
                </div>
                {linkMsg && <small>{linkMsg}</small>}
              </>
            )}
          </Card>

          {passport && (
            <Card span={12} title="Eligibility, checked locally" side={<small>Nothing is sent</small>}>
              <small>For a $100 loan over 30 days with your current booked credit, computed in this browser.</small>
              {eligibility.map(({ tier, fails }, i) => (
                <div className="row between z-elig" key={tier.id}>
                  <span className="row">
                    <Gem i={i} />
                    <strong>{tier.name}</strong>
                  </span>
                  <small className={fails.length ? "amber" : "green"}>
                    {fails.length ? fails.map((f) => SCREEN_LABELS[f] ?? f).join("; ") : "Passport passes"}
                  </small>
                </div>
              ))}
            </Card>
          )}

          <Card span={12} title="Credit progression" side={<small>From your on-chain record</small>} className="z-progress">
            <div className="tier-track">
              {gates.map((g, i) => (
                <div className={`tier-point ${g.unlocked ? "unlocked" : ""}`} key={g.tier.id} title={g.reason ?? undefined}>
                  <Gem i={i} />
                  <strong>{Number(g.tier.terms.collateralBps) / 100}%</strong>
                  <small>{g.tier.name}</small>
                  <small>{g.unlocked ? "Unlocked" : "Locked"}</small>
                </div>
              ))}
            </div>
            {!passport && <small>Load a passport to read its history.</small>}
            {gates
              .filter((g) => g.tier.terms.minCount > 0n)
              .map((g) => {
                const t = g.tier.terms;
                const vol = h ? h.qualified_principal_usd : 0n;
                const cnt = h ? BigInt(h.qualifying_count) : 0n;
                const vPct = t.minVolumeUsd > 0n ? Math.min(100, Number((vol * 100n) / t.minVolumeUsd)) : 100;
                const cPct = Math.min(100, Number((cnt * 100n) / t.minCount));
                return (
                  <div key={g.tier.id} className="stack z-tier-goal">
                    <Kv k={`${g.tier.name}: ${t.minCount} qualifying loans`} v={`${cnt} / ${t.minCount}`} />
                    <Bar pct={cPct} />
                    <Kv k={`More than ${formatUsd(t.minVolumeUsd, 0)} repaid on time`} v={formatUsd(vol, 0)} />
                    <Bar pct={vPct} />
                    {g.reason && !g.unlocked && <small className="amber">{g.reason}</small>}
                  </div>
                );
              })}
            {h && (
              <small>
                Lifetime repaid {formatUsd(h.lifetime_repaid_usd, 0)} over {h.total_closed} closed loans; qualifying{" "}
                {formatUsd(h.qualified_principal_usd, 0)} over {h.qualifying_count}. Late {h.late_count}, defaults {h.default_count}, liquidations{" "}
                {h.liquidation_count}. Emerald and Diamond stay closed after any late payment, default or liquidation.{" "}
                <Link href="/dashboard/history">Loan list</Link>
              </small>
            )}
          </Card>

          <Card span={12} title="Proof studio" id="proof" side={<small>Advanced</small>}>
            <button type="button" className="small" onClick={() => setStudio((s) => !s)} aria-expanded={studio}>
              {studio ? "Hide circuit details" : "Show circuit details"}
            </button>
            {studio && (
              <div className="stack">
                {artifacts ? (
                  <>
                    <p>
                      {artifacts.circuitName}: {artifacts.nonLinearConstraints.toLocaleString()} constraints, {artifacts.nPublic} public signals,
                      Groth16 on BN254. The prover checks these SHA-256 hashes before every proof.
                    </p>
                    {Object.entries(artifacts.artifacts).map(([k, v]) => (
                      <Kv key={k} k={k} v={<span className="z-mono-break mono">{v.sha256}</span>} />
                    ))}
                  </>
                ) : (
                  <p>Artifact manifest unavailable.</p>
                )}
                <small>Public signals, in circuit order (everything else stays in the browser):</small>
                <ol className="mono z-signal-list">
                  {PUBLIC_SIGNAL_NAMES_V3.map((n) => (
                    <li key={n}>{n}</li>
                  ))}
                </ol>
                {manifest && (
                  <Kv
                    k="Proof domain V3"
                    v={<span className="z-mono-break mono">{(manifest.domains as { proofDomainV3Hex?: string }).proofDomainV3Hex ?? "unavailable"}</span>}
                  />
                )}
              </div>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
