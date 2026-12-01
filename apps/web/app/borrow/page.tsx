"use client";

import React, { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Lock,
  Send,
  ShieldCheck,
} from "lucide-react";
import { useAppContext } from "@/components/WalletContext";
import {
  buildBrowserWitnessInput,
  deriveCreditIdHex,
  randomNonceDecimal,
} from "@/lib/passport";
import {
  createProtocolClients,
  RpcRestoreNeededError,
  submitWithRestoreCheck,
  type Policy,
} from "@/lib/rpc";
import { hexToBytes, toSorobanProofAndSignals } from "@/lib/proof-codec";
import {
  computeDtiBps,
  formatBps,
  formatZusd,
  parseZusdInput,
  shortenHash,
} from "@/lib/amounts";
import { formatProtocolError } from "@/lib/errors";
import { safeRandomId } from "@/lib/crypto-safe";
import type {
  ProverWorkerError,
  ProverWorkerProgress,
  ProverWorkerSuccess,
} from "@/workers/prover.worker";

const SECONDS_PER_YEAR = 31_536_000n;
const BPS_DENOM = 10_000n;

function ceilDiv(num: bigint, denom: bigint): bigint {
  return num % denom === 0n ? num / denom : num / denom + 1n;
}

function BorrowContent() {
  const searchParams = useSearchParams();
  const initialMarket = searchParams.get("market")?.toUpperCase() === "B" ? "B" : "A";
  const {
    manifest,
    wallet,
    passport,
    ledgerEpoch,
    nearEpochBoundary,
    secondsToUtcMidnight,
    connectWallet,
    refreshWalletState,
  } = useAppContext();

  const [marketKey, setMarketKey] = useState<"A" | "B">(initialMarket);
  const [amountInput, setAmountInput] = useState("3000");
  const [borrowerInput, setBorrowerInput] = useState("");
  const [policy, setPolicy] = useState<Policy | null>(null);
  const [availLiquidity, setAvailLiquidity] = useState<bigint>(0n);
  const [creditIdHex, setCreditIdHex] = useState<string>("");
  const [onChainExposure, setOnChainExposure] = useState<bigint>(0n);
  const [rootActive, setRootActive] = useState<boolean | null>(null);

  const [proving, setProving] = useState(false);
  const [proveStage, setProveStage] = useState<string | null>(null);
  const [proofResult, setProofResult] = useState<
    (ProverWorkerSuccess & { bindingKey: string }) | null
  >(null);
  const [txBusy, setTxBusy] = useState(false);
  const [txSuccess, setTxSuccess] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  useEffect(() => {
    if (wallet?.address && !borrowerInput) {
      setBorrowerInput(wallet.address);
    }
  }, [wallet?.address, borrowerInput]);

  const targetMarketId = manifest
    ? marketKey === "A"
      ? manifest.contracts.marketA.contractId
      : manifest.contracts.marketB.contractId
    : "";

  const loadMarketAndCredit = useCallback(async () => {
    if (!manifest || !targetMarketId) return;
    const clients = createProtocolClients(manifest);
    const mClient = marketKey === "A" ? clients.marketA : clients.marketB;
    const [polSim, poolSim] = await Promise.all([
      clients.policyRegistry.get_active_policy({ market: targetMarketId }).then((tx) => tx.simulate()),
      mClient.get_pool().then((tx) => tx.simulate()),
    ]);
    setPolicy(polSim.result.unwrap());
    setAvailLiquidity(poolSim.result.unwrap().available_liquidity);

    if (passport) {
      const cid = await deriveCreditIdHex(passport, manifest.domains.creditDomainHex);
      setCreditIdHex(cid);
      const [expSim, rootSim] = await Promise.all([
        clients.creditController.get_exposure({ credit_id: hexToBytes(cid) }).then((tx) => tx.simulate()),
        clients.credentialRegistry
          .is_active({ root: hexToBytes(passport.envelope.rootHex), epoch: ledgerEpoch })
          .then((tx) => tx.simulate()),
      ]);
      setOnChainExposure(expSim.result);
      setRootActive(rootSim.result);
    }
  }, [manifest, targetMarketId, marketKey, passport, ledgerEpoch]);

  useEffect(() => {
    loadMarketAndCredit();
  }, [loadMarketAndCredit]);

  const parsedAmount = useMemo(() => {
    try {
      return parseZusdInput(amountInput);
    } catch {
      return null;
    }
  }, [amountInput]);

  const quote = useMemo(() => {
    if (!policy || !parsedAmount || parsedAmount <= 0n) return null;
    const collateral = ceilDiv(parsedAmount * BigInt(policy.collateral_bps), BPS_DENOM);
    const interest = ceilDiv(
      parsedAmount * BigInt(policy.apr_bps) * policy.duration_seconds,
      BPS_DENOM * SECONDS_PER_YEAR
    );
    return { collateral, interest };
  }, [policy, parsedAmount]);

  const activeBorrower = (wallet?.address || borrowerInput).trim();
  const currentBindingKey = `${targetMarketId}:${parsedAmount?.toString() ?? ""}:${activeBorrower}:${policy?.version ?? ""}:${ledgerEpoch.toString()}`;
  const validBoundProof =
    proofResult && proofResult.bindingKey === currentBindingKey ? proofResult : null;

  const eligibilityChecks = useMemo(() => {
    if (!passport || !policy || !parsedAmount) return [];
    const inc = BigInt(passport.envelope.attributes.income);
    const debt = BigInt(passport.envelope.attributes.monthlyDebt);
    const assets = BigInt(passport.envelope.attributes.assets);
    const allowance = BigInt(passport.envelope.attributes.allowance);
    const expiry = BigInt(passport.envelope.attributes.expiryEpoch);
    const dtiBps = computeDtiBps(debt, inc);
    return [
      { label: `Income ≥ ${formatZusd(policy.min_income, { maxFractionDigits: 0 })}`, ok: inc >= policy.min_income },
      { label: `DTI (${formatBps(dtiBps)}) ≤ ${formatBps(policy.max_dti_bps)}`, ok: debt * 10_000n <= inc * BigInt(policy.max_dti_bps) },
      { label: `Assets ≥ ${formatZusd(policy.min_assets, { maxFractionDigits: 0 })}`, ok: assets >= policy.min_assets },
      { label: `Borrow ≤ Pool Cap (${formatZusd(policy.max_principal, { maxFractionDigits: 0 })})`, ok: parsedAmount > 0n && parsedAmount <= policy.max_principal },
      { label: `Global Exposure (${formatZusd(onChainExposure)} + ${formatZusd(parsedAmount)}) ≤ Allowance (${formatZusd(allowance)})`, ok: onChainExposure + parsedAmount <= allowance },
      { label: `Credential Unexpired (epoch ${ledgerEpoch} ≤ ${expiry})`, ok: ledgerEpoch <= expiry },
    ];
  }, [passport, policy, parsedAmount, onChainExposure, ledgerEpoch]);

  const handleGenerateProof = async () => {
    if (!manifest || !passport || !policy || !parsedAmount || parsedAmount <= 0n || !activeBorrower) {
      setErrMsg("Load a local ZK passport, enter a valid Stellar address, and specify a positive amount.");
      return;
    }
    setErrMsg(null);
    setTxSuccess(null);
    setProving(true);
    setProveStage("Spawning dedicated Web Worker...");
    try {
      const witnessInput = await buildBrowserWitnessInput({
        cred: passport,
        creditDomainHex: manifest.domains.creditDomainHex,
        borrowerAddress: activeBorrower,
        policy: {
          marketAddress: targetMarketId,
          version: policy.version,
          minIncome: policy.min_income,
          maxDtiBps: policy.max_dti_bps,
          minAssets: policy.min_assets,
          collateralBps: policy.collateral_bps,
          aprBps: policy.apr_bps,
          durationSeconds: policy.duration_seconds,
          maxPrincipal: policy.max_principal,
        },
        amount: parsedAmount,
        nonce: randomNonceDecimal(),
        epoch: ledgerEpoch,
      });

      const worker = new Worker(
        new URL("../../workers/prover.worker.ts", import.meta.url)
      );
      const reqId = safeRandomId();
      const res = await new Promise<ProverWorkerSuccess>((resolve, reject) => {
        worker.onmessage = (e: MessageEvent<ProverWorkerProgress | ProverWorkerSuccess | ProverWorkerError>) => {
          if (e.data.requestId !== reqId) return;
          if (e.data.type === "progress") {
            setProveStage(e.data.message);
          } else if (e.data.type === "success") {
            worker.terminate();
            resolve(e.data);
          } else if (e.data.type === "error") {
            worker.terminate();
            reject(new Error(e.data.error));
          }
        };
        worker.onerror = (err) => {
          worker.terminate();
          reject(new Error(err.message || "Web Worker crashed during proof generation."));
        };
        worker.postMessage({ requestId: reqId, witnessInput });
      });

      setProofResult({ ...res, bindingKey: currentBindingKey });
      setProveStage(null);
    } catch (err: unknown) {
      setProveStage(null);
      setErrMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setProving(false);
    }
  };

  const handleSubmitBorrow = async () => {
    if (!manifest || !wallet || !validBoundProof || !parsedAmount || !quote) return;
    setTxBusy(true);
    setErrMsg(null);
    setTxSuccess(null);
    try {
      const payload = toSorobanProofAndSignals(
        validBoundProof.proof,
        validBoundProof.publicSignals
      );
      const clients = createProtocolClients(manifest, wallet.address);
      const mClient = marketKey === "A" ? clients.marketA : clients.marketB;
      const maxCol = quote.collateral + 10_000_000n;
      const maxInt = quote.interest + 10_000_000n;

      const assembled = await mClient.borrow({
        borrower: wallet.address,
        amount: parsedAmount,
        max_collateral: maxCol,
        max_interest: maxInt,
        proof: payload.proof,
        signals: payload.signals,
      });

      const sent = await submitWithRestoreCheck(assembled);
      const loan = sent.result.unwrap();
      const txHash = sent.sendTransactionResponse?.hash ?? sent.getTransactionResponse?.txHash ?? "";
      setTxSuccess(
        `Borrowed ${formatZusd(loan.principal)} from Market ${marketKey} (Loan #${loan.id}). Tx: ${txHash}`
      );
      setProofResult(null);
      await Promise.all([loadMarketAndCredit(), refreshWalletState()]);
    } catch (err: unknown) {
      if (err instanceof RpcRestoreNeededError) {
        setErrMsg(`${err.message} (Restore minResourceFee: ${err.minResourceFee})`);
      } else {
        setErrMsg(formatProtocolError(err));
      }
    } finally {
      setTxBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-zinc-50">Prove &amp; Borrow</h1>
        <p className="text-sm text-zinc-400 mt-1">
          Generate a client-side Groth16 BN254 proof inside an isolated Web Worker, then lock ZUSD
          collateral and borrow against your shared global allowance.
        </p>
      </div>

      {!passport && (
        <div className="p-4 rounded-xl border border-amber-500/30 bg-amber-950/20 text-xs text-amber-200 flex items-center justify-between gap-4">
          <span>Load or create a local ZK Credit Passport first to compute your private witness.</span>
          <Link
            href="/passport"
            className="shrink-0 rounded-lg bg-amber-500/20 border border-amber-500/40 px-3 py-1.5 font-medium text-amber-100"
          >
            Open Passport
          </Link>
        </div>
      )}

      {errMsg && (
        <div className="p-3 rounded-lg border border-rose-500/30 bg-rose-950/30 text-xs text-rose-200 break-words">
          {errMsg}
        </div>
      )}
      {txSuccess && (
        <div className="p-3 rounded-lg border border-emerald-500/30 bg-emerald-950/30 text-xs font-mono text-emerald-200 flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
          <span className="break-all">{txSuccess}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 rounded-xl border border-zinc-800 bg-zinc-900/40 p-6 space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="space-y-1.5 text-xs">
              <span className="text-zinc-400">Target Lending Market</span>
              <select
                value={marketKey}
                onChange={(e) => setMarketKey(e.target.value as "A" | "B")}
                className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs font-mono text-zinc-100"
              >
                <option value="A">Market A — Conservative (Policy v{marketKey === "A" ? policy?.version ?? 1 : ""})</option>
                <option value="B">Market B — Flexible (Policy v{marketKey === "B" ? policy?.version ?? 1 : ""})</option>
              </select>
            </label>

            <label className="space-y-1.5 text-xs">
              <span className="text-zinc-400">Borrow Principal Amount (ZUSD)</span>
              <input
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
                className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs font-mono text-zinc-100"
                placeholder="3000"
              />
            </label>
          </div>

          <label className="block space-y-1.5 text-xs">
            <span className="text-zinc-400">
              Bound Borrower Address (committed inside ZK `borrower_binding`)
            </span>
            <input
              value={wallet?.address || borrowerInput}
              onChange={(e) => setBorrowerInput(e.target.value)}
              disabled={Boolean(wallet)}
              placeholder="G... Stellar Testnet address"
              className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs font-mono text-zinc-200 disabled:opacity-70"
            />
          </label>

          {quote && policy && (
            <div className="rounded-lg border border-zinc-800 bg-zinc-950/70 p-4 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div>
                <div className="text-zinc-500">Required Collateral ({formatBps(policy.collateral_bps)})</div>
                <div className="font-mono tabular-nums text-zinc-100 mt-0.5">
                  {formatZusd(quote.collateral)}
                </div>
              </div>
              <div>
                <div className="text-zinc-500">Fixed Interest ({formatBps(policy.apr_bps)})</div>
                <div className="font-mono tabular-nums text-zinc-100 mt-0.5">
                  {formatZusd(quote.interest)}
                </div>
              </div>
              <div>
                <div className="text-zinc-500">Pool Available</div>
                <div className="font-mono tabular-nums text-emerald-300 mt-0.5">
                  {formatZusd(availLiquidity)}
                </div>
              </div>
              <div>
                <div className="text-zinc-500">Day Epoch</div>
                <div className="font-mono tabular-nums text-violet-300 mt-0.5">
                  {ledgerEpoch.toString()} ({secondsToUtcMidnight}s left)
                </div>
              </div>
            </div>
          )}

          {nearEpochBoundary && (
            <div className="flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-950/20 p-3 text-xs text-amber-200">
              <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0" />
              <span>Less than 2 minutes before UTC midnight rollover — wait or regenerate proof right after rollover.</span>
            </div>
          )}

          {proveStage && (
            <div className="flex items-center gap-2 rounded-lg border border-violet-500/30 bg-violet-950/20 p-3 text-xs font-mono text-violet-200">
              <Cpu className="h-4 w-4 text-violet-400 animate-pulse shrink-0" />
              <span>{proveStage}</span>
            </div>
          )}

          {proofResult && !validBoundProof && (
            <div className="rounded-lg border border-amber-500/30 bg-amber-950/20 p-3 text-xs text-amber-200">
              Quote parameters changed after proving. Regenerate proof to bind updated amount, market, address, or policy version.
            </div>
          )}

          {validBoundProof && (
            <div className="rounded-lg border border-emerald-500/30 bg-emerald-950/20 p-4 space-y-2 text-xs font-mono">
              <div className="flex items-center justify-between text-emerald-300">
                <span className="flex items-center gap-1.5 font-semibold">
                  <ShieldCheck className="h-4 w-4" />
                  Client Proof Ready &amp; Self-Verified
                </span>
                <span>{validBoundProof.provingTimeMs} ms (Web Worker)</span>
              </div>
              <div className="text-zinc-400">
                Nullifier: {shortenHash(validBoundProof.sorobanSignalsHex[8], 10, 8)} • WASM SHA-256 verified
              </div>
            </div>
          )}

          <div className="flex flex-wrap gap-3 pt-1">
            <button
              onClick={handleGenerateProof}
              disabled={proving || !passport || !policy || !parsedAmount || !activeBorrower}
              className="inline-flex items-center gap-2 rounded-lg bg-violet-600 hover:bg-violet-500 disabled:opacity-40 px-4 py-2.5 text-xs font-medium text-white transition-colors"
            >
              <Lock className="h-3.5 w-3.5" />
              <span>{proving ? "Proving..." : "1. Generate ZK Proof (Browser Worker)"}</span>
            </button>

            {wallet ? (
              <button
                onClick={handleSubmitBorrow}
                disabled={!validBoundProof || txBusy || rootActive === false}
                className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 px-4 py-2.5 text-xs font-medium text-white transition-colors"
              >
                <Send className="h-3.5 w-3.5" />
                <span>{txBusy ? "Submitting to Testnet..." : "2. Sign & Borrow on Testnet"}</span>
              </button>
            ) : (
              <button
                onClick={connectWallet}
                className="rounded-lg border border-zinc-700 hover:border-zinc-500 px-4 py-2.5 text-xs font-medium text-zinc-200"
              >
                Connect Freighter to Sign Borrow
              </button>
            )}
          </div>
          {rootActive === false && (
            <p className="text-[11px] font-mono text-amber-400">
              Loaded passport root is not active on Testnet CredentialRegistry (e.g. Ephemeral Lab passport). Use `/proof` or import an Issuer-published Testnet credential JSON for on-chain borrows.
            </p>
          )}
        </div>

        <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-6 space-y-4">
          <h2 className="text-sm font-semibold text-zinc-100">
            Local Underwriting Pre-Flight
          </h2>
          <p className="text-xs text-zinc-400">
            Evaluated locally against Market {marketKey} active policy v{policy?.version ?? "..."} and live shared exposure ({creditIdHex ? shortenHash(creditIdHex, 6, 4) : "no credit ID"}).
          </p>
          <div className="space-y-2">
            {eligibilityChecks.map((c) => (
              <div
                key={c.label}
                className={`p-2.5 rounded-lg border text-xs font-mono flex items-center justify-between gap-2 ${
                  c.ok
                    ? "border-emerald-500/20 bg-emerald-950/15 text-emerald-300"
                    : "border-rose-500/30 bg-rose-950/20 text-rose-300"
                }`}
              >
                <span>{c.label}</span>
                <span>{c.ok ? "PASS" : "FAIL"}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export default function BorrowPage() {
  return (
    <Suspense fallback={<div className="text-xs font-mono text-zinc-400">Loading borrow interface...</div>}>
      <BorrowContent />
    </Suspense>
  );
}
