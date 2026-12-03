"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ChevronDown, Eye, EyeOff } from "lucide-react";
import { useAppContext } from "@/components/WalletContext";
import { PassportImport } from "@/components/v3/PassportImport";
import { attributesV3, screenTier, SCREEN_LABELS, usePassportV3 } from "@/lib/passport-v3";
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
  const { manifest, wallet, ledgerEpoch } = useAppContext();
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

  return (
    <div className="max-w-4xl mx-auto space-y-8">
      <header>
        <p className="font-mono text-xs uppercase tracking-[0.12em] text-[#86E8B7]">Profile</p>
        <h1 className="mt-2 font-display text-3xl font-semibold text-[#DCD8B1]">Passport and credit history</h1>
      </header>

      <section className="rounded-2xl border border-[#4D1212] p-5 space-y-2">
        <h2 className="text-sm font-medium text-[#DCD8B1]">Wallet</h2>
        <p className="font-mono text-xs text-[#b5b08f] break-all">{wallet ? wallet.address : "Not connected"}</p>
        <p className="text-xs text-[#8a8569]">Network: {manifest?.networkPassphrase ?? "unknown"}. A connected wallet is not a verification.</p>
      </section>

      <section className="rounded-2xl border border-[#4D1212] p-5 space-y-4">
        <h2 className="text-sm font-medium text-[#DCD8B1]">Passport</h2>
        <PassportImport />
        {passport && attrs && (
          <div className="space-y-3">
            <dl className="grid gap-2 text-xs sm:grid-cols-2">
              <R k="Issuer" v={passport.envelope.issuerAddress} />
              <R k="Root version" v={String(passport.envelope.rootVersion)} />
              <R k="Issued (UTC day)" v={`${attrs.issuanceEpoch} (${fmtDate(Number(attrs.issuanceEpoch) * 86400)})`} />
              <R k="Expires (UTC day)" v={`${attrs.expiryEpoch} (${fmtDate(Number(attrs.expiryEpoch) * 86400)})`} />
              <R k="Credit limit (public in every proof)" v={formatUsd(attrs.allowance, 0)} />
              <R k="Owner" v={bound ? owner!.address ?? "bound" : "unbound demo passport"} />
            </dl>
            <button onClick={() => setReveal((r) => !r)} className="inline-flex items-center gap-1.5 text-xs text-[#86E8B7]">
              {reveal ? <EyeOff aria-hidden="true" className="h-3.5 w-3.5" /> : <Eye aria-hidden="true" className="h-3.5 w-3.5" />}
              {reveal ? "Hide private values" : "Show private values (this screen only)"}
            </button>
            {reveal && (
              <dl className="grid gap-2 rounded-lg border border-[#4D1212] p-3 text-xs sm:grid-cols-2">
                <R k="Monthly income" v={formatUsd(attrs.income, 0)} />
                <R k="Monthly debt" v={formatUsd(attrs.monthlyDebt, 0)} />
                <R k="Liquid assets" v={formatUsd(attrs.liquidAssets, 0)} />
                <R k="Total assets" v={formatUsd(attrs.totalAssets, 0)} />
                <R k="Liabilities" v={formatUsd(attrs.liabilities, 0)} />
                <R k="Relationship since" v={fmtDate(Number(attrs.relationshipStartEpoch) * 86400)} />
                <R k="Flags" v={FLAG_NAMES.filter((_, i) => (attrs.riskFlags >> BigInt(i)) & 1n).join(", ") || "none"} />
              </dl>
            )}
            <p className="text-xs text-[#8a8569]">
              The issuer knows these values: it attested them. The chain never sees them. Your loans are linkable to each
              other through the public credit ID, and the credit limit and loan sizes are public.
            </p>
            {otherOwner && (
              <div className="rounded-lg border border-[#4D1212] p-3 text-xs text-[#b5b08f] space-y-2">
                <p>
                  This passport belongs to {otherOwner}. Linking another wallet needs signatures from both wallets in one
                  transaction (<code>link_wallet</code>), which a single browser wallet cannot give. Use the Stellar CLI with
                  both keys, or borrow from the owner wallet. Either wallet can remove a link alone.
                </p>
                <button onClick={unlink} className="rounded border border-[#4D1212] px-3 py-1.5 text-[#DCD8B1]">Unlink this wallet</button>
                {linkMsg && <p>{linkMsg}</p>}
              </div>
            )}
          </div>
        )}
      </section>

      {passport && (
        <section className="rounded-2xl border border-[#4D1212] p-5 space-y-3">
          <h2 className="text-sm font-medium text-[#DCD8B1]">Eligibility, checked locally</h2>
          <p className="text-xs text-[#8a8569]">For a $100 loan over 30 days with your current booked credit. Computed in this browser; nothing is sent.</p>
          <ul className="space-y-1.5 text-sm">
            {eligibility.map(({ tier, fails }) => (
              <li key={tier.id} className="flex flex-wrap gap-2">
                <span className="w-24 text-[#DCD8B1]">{tier.name}</span>
                <span className={fails.length ? "text-amber-200" : "text-[#86E8B7]"}>
                  {fails.length ? fails.map((f) => SCREEN_LABELS[f] ?? f).join("; ") : "Passport passes"}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="rounded-2xl border border-[#4D1212] p-5 space-y-4">
        <h2 className="text-sm font-medium text-[#DCD8B1]">Tier progress (on-chain history)</h2>
        {!passport && <p className="text-xs text-[#8a8569]">Load a passport to read its history.</p>}
        {gates.map((g) => {
          const t = g.tier.terms;
          const h = account.history;
          const vol = h ? h.qualified_principal_usd : 0n;
          const cnt = h ? BigInt(h.qualifying_count) : 0n;
          const vPct = t.minVolumeUsd > 0n ? Math.min(100, Number((vol * 100n) / t.minVolumeUsd)) : 100;
          const cPct = t.minCount > 0n ? Math.min(100, Number((cnt * 100n) / t.minCount)) : 100;
          return (
            <div key={g.tier.id} className="space-y-1">
              <div className="flex justify-between text-sm">
                <span className="text-[#DCD8B1]">{g.tier.name} · {Number(t.collateralBps) / 100}% collateral</span>
                <span className={g.unlocked ? "text-[#86E8B7]" : "text-[#8a8569]"}>{g.unlocked ? "Unlocked" : "Locked"}</span>
              </div>
              {t.minCount > 0n ? (
                <>
                  <Bar label={`More than ${formatUsd(t.minVolumeUsd, 0)} repaid on time: ${formatUsd(vol, 0)}`} pct={vPct} />
                  <Bar label={`${t.minCount} qualifying loans: ${cnt}`} pct={cPct} />
                  {g.reason && !g.unlocked && <p className="text-xs text-amber-200/90">{g.reason}</p>}
                </>
              ) : (
                <p className="text-xs text-[#8a8569]">Open to every passport that passes the screen.</p>
              )}
            </div>
          );
        })}
        {account.history && (
          <p className="text-xs text-[#8a8569]">
            Lifetime repaid {formatUsd(account.history.lifetime_repaid_usd, 0)} over {account.history.total_closed} closed loans; qualifying{" "}
            {formatUsd(account.history.qualified_principal_usd, 0)} over {account.history.qualifying_count}. Late {account.history.late_count}, defaults{" "}
            {account.history.default_count}, liquidations {account.history.liquidation_count}. Emerald and Diamond stay closed after any late
            payment, default or liquidation under the current policy. <Link className="text-[#86E8B7] underline" href="/dashboard/history">Loan list</Link>
          </p>
        )}
      </section>

      <section id="proof" className="rounded-2xl border border-[#4D1212] p-5 scroll-mt-24">
        <button onClick={() => setStudio((s) => !s)} className="flex w-full items-center justify-between text-sm font-medium text-[#DCD8B1]">
          Proof studio (advanced)
          <ChevronDown aria-hidden="true" className={`h-4 w-4 transition-transform ${studio ? "rotate-180" : ""}`} />
        </button>
        {studio && (
          <div className="mt-4 space-y-3 text-xs text-[#b5b08f]">
            {artifacts ? (
              <>
                <p>
                  {artifacts.circuitName}: {artifacts.nonLinearConstraints.toLocaleString()} constraints, {artifacts.nPublic} public signals, Groth16 on BN254.
                  The prover checks these SHA-256 hashes before every proof.
                </p>
                <ul className="font-mono break-all space-y-1">
                  {Object.entries(artifacts.artifacts).map(([k, v]) => (
                    <li key={k}>{k}: {v.sha256}</li>
                  ))}
                </ul>
              </>
            ) : (
              <p>Artifact manifest unavailable.</p>
            )}
            <p>Public signals, in circuit order (everything else stays in the browser):</p>
            <ol className="list-decimal pl-5 font-mono">
              {PUBLIC_SIGNAL_NAMES_V3.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ol>
            {manifest && (
              <p>
                Proof domain V3: <span className="font-mono break-all">{(manifest.domains as { proofDomainV3Hex?: string }).proofDomainV3Hex ?? "unavailable"}</span>
              </p>
            )}
          </div>
        )}
      </section>
    </div>
  );
}

function R({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-[#8a8569]">{k}</dt>
      <dd className="font-mono text-right text-[#DCD8B1] break-all">{v}</dd>
    </div>
  );
}

function Bar({ label, pct }: { label: string; pct: number }) {
  return (
    <div>
      <div className="text-xs text-[#8a8569]">{label}</div>
      <div className="mt-1 h-1.5 rounded bg-[#4D1212]" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
        <div className="h-1.5 rounded bg-[#86E8B7]" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}
