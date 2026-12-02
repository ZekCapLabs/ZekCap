"use client";

import React, { useEffect, useState } from "react";
import {
  CheckCircle2,
  Copy,
  FlaskConical,
  KeyRound,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { Disclosure, FunnelSteps } from "../../components/FunnelSteps";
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
  const [showPrivate, setShowPrivate] = useState(false);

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
    <div className="max-w-3xl mx-auto space-y-6">
      <FunnelSteps current={1} />

      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-50">Get ready to borrow</h1>
        <p className="text-sm text-zinc-400 mt-1">
          A passport is a file with your financial data, confirmed by an issuer. It stays in this
          browser. For the demo we prepared one for you.
        </p>
      </div>

      <TestnetQuickstart />

      {statusMsg && (
        <div role="status" className="p-3 rounded-lg border border-emerald-500/30 bg-emerald-950/30 text-xs text-emerald-200 flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
          <span>{statusMsg}</span>
        </div>
      )}
      {errMsg && (
        <div role="alert" className="p-3 rounded-lg border border-rose-500/30 bg-rose-950/30 text-xs text-rose-200 break-words">
          {errMsg}
        </div>
      )}

      {passport && (
        <section aria-labelledby="passport-title" className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-4 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 id="passport-title" className="text-base font-semibold text-zinc-100">
                Your passport
              </h2>
              <p className="text-xs text-zinc-400 mt-0.5">
                {passport.envelope.subjectRef}, {passport.mode === "issuer_imported" ? "issued and confirmed" : "sandbox only, cannot borrow"}
              </p>
            </div>
            <button
              onClick={() => setPassport(null)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 hover:border-rose-500/40 px-3 py-1.5 text-xs text-zinc-300 transition-colors"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Remove</span>
            </button>
          </div>

          <div className="mt-5">
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <span className="text-zinc-300">Credit limit</span>
              <span className="tabular-nums text-zinc-100">
                {formatZusd(used, { maxFractionDigits: 0 })} used of {formatZusd(allowance, { maxFractionDigits: 0 })}
              </span>
            </div>
            <div className="mt-2 h-2 rounded-full bg-zinc-800 overflow-hidden">
              <div className="h-full bg-violet-500 transition-all" style={{ width: `${Math.min(100, Math.max(0, pctUsed))}%` }} />
            </div>
          </div>

          <p className={`mt-4 text-xs ${onChainRootValid === false ? "text-amber-300" : "text-zinc-400"}`}>
            {onChainRootValid === null
              ? "Checking the passport registry..."
              : onChainRootValid
                ? "Confirmed by the passport registry on Testnet"
                : "Not in the passport registry. It can make proofs but cannot borrow."}
          </p>

          <button
            type="button"
            onClick={() => setShowPrivate((v) => !v)}
            aria-expanded={showPrivate}
            className="mt-4 text-xs text-violet-300 underline underline-offset-4"
          >
            {showPrivate ? "Hide private data" : "Show private data"}
          </button>
          {showPrivate && (
            <dl className="mt-3 grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
              {[
                ["Monthly income", formatZusd(passport.envelope.attributes.income)],
                ["Monthly debt", formatZusd(passport.envelope.attributes.monthlyDebt)],
                ["Assets", formatZusd(passport.envelope.attributes.assets)],
                [
                  "Debt to income",
                  formatBps(computeDtiBps(passport.envelope.attributes.monthlyDebt, passport.envelope.attributes.income)),
                ],
              ].map(([k, v]) => (
                <div key={k}>
                  <dt className="text-zinc-500">{k}</dt>
                  <dd className="mt-0.5 text-sm tabular-nums text-zinc-100">{v}</dd>
                </div>
              ))}
              <div className="col-span-2 sm:col-span-4 text-zinc-500 font-mono break-all">
                Credit ID {creditIdHex ? shortenHash(creditIdHex, 10, 8) : "..."}, root v{passport.envelope.rootVersion}{" "}
                {shortenHash(passport.envelope.rootHex, 10, 8)}
              </div>
            </dl>
          )}
        </section>
      )}

      <Disclosure title="I have my own passport file" testId="import">
        <div className="space-y-4">
          <p className="text-xs text-zinc-400">
            Load the JSON file your issuer gave you. It contains your secret, so keep it private. It is read in this browser and not uploaded.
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
        <label className="flex items-start gap-3 text-xs text-zinc-300 cursor-pointer">
        <input
          type="checkbox"
          checked={sessionPersistEnabled}
          onChange={(e) => setSessionPersistEnabled(e.target.checked)}
          className="mt-0.5 rounded border-zinc-700 bg-zinc-950 text-violet-500 focus:ring-violet-500"
        />
        <span>
          <span className="font-medium text-zinc-100">
            Keep it until I close this tab
          </span>
          <span className="block text-zinc-400 mt-0.5">
            Off by default: the passport disappears when you reload. Either way it is never written to disk.
          </span>
        </span>
      </label>
        </div>
      </Disclosure>

      <Disclosure title="Tools for testers (not needed for a loan)" testId="tools">
        <div className="space-y-8">
          <section className="space-y-4">
            <div>
              <h3 className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
                <FlaskConical className="h-4 w-4 text-amber-400" />
                <span>Sandbox passport</span>
              </h3>
              <p className="mt-1 text-xs text-zinc-400">
                Made in this browser with numbers you choose. Good for proofs in the workbench. It is not
                in the registry, so lenders refuse it.
              </p>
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
          </section>
          <section className="space-y-3">
            <div>
              <h3 className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
                <KeyRound className="h-4 w-4 text-emerald-400" />
                <span>Enrollment commitment</span>
              </h3>
              <p className="mt-1 text-xs text-zinc-400">
                What a borrower would send to an issuer. The secret stays here, only its hash leaves.
              </p>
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
          </section>
        </div>
      </Disclosure>
    </div>
  );
}
