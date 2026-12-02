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
  validateBrowserCredential,
} from "../../lib/passport";
import { createProtocolClients } from "../../lib/rpc";
import { hexToBytes } from "../../lib/proof-codec";

export default function PassportPage() {
  const {
    appMode,
    manifest,
    passport,
    setPassport,
    ledgerEpoch,
    sessionPersistEnabled,
    setSessionPersistEnabled,
  } = useAppContext();
  const isProd = appMode === "production";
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
      const normalized = validateBrowserCredential(JSON.parse(rawJson));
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
        <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-[#DCD8B1]">
          {isProd ? "Credit Passport & Onboarding" : "Get ready to borrow"}
        </h1>
        <p className="text-sm text-[#b5b08f] mt-1">
          {isProd
            ? "Import your issuer-verified ZK credit passport directly into volatile browser memory, or generate a blind enrollment commitment for underwriting."
            : "A passport is a file with your financial data, confirmed by an issuer. It stays in this browser. For the demo we prepared one for you."}
        </p>
      </div>

      {!isProd && <TestnetQuickstart />}

      {statusMsg && (
        <div role="status" className="p-3 rounded-lg border border-[#86E8B7]/35 bg-[#86E8B7]/10 text-xs text-[#86E8B7] flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 text-[#86E8B7] shrink-0" />
          <span>{statusMsg}</span>
        </div>
      )}
      {errMsg && (
        <div role="alert" className="p-3 rounded-lg border border-[#a94444]/60 bg-[#4D1212]/50 text-xs text-[#f5d0cc] break-words">
          {errMsg}
        </div>
      )}

      {passport && (
        <section aria-labelledby="passport-title" className="rounded-xl border border-[#321a1c] bg-[#130c0d]/85 p-4 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 id="passport-title" className="font-display text-lg font-semibold text-[#DCD8B1]">
                Your passport
              </h2>
              <p className="text-xs text-[#b5b08f] mt-0.5">
                {passport.envelope.subjectRef}, {passport.mode === "issuer_imported" ? "issued and confirmed" : "sandbox only, cannot borrow"}
              </p>
            </div>
            <button
              onClick={() => setPassport(null)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#4D1212] bg-[#4D1212]/25 hover:bg-[#4D1212]/60 px-3 py-1.5 text-xs text-[#DCD8B1] transition-colors"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Remove</span>
            </button>
          </div>

          <div className="mt-5">
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <span className="text-[#b5b08f]">Credit limit</span>
              <span className="font-mono tabular-nums text-[#DCD8B1]">
                {formatZusd(used, { maxFractionDigits: 0 })} used of {formatZusd(allowance, { maxFractionDigits: 0 })}
              </span>
            </div>
            <div className="mt-2 h-2 rounded-full bg-[#4D1212]/45 overflow-hidden">
              <div className="h-full bg-[#86E8B7] transition-all" style={{ width: `${Math.min(100, Math.max(0, pctUsed))}%` }} />
            </div>
          </div>

          <p className={`mt-4 text-xs ${onChainRootValid === false ? "text-[#f5d0cc]" : "text-[#8a8569]"}`}>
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
            className="mt-4 text-xs text-[#86E8B7] underline underline-offset-4"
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
                  <dt className="text-[#8a8569]">{k}</dt>
                  <dd className="mt-0.5 text-sm font-mono tabular-nums text-[#DCD8B1]">{v}</dd>
                </div>
              ))}
              <div className="col-span-2 sm:col-span-4 text-[#8a8569] font-mono break-all">
                Credit ID {creditIdHex ? shortenHash(creditIdHex, 10, 8) : "..."}, root v{passport.envelope.rootVersion}{" "}
                {shortenHash(passport.envelope.rootHex, 10, 8)}
              </div>
            </dl>
          )}
        </section>
      )}

      {isProd ? (
        <div className="space-y-6">
          <section className="rounded-xl border border-[#321a1c] bg-[#130c0d]/85 p-4 sm:p-6 space-y-4">
            <div>
              <h2 className="font-display text-base font-semibold text-[#DCD8B1]">
                1. Import Issuer Passport File
              </h2>
              <p className="mt-1 text-xs text-[#b5b08f]">
                Load the `LocalBorrowerCredential` JSON issued by an authorized credit attestor. Your secret stays strictly in browser RAM and never uploads on-chain.
              </p>
            </div>
            <input
              type="file"
              accept=".json,application/json"
              onChange={handleFileUpload}
              className="block w-full text-xs text-[#b5b08f] file:mr-3 file:rounded-lg file:border file:border-[#4D1212] file:bg-[#4D1212]/40 file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-[#DCD8B1] hover:file:bg-[#4D1212]/70"
            />
            <textarea
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
              placeholder="Or paste LocalBorrowerCredential JSON here..."
              rows={4}
              className="w-full rounded-lg border border-[#321a1c] bg-[#0b0809] p-3 text-xs font-mono text-[#DCD8B1] focus:outline-none focus:border-[#86E8B7]"
            />
            <button
              onClick={() => handleImportJson(importText)}
              disabled={!importText.trim()}
              className="rounded-lg bg-[#86E8B7] hover:bg-[#9ef0c6] disabled:opacity-40 px-4 py-2 text-xs font-semibold text-[#140708] transition-colors"
            >
              Load Credential into Browser Vault
            </button>
            <label className="flex items-start gap-3 text-xs text-[#b5b08f] cursor-pointer">
              <input
                type="checkbox"
                checked={sessionPersistEnabled}
                onChange={(e) => setSessionPersistEnabled(e.target.checked)}
                className="mt-0.5 rounded border-[#4D1212] bg-[#0b0809] accent-[#86E8B7]"
              />
              <span>
                <span className="font-medium text-[#DCD8B1]">
                  Keep in volatile tab memory until closed
                </span>
                <span className="block text-[#8a8569] mt-0.5">
                  Off by default: clears on reload. Never written to persistent disk or localStorage.
                </span>
              </span>
            </label>
          </section>

          <section className="rounded-xl border border-[#321a1c] bg-[#130c0d]/85 p-4 sm:p-6 space-y-3">
            <div>
              <h2 className="flex items-center gap-2 font-display text-base font-semibold text-[#DCD8B1]">
                <KeyRound className="h-4 w-4 text-[#86E8B7]" />
                <span>2. Blind Enrollment Commitment</span>
              </h2>
              <p className="mt-1 text-xs text-[#b5b08f]">
                Generate a fresh CSPRNG secret commitment locally before requesting underwriting from an issuer. Only the Poseidon commitment leaves your device.
              </p>
            </div>
            <div className="flex gap-2">
              <input
                value={subjectRefInput}
                onChange={(e) => setSubjectRefInput(e.target.value)}
                placeholder="Organization / applicant reference ID"
                className="flex-1 rounded-md border border-[#321a1c] bg-[#0b0809] px-2.5 py-1.5 text-xs font-mono text-[#DCD8B1]"
              />
              <button
                onClick={handleGenerateCommitment}
                disabled={busy}
                className="rounded-md border border-[#4D1212] bg-[#4D1212]/40 hover:bg-[#4D1212]/70 px-3 py-1.5 text-xs font-medium text-[#DCD8B1] flex items-center gap-1.5"
              >
                <ShieldCheck className="h-3.5 w-3.5 text-[#86E8B7]" />
                <span>Generate Commitment</span>
              </button>
            </div>
            {commitmentOut && (
              <div className="relative">
                <pre className="rounded-lg border border-[#321a1c] bg-[#0b0809] p-3 text-[11px] font-mono text-[#DCD8B1] overflow-x-auto max-h-40">
                  {commitmentOut}
                </pre>
                <button
                  onClick={() => navigator.clipboard.writeText(commitmentOut)}
                  className="absolute top-2 right-2 p-1.5 rounded bg-[#130c0d] border border-[#321a1c] text-[#DCD8B1] hover:text-[#86E8B7]"
                  title="Copy commitment payload"
                >
                  <Copy className="h-3 w-3" />
                </button>
              </div>
            )}
          </section>
        </div>
      ) : (
        <>
          <Disclosure title="I have my own passport file" testId="import">
            <div className="space-y-4">
              <p className="text-xs text-[#b5b08f]">
                Load the JSON file your issuer gave you. It contains your secret, so keep it private. It is read in this browser and not uploaded.
              </p>
              <input
                type="file"
                accept=".json,application/json"
                onChange={handleFileUpload}
                className="block w-full text-xs text-[#b5b08f] file:mr-3 file:rounded-lg file:border file:border-[#4D1212] file:bg-[#4D1212]/40 file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-[#DCD8B1] hover:file:bg-[#4D1212]/70"
              />
              <textarea
                value={importText}
                onChange={(e) => setImportText(e.target.value)}
                placeholder="Or paste LocalBorrowerCredential JSON here..."
                rows={4}
                className="w-full rounded-lg border border-[#321a1c] bg-[#0b0809] p-3 text-xs font-mono text-[#DCD8B1] focus:outline-none focus:border-[#86E8B7]"
              />
              <button
                onClick={() => handleImportJson(importText)}
                disabled={!importText.trim()}
                className="rounded-lg bg-[#86E8B7] hover:bg-[#9ef0c6] disabled:opacity-40 px-4 py-2 text-xs font-semibold text-[#140708] transition-colors"
              >
                Load Credential into Browser Vault
              </button>
            <label className="flex items-start gap-3 text-xs text-[#b5b08f] cursor-pointer">
            <input
              type="checkbox"
              checked={sessionPersistEnabled}
              onChange={(e) => setSessionPersistEnabled(e.target.checked)}
              className="mt-0.5 rounded border-[#4D1212] bg-[#0b0809] accent-[#86E8B7]"
            />
            <span>
              <span className="font-medium text-[#DCD8B1]">
                Keep it until I close this tab
              </span>
              <span className="block text-[#8a8569] mt-0.5">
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
                  <h3 className="flex items-center gap-2 font-display text-sm font-semibold text-[#DCD8B1]">
                    <FlaskConical className="h-4 w-4 text-[#DCD8B1]" />
                    <span>Sandbox passport</span>
                  </h3>
                  <p className="mt-1 text-xs text-[#b5b08f]">
                    Made in this browser with numbers you choose. Good for proofs in the workbench. It is not
                    in the registry, so lenders refuse it.
                  </p>
                </div>
                <div className="grid grid-cols-2 gap-3 text-xs">
                  <label className="space-y-1">
                    <span className="text-[#8a8569]">Monthly Income (ZUSD)</span>
                    <input
                      value={labIncome}
                      onChange={(e) => setLabIncome(e.target.value)}
                      className="w-full rounded-md border border-[#321a1c] bg-[#0b0809] px-2.5 py-1.5 font-mono text-[#DCD8B1]"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[#8a8569]">Monthly Debt (ZUSD)</span>
                    <input
                      value={labDebt}
                      onChange={(e) => setLabDebt(e.target.value)}
                      className="w-full rounded-md border border-[#321a1c] bg-[#0b0809] px-2.5 py-1.5 font-mono text-[#DCD8B1]"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[#8a8569]">Liquid Assets (ZUSD)</span>
                    <input
                      value={labAssets}
                      onChange={(e) => setLabAssets(e.target.value)}
                      className="w-full rounded-md border border-[#321a1c] bg-[#0b0809] px-2.5 py-1.5 font-mono text-[#DCD8B1]"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[#8a8569]">Global Allowance (ZUSD)</span>
                    <input
                      value={labAllowance}
                      onChange={(e) => setLabAllowance(e.target.value)}
                      className="w-full rounded-md border border-[#321a1c] bg-[#0b0809] px-2.5 py-1.5 font-mono text-[#DCD8B1]"
                    />
                  </label>
                </div>
                <button
                  onClick={handleCreateLabPassport}
                  disabled={busy}
                  className="rounded-lg border border-[#DCD8B1]/35 bg-[#4D1212]/35 hover:bg-[#4D1212]/65 px-4 py-2 text-xs font-medium text-[#DCD8B1] transition-colors"
                >
                  Generate Local Proof Lab Passport
                </button>
              </section>
              <section className="space-y-3">
                <div>
                  <h3 className="flex items-center gap-2 font-display text-sm font-semibold text-[#DCD8B1]">
                    <KeyRound className="h-4 w-4 text-[#86E8B7]" />
                    <span>Enrollment commitment</span>
                  </h3>
                  <p className="mt-1 text-xs text-[#b5b08f]">
                    What a borrower would send to an issuer. The secret stays here, only its hash leaves.
                  </p>
                </div>
                <div className="flex gap-2">
                  <input
                    value={subjectRefInput}
                    onChange={(e) => setSubjectRefInput(e.target.value)}
                    placeholder="subject-ref-id"
                    className="flex-1 rounded-md border border-[#321a1c] bg-[#0b0809] px-2.5 py-1.5 text-xs font-mono text-[#DCD8B1]"
                  />
                  <button
                    onClick={handleGenerateCommitment}
                    disabled={busy}
                    className="rounded-md border border-[#4D1212] bg-[#4D1212]/40 hover:bg-[#4D1212]/70 px-3 py-1.5 text-xs font-medium text-[#DCD8B1] flex items-center gap-1.5"
                  >
                    <ShieldCheck className="h-3.5 w-3.5 text-[#86E8B7]" />
                    <span>Generate Commitment</span>
                  </button>
                </div>
                {commitmentOut && (
                  <div className="relative">
                    <pre className="rounded-lg border border-[#321a1c] bg-[#0b0809] p-3 text-[11px] font-mono text-[#DCD8B1] overflow-x-auto max-h-40">
                      {commitmentOut}
                    </pre>
                    <button
                      onClick={() => navigator.clipboard.writeText(commitmentOut)}
                      className="absolute top-2 right-2 p-1.5 rounded bg-[#130c0d] border border-[#321a1c] text-[#DCD8B1] hover:text-[#86E8B7]"
                      title="Copy commitment payload"
                    >
                      <Copy className="h-3 w-3" />
                    </button>
                  </div>
                )}
              </section>
            </div>
          </Disclosure>
        </>
      )}
    </div>
  );
}
