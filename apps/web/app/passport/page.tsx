"use client";

import React, { useEffect, useState } from "react";
import {
  CheckCircle2,
  Copy,
  FlaskConical,
  KeyRound,
  ShieldCheck,
  Trash2,
  Upload,
} from "lucide-react";
import { TestnetQuickstart } from "../../components/TestnetQuickstart";
import { useAppContext } from "../../components/WalletContext";
import {
  computeDtiBps,
  formatBps,
  formatZusd,
  parseZusdInput,
  shortenHash,
} from "../../lib/amounts";
import {
  createBrowserCommitmentRequest,
  createEphemeralLabCredential,
  deriveCreditIdHex,
  type LocalBrowserCredential,
} from "../../lib/passport";
import { createProtocolClients } from "../../lib/rpc";
import { hexToBytes } from "../../lib/proof-codec";

export default function PassportPage() {
  const {
    manifest,
    passport,
    setPassport,
    ledgerEpoch,
    sessionPersistEnabled,
    setSessionPersistEnabled,
  } = useAppContext();
  const [creditIdHex, setCreditIdHex] = useState<string>("");
  const [onChainRootValid, setOnChainRootValid] = useState<boolean | null>(null);
  const [onChainExposure, setOnChainExposure] = useState<bigint | null>(null);
  const [importText, setImportText] = useState("");
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  // Commitment generator
  const [subjectRefInput, setSubjectRefInput] = useState("borrower-web-1");
  const [commitmentOut, setCommitmentOut] = useState<string>("");

  // Ephemeral proof lab generator
  const [labIncome, setLabIncome] = useState("8000");
  const [labDebt, setLabDebt] = useState("960");
  const [labAssets, setLabAssets] = useState("50000");
  const [labAllowance, setLabAllowance] = useState("10000");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!manifest || !passport) {
      setCreditIdHex("");
      setOnChainRootValid(null);
      setOnChainExposure(null);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const cidHex = await deriveCreditIdHex(passport, manifest.domains.creditDomainHex);
        if (cancelled) return;
        setCreditIdHex(cidHex);
        const clients = createProtocolClients(manifest);
        const [rootRes, expRes] = await Promise.all([
          clients.credentialRegistry
            .is_active({
              root: hexToBytes(passport.envelope.rootHex),
              epoch: ledgerEpoch,
            })
            .then((tx) => tx.simulate()),
          clients.creditController
            .get_exposure({ credit_id: hexToBytes(cidHex) })
            .then((tx) => tx.simulate()),
        ]);
        if (cancelled) return;
        setOnChainRootValid(rootRes.result);
        setOnChainExposure(expRes.result);
      } catch {
        // Ignore transient RPC lookup failure
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [manifest, passport, ledgerEpoch]);

  const handleImportJson = async (rawJson: string) => {
    setErrMsg(null);
    setStatusMsg(null);
    try {
      const parsed = JSON.parse(rawJson) as LocalBrowserCredential;
      if (!parsed?.subjectSecretHex || !parsed?.envelope?.merkle?.siblingsHex?.length) {
        throw new Error(
          "Invalid ZekCap credential JSON: expected subjectSecretHex and depth-16 merkle envelope."
        );
      }
      const normalized: LocalBrowserCredential = {
        ...parsed,
        mode: parsed.envelope.issuerAddress === "LOCAL_EPHEMERAL_LAB" ? "ephemeral_lab" : "issuer_imported",
      };
      setPassport(normalized);
      setStatusMsg(
        sessionPersistEnabled
          ? "Credential loaded in memory and mirrored to volatile sessionStorage for this tab. Private attributes never upload on-chain."
          : "Credential loaded strictly in browser RAM (not written to localStorage or disk). Private attributes never upload on-chain."
      );
      setImportText("");
    } catch (err: unknown) {
      setErrMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    await handleImportJson(text);
  };

  const handleGenerateCommitment = async () => {
    setErrMsg(null);
    setBusy(true);
    try {
      const req = await createBrowserCommitmentRequest(subjectRefInput);
      setCommitmentOut(JSON.stringify(req, null, 2));
      setStatusMsg(
        "Generated CSPRNG subjectSecret locally. Only send `issuerRequest` (`secretCommitmentHex`) to an issuer."
      );
    } catch (err: unknown) {
      setErrMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleCreateLabPassport = async () => {
    setErrMsg(null);
    setStatusMsg(null);
    setBusy(true);
    try {
      const cred = await createEphemeralLabCredential({
        subjectRef: subjectRefInput || "ephemeral-lab",
        income: parseZusdInput(labIncome).toString(),
        monthlyDebt: parseZusdInput(labDebt).toString(),
        assets: parseZusdInput(labAssets).toString(),
        allowance: parseZusdInput(labAllowance).toString(),
        expiryEpoch: (ledgerEpoch + 365n).toString(),
      });
      setPassport(cred);
      setStatusMsg(
        sessionPersistEnabled
          ? "Created Ephemeral Lab passport in browser memory and volatile sessionStorage."
          : "Created Ephemeral Lab passport strictly in browser RAM (never written to localStorage)."
      );
    } catch (err: unknown) {
      setErrMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const allowance = passport ? BigInt(passport.envelope.attributes.allowance) : 0n;
  const used = onChainExposure ?? 0n;
  const pctUsed = allowance > 0n ? Number((used * 100n) / allowance) : 0;

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-50">
            ZK Credit Passport
          </h1>
          <p className="text-sm text-zinc-400 mt-1">
            Client-owned credential vault. Raw income, debt, assets, and{" "}
            <code className="font-mono text-violet-300">subject_secret</code> stay strictly inside
            your browser.
          </p>
        </div>
        {passport && (
          <button
            onClick={() => setPassport(null)}
            className="inline-flex items-center gap-2 rounded-lg border border-zinc-800 hover:border-rose-500/40 bg-zinc-900 px-3 py-2 text-xs text-rose-300 transition-colors"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>Clear Active Passport</span>
          </button>
        )}
      </div>

      <TestnetQuickstart />

      <label className="flex items-start gap-3 rounded-xl border border-zinc-800/90 bg-zinc-900/40 px-4 py-3 text-xs text-zinc-300 cursor-pointer">
        <input
          type="checkbox"
          checked={sessionPersistEnabled}
          onChange={(e) => setSessionPersistEnabled(e.target.checked)}
          className="mt-0.5 rounded border-zinc-700 bg-zinc-950 text-violet-500 focus:ring-violet-500"
        />
        <span>
          <span className="font-medium text-zinc-100">
            Volatile tab session storage (`sessionStorage`)
          </span>
          <span className="block text-zinc-400 mt-0.5">
            Off by default: secrets live only in React RAM and vanish on reload. Enable to survive refreshes in this browser tab; private `subject_secret` is never saved to persistent `localStorage`.
          </span>
        </span>
      </label>

      {statusMsg && (
        <div className="p-3 rounded-lg border border-emerald-500/30 bg-emerald-950/30 text-xs text-emerald-200 flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
          <span>{statusMsg}</span>
        </div>
      )}
      {errMsg && (
        <div className="p-3 rounded-lg border border-rose-500/30 bg-rose-950/30 text-xs text-rose-200">
          {errMsg}
        </div>
      )}

      {passport ? (
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-6 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800 pb-4">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base font-semibold text-zinc-100">
                  {passport.envelope.subjectRef}
                </h2>
                <span
                  className={`px-2 py-0.5 rounded text-[11px] font-mono border ${
                    passport.mode === "issuer_imported"
                      ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                      : "bg-amber-500/15 text-amber-300 border-amber-500/30"
                  }`}
                >
                  {passport.mode === "issuer_imported"
                    ? "Issuer Credential Imported"
                    : "Ephemeral Proof Lab Only (Off-Chain Root)"}
                </span>
              </div>
              <p className="text-xs font-mono text-zinc-500 mt-1">
                Root v{passport.envelope.rootVersion}: {shortenHash(passport.envelope.rootHex, 10, 8)}
              </p>
            </div>

            <div className="text-right">
              <div className="text-xs text-zinc-400">On-Chain Root Check (`CredentialRegistry`)</div>
              <div className="text-xs font-mono mt-0.5">
                {onChainRootValid === null ? (
                  <span className="text-zinc-400">Checking Testnet...</span>
                ) : onChainRootValid ? (
                  <span className="text-emerald-400">Active &amp; Unexpired on Testnet</span>
                ) : (
                  <span className="text-amber-400">
                    Not Active on Testnet (Proof Workbench / Simulation only)
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-5 gap-4 text-xs">
            <div>
              <div className="text-zinc-500">Monthly Income (Private)</div>
              <div className="font-mono tabular-nums text-sm text-zinc-100 mt-1">
                {formatZusd(passport.envelope.attributes.income)}
              </div>
            </div>
            <div>
              <div className="text-zinc-500">Monthly Debt (Private)</div>
              <div className="font-mono tabular-nums text-sm text-zinc-100 mt-1">
                {formatZusd(passport.envelope.attributes.monthlyDebt)}
              </div>
            </div>
            <div>
              <div className="text-zinc-500">Liquid Assets (Private)</div>
              <div className="font-mono tabular-nums text-sm text-zinc-100 mt-1">
                {formatZusd(passport.envelope.attributes.assets)}
              </div>
            </div>
            <div>
              <div className="text-zinc-500">Computed DTI Ratio</div>
              <div className="font-mono tabular-nums text-sm text-violet-300 mt-1">
                {formatBps(
                  computeDtiBps(
                    passport.envelope.attributes.monthlyDebt,
                    passport.envelope.attributes.income
                  )
                )}
              </div>
            </div>
            <div>
              <div className="text-zinc-500">Global Credit Limit</div>
              <div className="font-mono tabular-nums text-sm text-emerald-300 mt-1">
                {formatZusd(passport.envelope.attributes.allowance)}
              </div>
            </div>
          </div>

          <div className="space-y-2 pt-2 border-t border-zinc-800/80">
            <div className="flex items-center justify-between text-xs">
              <span className="text-zinc-400 font-mono">
                Derived Pseudonymous Credit ID: {creditIdHex ? shortenHash(creditIdHex, 10, 8) : "..."}
              </span>
              <span className="font-mono tabular-nums text-zinc-200">
                Used {formatZusd(used)} / {formatZusd(allowance)}
              </span>
            </div>
            <div className="h-2.5 rounded-full bg-zinc-800 overflow-hidden">
              <div
                className="h-full bg-violet-500 transition-all"
                style={{ width: `${Math.min(100, Math.max(0, pctUsed))}%` }}
              />
            </div>
          </div>
        </div>
      ) : (
        <div className="rounded-xl border border-dashed border-zinc-800 bg-zinc-900/30 p-6 text-sm text-zinc-400">
          No local ZK credential loaded in this browser yet. Use a demo passport above, import an Issuer CLI credential JSON
          below for live Testnet borrowing, or generate an Ephemeral Proof Lab passport to test ZK
          circuit generation locally.
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-6 space-y-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
            <Upload className="h-4 w-4 text-violet-400" />
            <span>Import Issuer-Issued Credential JSON</span>
          </div>
          <p className="text-xs text-zinc-400">
            Upload `.local/demo-borrower-credential.json` generated by `apps/issuer` (or `scripts/seed.ts`)
            to run full signed Testnet borrows against the active Testnet Merkle root.
          </p>
          <input
            type="file"
            accept=".json,application/json"
            onChange={handleFileUpload}
            className="block w-full text-xs text-zinc-300 file:mr-3 file:rounded-lg file:border-0 file:bg-violet-600/20 file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-violet-300 hover:file:bg-violet-600/30"
          />
          <textarea
            value={importText}
            onChange={(e) => setImportText(e.target.value)}
            placeholder="Or paste LocalBorrowerCredential JSON here..."
            rows={4}
            className="w-full rounded-lg border border-zinc-800 bg-zinc-950 p-3 text-xs font-mono text-zinc-200 focus:outline-none focus:border-violet-500"
          />
          <button
            onClick={() => handleImportJson(importText)}
            disabled={!importText.trim()}
            className="rounded-lg bg-violet-600 hover:bg-violet-500 disabled:opacity-40 px-4 py-2 text-xs font-medium text-white transition-colors"
          >
            Load Credential into Browser Vault
          </button>
        </div>

        <div className="space-y-6">
          <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-6 space-y-4">
            <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
              <FlaskConical className="h-4 w-4 text-amber-400" />
              <span>Create Ephemeral Proof Lab Passport (Client Simulation)</span>
            </div>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <label className="space-y-1">
                <span className="text-zinc-400">Monthly Income (ZUSD)</span>
                <input
                  value={labIncome}
                  onChange={(e) => setLabIncome(e.target.value)}
                  className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 font-mono text-zinc-100"
                />
              </label>
              <label className="space-y-1">
                <span className="text-zinc-400">Monthly Debt (ZUSD)</span>
                <input
                  value={labDebt}
                  onChange={(e) => setLabDebt(e.target.value)}
                  className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 font-mono text-zinc-100"
                />
              </label>
              <label className="space-y-1">
                <span className="text-zinc-400">Liquid Assets (ZUSD)</span>
                <input
                  value={labAssets}
                  onChange={(e) => setLabAssets(e.target.value)}
                  className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 font-mono text-zinc-100"
                />
              </label>
              <label className="space-y-1">
                <span className="text-zinc-400">Global Allowance (ZUSD)</span>
                <input
                  value={labAllowance}
                  onChange={(e) => setLabAllowance(e.target.value)}
                  className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 font-mono text-zinc-100"
                />
              </label>
            </div>
            <button
              onClick={handleCreateLabPassport}
              disabled={busy}
              className="rounded-lg border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 px-4 py-2 text-xs font-medium text-amber-200 transition-colors"
            >
              Generate Local Proof Lab Passport
            </button>
          </div>

          <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-6 space-y-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
              <KeyRound className="h-4 w-4 text-emerald-400" />
              <span>Borrower Secret Commitment Enrollment (`subject_secret` stays private)</span>
            </div>
            <div className="flex gap-2">
              <input
                value={subjectRefInput}
                onChange={(e) => setSubjectRefInput(e.target.value)}
                placeholder="subject-ref-id"
                className="flex-1 rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs font-mono text-zinc-100"
              />
              <button
                onClick={handleGenerateCommitment}
                disabled={busy}
                className="rounded-md bg-zinc-800 hover:bg-zinc-700 px-3 py-1.5 text-xs font-medium text-zinc-100 flex items-center gap-1.5"
              >
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
                <span>Generate Commitment</span>
              </button>
            </div>
            {commitmentOut && (
              <div className="relative">
                <pre className="rounded-lg border border-zinc-800 bg-zinc-950 p-3 text-[11px] font-mono text-zinc-300 overflow-x-auto max-h-40">
                  {commitmentOut}
                </pre>
                <button
                  onClick={() => navigator.clipboard.writeText(commitmentOut)}
                  className="absolute top-2 right-2 p-1.5 rounded bg-zinc-900 border border-zinc-700 text-zinc-300 hover:text-white"
                  title="Copy commitment payload"
                >
                  <Copy className="h-3 w-3" />
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
