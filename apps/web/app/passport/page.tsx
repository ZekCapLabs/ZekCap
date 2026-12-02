"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import {
  CheckCircle2,
  Copy,
  Download,
  FlaskConical,
  KeyRound,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { Disclosure, FunnelSteps } from "../../components/FunnelSteps";
import { useAppContext } from "../../components/WalletContext";
import {
  computeDtiBps,
  formatBps,
  formatZusd,
  parseZusdInput,
  shortenHash,
} from "../../lib/amounts";
import { isPublicDemoPassport, pickDemoPassport } from "../../lib/demo-access";
import {
  createBrowserCommitmentRequest,
  createEphemeralLabCredential,
  deriveCreditIdHex,
  recombineEnvelopeInBrowser,
  validateBrowserCredential,
} from "../../lib/passport";
import { createProtocolClients } from "../../lib/rpc";
import { hexToBytes } from "../../lib/proof-codec";

function downloadJsonFile(filename: string, payload: unknown) {
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export default function PassportPage() {
  const {
    appMode,
    setAppMode,
    modeLocked,
    manifest,
    wallet,
    walletBusy,
    connectWallet,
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
  const [importErr, setImportErr] = useState<string | null>(null);
  const [combineErr, setCombineErr] = useState<string | null>(null);

  // 3-step blind issuer issuance & browser combine state
  const [subjectRefInput, setSubjectRefInput] = useState("borrower-web-1");
  const [pendingSecretHex, setPendingSecretHex] = useState<string>("");
  const [issuerRequestOut, setIssuerRequestOut] = useState<{
    subjectRef: string;
    secretCommitmentHex: string;
    ownerAddress?: string;
  } | null>(null);
  const [envelopeText, setEnvelopeText] = useState<string>("");
  const [manualSecretInput, setManualSecretInput] = useState<string>("");
  const [prodTab, setProdTab] = useState<"create" | "import">("create");
  const [prodStep, setProdStep] = useState<1 | 2 | 3>(1);
  const [showSecretFallback, setShowSecretFallback] = useState(false);

  // Ephemeral proof lab generator
  const [labIncome, setLabIncome] = useState("8000");
  const [labDebt, setLabDebt] = useState("960");
  const [labAssets, setLabAssets] = useState("50000");
  const [labAllowance, setLabAllowance] = useState("10000");
  const [busy, setBusy] = useState(false);
  const [showPrivate, setShowPrivate] = useState(false);

  useEffect(() => {
    setErrMsg(null);
    setStatusMsg(null);
    setImportErr(null);
    setCombineErr(null);
  }, [isProd]);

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
    setImportErr(null);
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
      const msg = err instanceof Error ? err.message : String(err);
      setImportErr(msg);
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
    setStatusMsg(null);
    setCombineErr(null);
    setBusy(true);
    try {
      const ref = subjectRefInput.trim() || "borrower-web-1";
      const req = await createBrowserCommitmentRequest(ref, wallet?.address ?? null);
      setPendingSecretHex(req.subjectSecretHex);
      setManualSecretInput(req.subjectSecretHex);
      setIssuerRequestOut(req.issuerRequest);
      setProdStep(2);
    } catch (err: unknown) {
      setErrMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSecretBackupUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text()) as { subjectSecretHex?: unknown };
      if (typeof parsed.subjectSecretHex !== "string") {
        throw new Error("Backup file does not contain `subjectSecretHex`.");
      }
      setManualSecretInput(parsed.subjectSecretHex.trim());
      setStatusMsg("Restored private secret into memory for Step 3 combine.");
      setCombineErr(null);
    } catch (err: unknown) {
      setCombineErr(err instanceof Error ? err.message : String(err));
    }
  };

  const handleEnvelopeFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setCombineErr(null);
    setEnvelopeText(await file.text());
  };

  const handleCombineEnvelope = async () => {
    setErrMsg(null);
    setCombineErr(null);
    setStatusMsg(null);
    setBusy(true);
    try {
      const secretToUse = (manualSecretInput || pendingSecretHex).trim();
      const combined = await recombineEnvelopeInBrowser(
        JSON.parse(envelopeText),
        secretToUse || undefined
      );
      setPassport(combined);
      setEnvelopeText("");
      setStatusMsg(
        "Step 3 done: Issuer envelope verified against your secret and Merkle proof. Passport is now active in browser memory!"
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setCombineErr(msg);
    } finally {
      setBusy(false);
    }
  };

  const handleLoadDemoPassport = async () => {
    if (!manifest) return;
    setErrMsg(null);
    setStatusMsg(null);
    setBusy(true);
    try {
      const choice = await pickDemoPassport(manifest, ledgerEpoch);
      setPassport(choice.credential);
      setStatusMsg(
        `Loaded verified Testnet demo passport (${choice.credential.envelope.subjectRef}). You can now continue to Step 2: Borrow.`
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

  const activeSecretHex = (manualSecretInput || pendingSecretHex).trim();

  const renderImportSection = (compactTitle?: string) => (
    <div className="space-y-4">
      {compactTitle && (
        <h3 className="font-display text-base font-semibold text-[#DCD8B1]">{compactTitle}</h3>
      )}
      <p className="text-xs text-[#b5b08f]">
        Already received a combined <span className="font-mono text-[#DCD8B1]">LocalBorrowerCredential</span> JSON file? Load it directly into browser memory — nothing uploads to any server.
      </p>
      <input
        type="file"
        accept=".json,application/json"
        onChange={handleFileUpload}
        className="block w-full text-xs text-[#b5b08f] file:mr-3 file:rounded-lg file:border file:border-[#4D1212] file:bg-[#4D1212]/40 file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-[#DCD8B1] hover:file:bg-[#4D1212]/70"
      />
      <textarea
        value={importText}
        onChange={(e) => {
          setImportErr(null);
          setImportText(e.target.value);
        }}
        placeholder="Or paste LocalBorrowerCredential JSON here..."
        rows={4}
        className="w-full rounded-lg border border-[#321a1c] bg-[#0b0809] p-3 text-xs font-mono text-[#DCD8B1] focus:outline-none focus:border-[#86E8B7]"
      />
      {importErr && (
        <div role="alert" data-testid="import-inline-error" className="p-3 rounded-lg border border-[#a94444]/60 bg-[#4D1212]/50 text-xs text-[#f5d0cc] break-words">
          {importErr}
        </div>
      )}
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
            {isProd ? "Keep in volatile tab memory until closed" : "Keep it until I close this tab"}
          </span>
          <span className="block text-[#8a8569] mt-0.5">
            Off by default: clears on reload. Never written to persistent disk or localStorage.
          </span>
        </span>
      </label>
    </div>
  );

  const renderIssuerFlowSection = () => (
    <div className="space-y-5">
      {/* 3-step sub-progress: shows strictly ONE active step at a time */}
      <ol className="grid grid-cols-3 gap-2 text-xs" aria-label="Issuer onboarding steps">
        {(
          [
            [1, "1. Create key"],
            [2, "2. Get issuer file"],
            [3, "3. Activate"],
          ] as const
        ).map(([stepNum, label]) => {
          const isCurrent = prodStep === stepNum;
          const isDone = prodStep > stepNum;
          return (
            <li key={stepNum}>
              <button
                type="button"
                onClick={() => {
                  if (stepNum === 1 || stepNum === 3 || issuerRequestOut) setProdStep(stepNum);
                }}
                disabled={stepNum === 2 && !issuerRequestOut}
                className={`w-full rounded-lg border px-2.5 py-2 text-left font-medium transition-colors ${
                  isCurrent
                    ? "border-[#86E8B7] bg-[#86E8B7]/10 text-[#86E8B7]"
                    : isDone
                      ? "border-[#86E8B7]/35 bg-[#0b0809] text-[#DCD8B1]"
                      : "border-[#321a1c] bg-[#0b0809]/60 text-[#8a8569]"
                } disabled:opacity-45`}
              >
                {isDone ? "✓ " : ""}
                {label}
              </button>
            </li>
          );
        })}
      </ol>

      {prodStep === 1 && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 font-display text-base font-semibold text-[#DCD8B1]">
              <KeyRound className="h-4 w-4 text-[#86E8B7]" />
              <span>Step 1 · Create your private passport key</span>
            </h3>
            {wallet ? (
              <span className="text-[11px] font-mono text-[#86E8B7]">
                Owner wallet: {shortenHash(wallet.address, 6, 4)}
              </span>
            ) : (
              <button
                type="button"
                onClick={connectWallet}
                disabled={walletBusy || !manifest}
                className="text-[11px] text-[#86E8B7] underline underline-offset-4 hover:text-[#9ef0c6] disabled:opacity-40"
              >
                {walletBusy ? "Connecting wallet..." : "Optional: connect wallet to bind owner"}
              </button>
            )}
          </div>
          <p className="text-xs text-[#b5b08f]">
            Creates a secret key in this tab and prepares a blinded request for an external credit issuer. Your secret never leaves your device.
          </p>
          <label className="block space-y-1.5">
            <span className="block text-[11px] text-[#8a8569]">
              Passport label (optional filename tag, e.g. my-passport)
            </span>
            <input
              value={subjectRefInput}
              onChange={(e) => setSubjectRefInput(e.target.value)}
              placeholder="e.g. my-passport"
              className="w-full rounded-md border border-[#321a1c] bg-[#0b0809] px-3 py-2 text-xs font-mono text-[#DCD8B1]"
            />
          </label>
          <button
            type="button"
            onClick={handleGenerateCommitment}
            disabled={busy}
            className="w-full sm:w-auto rounded-lg bg-[#86E8B7] hover:bg-[#9ef0c6] disabled:opacity-40 px-4 py-2.5 text-xs font-semibold text-[#140708] inline-flex items-center justify-center gap-1.5 transition-colors"
          >
            <ShieldCheck className="h-4 w-4" />
            <span>1. Create Secret &amp; Request →</span>
          </button>
        </div>
      )}

      {prodStep === 2 && (
        <div className="space-y-4">
          <div className="rounded-lg border border-[#86E8B7]/35 bg-[#86E8B7]/10 px-3 py-2 text-xs text-[#86E8B7] flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>Step 1 done — your private key is held safely in this browser tab.</span>
          </div>
          <div>
            <h3 className="font-display text-base font-semibold text-[#DCD8B1]">
              Step 2 · Get signed approval from a Credit Issuer
            </h3>
            <p className="mt-1 text-xs text-[#b5b08f]">
              This public website has no automated bank/KYC server. Save your key backup, send ONLY the public <span className="font-mono text-[#DCD8B1]">Issuer Request</span> below to an authorized issuer (or operator CLI), and wait for their <span className="font-mono text-[#DCD8B1]">IssuerEnvelope</span> JSON.
            </p>
          </div>
          {issuerRequestOut ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => navigator.clipboard.writeText(JSON.stringify(issuerRequestOut, null, 2))}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#4D1212] bg-[#4D1212]/40 hover:bg-[#4D1212]/70 px-3 py-1.5 text-xs text-[#DCD8B1]"
                >
                  <Copy className="h-3.5 w-3.5 text-[#86E8B7]" />
                  <span>Copy Issuer Request JSON</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    downloadJsonFile(`${issuerRequestOut.subjectRef}-private-secret.json`, {
                      subjectRef: issuerRequestOut.subjectRef,
                      subjectSecretHex: pendingSecretHex,
                      warning:
                        "KEEP PRIVATE — key backup ONLY (NOT an IssuerEnvelope). Do not send to the issuer.",
                    })
                  }
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#321a1c] bg-[#0b0809] hover:border-[#86E8B7]/60 px-3 py-1.5 text-xs text-[#DCD8B1]"
                >
                  <Download className="h-3.5 w-3.5 text-[#DCD8B1]" />
                  <span>Save Private Secret Backup</span>
                </button>
              </div>
              <pre className="rounded-lg border border-[#321a1c] bg-[#0b0809] p-3 text-[11px] font-mono text-[#DCD8B1] overflow-x-auto max-h-36">
                {JSON.stringify(issuerRequestOut, null, 2)}
              </pre>
              <details className="text-xs text-[#8a8569]">
                <summary className="cursor-pointer hover:text-[#86E8B7] select-none py-1">
                  For self-hosted issuer operators: show CLI command
                </summary>
                <pre className="mt-2 rounded-md border border-[#321a1c] bg-[#0b0809] p-2.5 text-[11px] font-mono text-[#DCD8B1] overflow-x-auto">
                  {`npx tsx apps/issuer/src/main.ts issue --issuer ${manifest?.network === "mainnet" ? "<AUTHORIZED_ISSUER_G...>" : "GDG5KGISDQJBU7EJ2VFEP4GODRAIM73AJDJKK2IQOZGYQLCSMS4CASP3"} --subject ${issuerRequestOut.subjectRef} --commitment ${issuerRequestOut.secretCommitmentHex} ${wallet ? `--owner ${wallet.address}` : "--owner <YOUR_G_WALLET>"} --income 80000000000 --debt 9600000000 --assets 500000000000 --allowance 100000000000 --expiry ${(ledgerEpoch + 365n).toString()} --out ${issuerRequestOut.subjectRef}-envelope.json`}
                </pre>
              </details>
            </div>
          ) : (
            <p className="text-xs text-[#DCD8B1]/75">
              Generate your Step 1 key first to view your request payload.
            </p>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <button
              type="button"
              onClick={() => setProdStep(1)}
              className="rounded-lg border border-[#321a1c] px-3 py-2 text-xs text-[#b5b08f] hover:text-[#DCD8B1]"
            >
              ← Back to Step 1
            </button>
            <button
              type="button"
              onClick={() => setProdStep(3)}
              className="rounded-lg bg-[#86E8B7] hover:bg-[#9ef0c6] px-4 py-2 text-xs font-semibold text-[#140708] inline-flex items-center gap-1.5 transition-colors"
            >
              <span>I have the IssuerEnvelope → Continue to Step 3</span>
            </button>
          </div>
        </div>
      )}

      {prodStep === 3 && (
        <div className="space-y-4">
          <h3 className="font-display text-base font-semibold text-[#DCD8B1]">
            Step 3 · Combine IssuerEnvelope with your secret
          </h3>
          <p className="text-xs text-[#b5b08f]">
            Upload or paste the signed <span className="font-mono text-[#DCD8B1]">IssuerEnvelope</span> JSON returned by your issuer in Step 2 (not your <span className="font-mono text-[#DCD8B1]">*-private-secret.json</span> key backup).
          </p>
          <label className="block space-y-1.5">
            <span className="block text-[11px] text-[#8a8569]">
              Signed IssuerEnvelope JSON file
            </span>
            <input
              type="file"
              accept=".json,application/json"
              onChange={handleEnvelopeFileUpload}
              className="block w-full text-xs text-[#b5b08f] file:mr-3 file:rounded-lg file:border file:border-[#4D1212] file:bg-[#4D1212]/40 file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-[#DCD8B1] hover:file:bg-[#4D1212]/70"
            />
          </label>
          <textarea
            value={envelopeText}
            onChange={(e) => {
              setCombineErr(null);
              setEnvelopeText(e.target.value);
            }}
            placeholder="Paste IssuerEnvelope JSON from Step 2 here..."
            rows={4}
            className="w-full rounded-lg border border-[#321a1c] bg-[#0b0809] p-3 text-xs font-mono text-[#DCD8B1] focus:outline-none focus:border-[#86E8B7]"
          />
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <span className={activeSecretHex ? "text-[#86E8B7]" : "text-[#DCD8B1]/80"}>
              {activeSecretHex
                ? "✓ Your private key from Step 1 is ready in browser RAM."
                : "No key in tab memory yet — paste or load your Step 1 secret backup:"}
            </span>
            <div className="flex items-center gap-3">
              <label className="text-[#86E8B7] cursor-pointer hover:underline">
                <span>Load secret backup file</span>
                <input type="file" accept=".json,application/json" onChange={handleSecretBackupUpload} className="hidden" />
              </label>
              {activeSecretHex && (
                <button
                  type="button"
                  onClick={() => setShowSecretFallback((v) => !v)}
                  className="text-[#8a8569] hover:text-[#DCD8B1]"
                >
                  {showSecretFallback ? "Hide key box" : "Edit key"}
                </button>
              )}
            </div>
          </div>
          {(!activeSecretHex || showSecretFallback) && (
            <input
              type="password"
              value={manualSecretInput}
              onChange={(e) => {
                setCombineErr(null);
                setManualSecretInput(e.target.value);
              }}
              placeholder="Paste subjectSecretHex (64 hex chars)"
              className="w-full rounded-md border border-[#321a1c] bg-[#0b0809] px-2.5 py-1.5 text-xs font-mono text-[#DCD8B1]"
            />
          )}
          {combineErr && (
            <div role="alert" data-testid="combine-inline-error" className="p-3 rounded-lg border border-[#a94444]/60 bg-[#4D1212]/50 text-xs text-[#f5d0cc] break-words">
              {combineErr}
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <button
              type="button"
              onClick={() => setProdStep(2)}
              className="rounded-lg border border-[#321a1c] px-3 py-2 text-xs text-[#b5b08f] hover:text-[#DCD8B1]"
            >
              ← Back to Step 2
            </button>
            <button
              type="button"
              onClick={handleCombineEnvelope}
              disabled={busy || !envelopeText.trim() || (!activeSecretHex && !envelopeText.includes("subjectSecretHex"))}
              className="rounded-lg bg-[#86E8B7] hover:bg-[#9ef0c6] disabled:opacity-40 px-4 py-2 text-xs font-semibold text-[#140708] transition-colors"
            >
              3. Combine &amp; Activate Passport →
            </button>
          </div>
        </div>
      )}
    </div>
  );

  const renderOnboardingOptions = () =>
    isProd ? (
      <div className="space-y-5">
        <div role="tablist" aria-label="Onboarding method" className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <button
            type="button"
            role="tab"
            aria-selected={prodTab === "create"}
            onClick={() => setProdTab("create")}
            className={`rounded-xl border px-4 py-3 text-left transition-colors ${
              prodTab === "create"
                ? "border-[#86E8B7] bg-[#130c0d]"
                : "border-[#321a1c] bg-[#130c0d]/50 hover:border-[#4D1212]"
            }`}
          >
            <div className="font-display text-sm font-semibold text-[#DCD8B1]">
              Create via external issuer (3 steps)
            </div>
            <div className="text-xs text-[#8a8569] mt-0.5">
              Guided 1-step-at-a-time setup
            </div>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={prodTab === "import"}
            onClick={() => setProdTab("import")}
            className={`rounded-xl border px-4 py-3 text-left transition-colors ${
              prodTab === "import"
                ? "border-[#86E8B7] bg-[#130c0d]"
                : "border-[#321a1c] bg-[#130c0d]/50 hover:border-[#4D1212]"
            }`}
          >
            <div className="font-display text-sm font-semibold text-[#DCD8B1]">
              I already have a passport file
            </div>
            <div className="text-xs text-[#8a8569] mt-0.5">
              Upload a combined JSON file in 1 click
            </div>
          </button>
        </div>

        <section className="rounded-xl border border-[#321a1c] bg-[#130c0d]/85 p-4 sm:p-6">
          {prodTab === "create"
            ? renderIssuerFlowSection()
            : renderImportSection("Import Existing Passport File")}
        </section>
      </div>
    ) : (
      <div className="space-y-5">
        <section className="rounded-xl border border-[#86E8B7]/35 bg-[#130c0d]/90 p-5 sm:p-6 space-y-5">
          <div>
            <h2 className="font-display text-lg sm:text-xl font-semibold text-[#DCD8B1]">
              Get a Verified Testnet Passport
            </h2>
            <p className="text-xs sm:text-sm text-[#b5b08f] mt-1.5">
              Loads a verified synthetic Testnet credit passport directly into your browser tab so you can proceed to Borrow in one click. Private financial numbers stay in your browser and never upload on-chain.
            </p>
          </div>

          <dl className="grid grid-cols-3 gap-3 rounded-lg border border-[#321a1c] bg-[#0b0809]/70 p-3.5 text-xs">
            <div>
              <dt className="text-[#8a8569]">Verified income</dt>
              <dd className="mt-0.5 font-mono font-semibold text-[#DCD8B1]">8,000 ZUSD/mo</dd>
            </div>
            <div>
              <dt className="text-[#8a8569]">Credit limit</dt>
              <dd className="mt-0.5 font-mono font-semibold text-[#86E8B7]">10,000 ZUSD</dd>
            </div>
            <div>
              <dt className="text-[#8a8569]">Registry status</dt>
              <dd className="mt-0.5 font-mono font-semibold text-[#DCD8B1]">Active on Testnet</dd>
            </div>
          </dl>

          <button
            type="button"
            onClick={handleLoadDemoPassport}
            disabled={busy || !manifest}
            className="w-full rounded-lg bg-[#86E8B7] hover:bg-[#9ef0c6] disabled:opacity-40 px-5 py-3.5 text-sm font-semibold text-[#140708] transition-colors flex items-center justify-center gap-2"
          >
            <ShieldCheck className="h-4 w-4" />
            <span>{busy ? "Activating demo passport..." : "Use demo passport →"}</span>
          </button>
        </section>

        <Disclosure title="Developer tools: import passport JSON or create Sandbox tester" testId="tools">
          <div className="space-y-6">
            {renderImportSection("Import passport JSON file")}

            <div className="border-t border-[#321a1c] pt-5 space-y-4">
              <div>
                <h3 className="flex items-center gap-2 font-display text-sm font-semibold text-[#DCD8B1]">
                  <FlaskConical className="h-4 w-4 text-[#DCD8B1]" />
                  <span>Sandbox passport (Proof Workbench testing only)</span>
                </h3>
                <p className="mt-1 text-xs text-[#b5b08f]">
                  Made locally with numbers you choose for testing proofs in Proof Workbench. It is not anchored in the on-chain registry, so lenders refuse it.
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
            </div>
          </div>
        </Disclosure>
      </div>
    );

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <FunnelSteps current={1} />

      <div>
        <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-[#DCD8B1]">
          {isProd ? "Credit Passport & Onboarding" : "Step 1 · Your ZK Passport"}
        </h1>
        <p className="text-sm text-[#b5b08f] mt-1">
          {isProd
            ? "Stage 1 is purely your ZK Credit Passport: create a 3-step issuer passport or import an existing JSON file before borrowing."
            : "Stage 1 is purely getting your ZK Credit Passport (stored only in this browser). Once ready, you move to Step 2 to connect your wallet and borrow."}
        </p>
      </div>

      {isProd && !modeLocked && (
        <div className="rounded-xl border border-[#4D1212] bg-[#4D1212]/25 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="text-sm font-display font-semibold text-[#DCD8B1]">
              Want to try borrowing right now without an issuer?
            </div>
            <p className="text-xs text-[#b5b08f]">
              This public web interface has no automated bank or KYC server attached. Switch to Testnet Demo mode to load a pre-issued borrower and fund a test wallet on Step 2.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setAppMode("demo")}
            className="shrink-0 rounded-lg bg-[#86E8B7] hover:bg-[#9ef0c6] px-4 py-2 text-xs font-semibold text-[#140708] transition-colors"
          >
            Switch to Testnet Demo
          </button>
        </div>
      )}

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
        <section aria-labelledby="passport-title" className="rounded-xl border border-[#86E8B7]/35 bg-[#130c0d]/90 p-4 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 id="passport-title" className="font-display text-lg font-semibold text-[#DCD8B1]">
                Your passport
              </h2>
              <p className="text-xs text-[#b5b08f] mt-0.5">
                {passport.envelope.subjectRef}, {passport.mode === "issuer_imported" ? "issued and confirmed" : "sandbox only, cannot borrow"}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  downloadJsonFile(`${passport.envelope.subjectRef || "zekcap"}-passport.json`, {
                    schema: "zekcap.local-credential.v1",
                    subjectSecretHex: passport.subjectSecretHex,
                    envelope: passport.envelope,
                  })
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#321a1c] bg-[#0b0809] hover:border-[#86E8B7]/60 px-3 py-1.5 text-xs text-[#DCD8B1] transition-colors"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Download JSON</span>
              </button>
              <button
                onClick={() => setPassport(null)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#4D1212] bg-[#4D1212]/25 hover:bg-[#4D1212]/60 px-3 py-1.5 text-xs text-[#DCD8B1] transition-colors"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Remove</span>
              </button>
            </div>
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

          {!isProd && isPublicDemoPassport(passport) && (
            <p className="mt-2 text-xs text-[#DCD8B1]/80">
              Demo passports are public: anyone can read their data and secret, and all visitors share their credit limits. A real passport binds to your wallet.
            </p>
          )}

          <label className="mt-4 flex items-start gap-2.5 text-xs text-[#b5b08f] cursor-pointer">
            <input
              type="checkbox"
              checked={sessionPersistEnabled}
              onChange={(e) => setSessionPersistEnabled(e.target.checked)}
              className="mt-0.5 rounded border-[#4D1212] bg-[#0b0809] accent-[#86E8B7]"
            />
            <span>
              <span className="font-medium text-[#DCD8B1]">
                {isProd ? "Keep in volatile tab memory until closed" : "Keep it until I close this tab"}
              </span>
              <span className="block text-[#8a8569]">
                Off by default: clears on reload. Never written to localStorage or disk.
              </span>
            </span>
          </label>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => setShowPrivate((v) => !v)}
              aria-expanded={showPrivate}
              className="text-xs text-[#86E8B7] underline underline-offset-4"
            >
              {showPrivate ? "Hide private data" : "Show private data"}
            </button>
          </div>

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

          {passport.mode === "issuer_imported" && (
            <Link
              href="/borrow"
              className="mt-5 block rounded-lg bg-[#86E8B7] hover:bg-[#9ef0c6] px-5 py-3.5 text-center font-display text-base font-semibold text-[#140708] transition-colors"
            >
              Continue to Step 2: Borrow →
            </Link>
          )}
        </section>
      )}

      {passport ? (
        <Disclosure title="Need another passport? Switch, import, or create a new one" testId="replace-passport">
          {renderOnboardingOptions()}
        </Disclosure>
      ) : (
        renderOnboardingOptions()
      )}
    </div>
  );
}
