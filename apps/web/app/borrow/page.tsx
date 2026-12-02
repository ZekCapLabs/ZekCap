"use client";

import React, { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import {
  AlertTriangle,
  CheckCircle2,
} from "lucide-react";
import { Disclosure, FunnelSteps } from "@/components/FunnelSteps";
import { useAppContext } from "@/components/WalletContext";
import { missingForLoan, quoteLoan } from "@/lib/funnel";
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
  formatDurationDays,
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

const LENDERS = [
  { key: "A" as const, name: "Lender A", about: "Cheaper, stricter rules" },
  { key: "B" as const, name: "Lender B", about: "Longer, softer rules" },
];

function BorrowContent() {
  const searchParams = useSearchParams();
  const initialMarket = searchParams.get("market")?.toUpperCase() === "B" ? "B" : "A";
  const {
    manifest,
    wallet,
    passport,
    zusdBalance,
    ledgerEpoch,
    ledgerTimestampSec,
    nearEpochBoundary,
    refreshWalletState,
    activeLoanCount,
    setActiveLoanCount,
  } = useAppContext();

  const [marketKey, setMarketKey] = useState<"A" | "B">(initialMarket);
  const [amountInput, setAmountInput] = useState("3000");
  const [policies, setPolicies] = useState<Partial<Record<"A" | "B", Policy>>>({});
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
  const [received, setReceived] = useState<{ principal: bigint; due: bigint; txHash: string } | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const policy = policies[marketKey] ?? null;

  const targetMarketId = manifest
    ? marketKey === "A"
      ? manifest.contracts.marketA.contractId
      : manifest.contracts.marketB.contractId
    : "";

  const loadMarketAndCredit = useCallback(async () => {
    if (!manifest || !targetMarketId) return;
    const clients = createProtocolClients(manifest);
    const mClient = marketKey === "A" ? clients.marketA : clients.marketB;
    const [polA, polB, poolSim] = await Promise.all([
      clients.policyRegistry.get_active_policy({ market: manifest.contracts.marketA.contractId }),
      clients.policyRegistry.get_active_policy({ market: manifest.contracts.marketB.contractId }),
      mClient.get_pool().then((tx) => tx.simulate()),
    ]);
    setPolicies({ A: polA.result.unwrap(), B: polB.result.unwrap() });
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
    loadMarketAndCredit().catch((err: unknown) => setErrMsg(formatProtocolError(err)));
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
    return quoteLoan(parsedAmount, policy);
  }, [policy, parsedAmount]);

  const activeBorrower = wallet?.address ?? "";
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
      { label: `Income of at least ${formatZusd(policy.min_income, { maxFractionDigits: 0 })}`, ok: inc >= policy.min_income },
      { label: `Debt at most ${formatBps(policy.max_dti_bps)} of income (yours ${formatBps(dtiBps)})`, ok: debt * 10_000n <= inc * BigInt(policy.max_dti_bps) },
      { label: `Assets of at least ${formatZusd(policy.min_assets, { maxFractionDigits: 0 })}`, ok: assets >= policy.min_assets },
      { label: `Amount up to ${formatZusd(policy.max_principal, { maxFractionDigits: 0 })}`, ok: parsedAmount > 0n && parsedAmount <= policy.max_principal },
      { label: `All loans together within your limit of ${formatZusd(allowance, { maxFractionDigits: 0 })}`, ok: onChainExposure + parsedAmount <= allowance },
      { label: "Passport not expired", ok: ledgerEpoch <= expiry },
    ];
  }, [passport, policy, parsedAmount, onChainExposure, ledgerEpoch]);

  const handleGenerateProof = async () => {
    if (!manifest || !passport || !policy || !parsedAmount || parsedAmount <= 0n || !activeBorrower) {
      setErrMsg("Enter an amount greater than zero.");
      return;
    }
    setErrMsg(null);
    setReceived(null);
    setProving(true);
    setProveStage("Starting...");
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
    setReceived(null);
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
      setReceived({ principal: loan.principal, due: loan.due_at, txHash });
      setActiveLoanCount(activeLoanCount + 1);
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

  const missing = missingForLoan({ wallet, zusdBalance, passport });
  const blockedBySetup = missing.filter((m) => m !== "zusd");
  const failed = eligibilityChecks.filter((c) => !c.ok);
  const shortOfCollateral = quote !== null && zusdBalance !== null && zusdBalance < quote.collateral;
  const shortOfLiquidity = parsedAmount !== null && policy !== null && parsedAmount > availLiquidity;
  const remaining = passport
    ? (() => {
        const limit = BigInt(passport.envelope.attributes.allowance);
        return limit > onChainExposure ? limit - onChainExposure : 0n;
      })()
    : null;
  const dueDate =
    policy &&
    new Date((ledgerTimestampSec + Number(policy.duration_seconds)) * 1000).toLocaleDateString("en-GB", {
      day: "numeric",
      month: "long",
      year: "numeric",
    });
  const canProve =
    !proving && !txBusy && quote !== null && failed.length === 0 && !shortOfCollateral && !shortOfLiquidity && rootActive !== false;

  if (received) {
    return (
      <div className="max-w-3xl mx-auto space-y-6">
        <FunnelSteps current={2} />
        <section className="rounded-xl border border-emerald-500/30 bg-emerald-950/20 p-5 sm:p-8">
          <CheckCircle2 aria-hidden="true" className="h-7 w-7 text-emerald-400" />
          <h1 className="mt-3 text-2xl font-semibold text-zinc-50">
            You received {formatZusd(received.principal)}
          </h1>
          <p className="mt-2 text-sm text-zinc-300">
            The lender saw a valid proof, not your income. Repay by{" "}
            {new Date(Number(received.due) * 1000).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}{" "}
            and your collateral comes back in the same transaction.
          </p>
          <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-3">
            <Link
              href="/portfolio"
              className="rounded-lg bg-violet-600 hover:bg-violet-500 px-5 py-3 text-sm font-medium text-white"
            >
              Next: repay the loan
            </Link>
            <a
              href={`https://stellar.expert/explorer/testnet/tx/${received.txHash}`}
              target="_blank"
              rel="noopener noreferrer"
              className="text-sm text-violet-300 underline underline-offset-4"
            >
              View transaction
            </a>
            <button onClick={() => setReceived(null)} className="text-sm text-zinc-400 hover:text-zinc-200">
              Borrow again
            </button>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <FunnelSteps current={2} />

      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-50">Take a loan</h1>
        <p className="text-sm text-zinc-400 mt-1">
          First your browser proves that you qualify. Then you sign and the money arrives.
        </p>
      </div>

      {blockedBySetup.length > 0 && (
        <section className="rounded-xl border border-amber-500/30 bg-amber-950/20 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <p className="text-sm text-amber-100">
            {missing.includes("wallet") && missing.includes("passport")
              ? "Finish step 1 first: connect a wallet and load a passport."
              : missing.includes("wallet")
                ? "Finish step 1 first: connect a wallet."
                : "Finish step 1 first: load a passport."}
          </p>
          <Link
            href="/passport"
            className="shrink-0 rounded-lg bg-violet-600 hover:bg-violet-500 px-4 py-2.5 text-sm font-medium text-white text-center"
          >
            Go to step 1
          </Link>
        </section>
      )}

      {errMsg && (
        <div role="alert" className="p-3 rounded-lg border border-rose-500/30 bg-rose-950/30 text-sm text-rose-200 break-words">
          {errMsg}
        </div>
      )}

      <section className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-4 sm:p-6 space-y-6">
        <fieldset disabled={proving || txBusy}>
          <legend className="text-sm text-zinc-300">Lender</legend>
          <div className="mt-2 grid gap-3 sm:grid-cols-2">
            {LENDERS.map((l) => {
              const p = policies[l.key];
              return (
                <label
                  key={l.key}
                  className={`block rounded-lg border p-4 cursor-pointer transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-violet-400 ${
                    marketKey === l.key ? "border-violet-500 bg-violet-600/10" : "border-zinc-800 hover:border-zinc-600"
                  }`}
                >
                  <input
                    type="radio"
                    name="lender"
                    value={l.key}
                    checked={marketKey === l.key}
                    onChange={() => setMarketKey(l.key)}
                    className="sr-only"
                  />
                  <span className="block text-sm font-medium text-zinc-100">{l.name}</span>
                  <span className="block text-xs text-zinc-400">{l.about}</span>
                  <span className="mt-2 block text-sm tabular-nums text-zinc-200">
                    {p
                      ? `${formatBps(p.apr_bps)} a year, ${formatDurationDays(p.duration_seconds)}`
                      : "Loading terms..."}
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>

        <div>
          <div className="flex items-baseline justify-between gap-3">
            <label htmlFor="amount" className="text-sm text-zinc-300">
              Amount, ZUSD
            </label>
            {remaining !== null && (
              <span className="text-xs tabular-nums text-zinc-400">
                Your limit allows {formatZusd(remaining, { maxFractionDigits: 0 })} more
              </span>
            )}
          </div>
          <input
            id="amount"
            inputMode="decimal"
            value={amountInput}
            disabled={proving || txBusy}
            onChange={(e) => setAmountInput(e.target.value)}
            className="mt-2 w-full rounded-lg border border-zinc-700 bg-zinc-950 px-4 py-3 text-xl tabular-nums text-zinc-50 focus:outline-none focus:border-violet-500"
            placeholder="3000"
          />
        </div>

        {quote && policy && parsedAmount ? (
          <dl className="space-y-2 text-sm">
            {[
              ["You receive", formatZusd(parsedAmount)],
              [`You lock as collateral (${formatBps(policy.collateral_bps)})`, formatZusd(quote.collateral)],
              ["Interest", formatZusd(quote.interest)],
              [`You repay by ${dueDate}`, formatZusd(parsedAmount + quote.interest)],
            ].map(([k, v], n, all) => (
              <div
                key={k}
                className={`flex justify-between gap-4 ${n === all.length - 1 ? "border-t border-zinc-800 pt-2 text-zinc-50" : "text-zinc-300"}`}
              >
                <dt>{k}</dt>
                <dd className="tabular-nums whitespace-nowrap">{v}</dd>
              </div>
            ))}
          </dl>
        ) : null}

        {failed.length > 0 && (
          <div className="rounded-lg border border-rose-500/30 bg-rose-950/20 p-3 text-sm text-rose-200">
            This lender would refuse: {failed.map((c) => c.label).join("; ")}.
          </div>
        )}
        {shortOfLiquidity && (
          <div className="rounded-lg border border-rose-500/30 bg-rose-950/20 p-3 text-sm text-rose-200">
            This lender has only {formatZusd(availLiquidity, { maxFractionDigits: 0 })} free.
          </div>
        )}
        {shortOfCollateral && quote && zusdBalance !== null && (
          <div className="rounded-lg border border-amber-500/30 bg-amber-950/20 p-3 text-sm text-amber-100">
            You have {formatZusd(zusdBalance)} and need {formatZusd(quote.collateral)} as collateral.{" "}
            <Link href="/passport" className="underline underline-offset-4">
              Get more test ZUSD
            </Link>
          </div>
        )}
        {rootActive === false && (
          <div className="rounded-lg border border-amber-500/30 bg-amber-950/20 p-3 text-sm text-amber-100">
            This passport is not in the registry, so lenders refuse it.{" "}
            <Link href="/passport" className="underline underline-offset-4">
              Use a demo passport
            </Link>
          </div>
        )}
        {nearEpochBoundary && (
          <div className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-950/20 p-3 text-sm text-amber-100">
            <AlertTriangle aria-hidden="true" className="h-4 w-4 mt-0.5 shrink-0 text-amber-400" />
            <span>Proofs are valid for one UTC day and the day ends in less than two minutes. Wait a moment, then prove.</span>
          </div>
        )}
        {proofResult && !validBoundProof && (
          <p className="text-sm text-amber-200">You changed the loan, so the proof no longer fits. Prove again.</p>
        )}

        <div aria-live="polite">
          {validBoundProof ? (
            <div className="space-y-3">
              <p className="flex items-center gap-2 text-sm text-emerald-300">
                <CheckCircle2 aria-hidden="true" className="h-4 w-4" />
                Proof ready. It was made in this browser.
              </p>
              <button
                onClick={handleSubmitBorrow}
                disabled={txBusy}
                className="w-full rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 px-5 py-3.5 text-base font-medium text-white"
              >
                {txBusy ? "Waiting for Testnet..." : `Sign and get ${formatZusd(parsedAmount ?? 0n)}`}
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              <button
                onClick={handleGenerateProof}
                disabled={!canProve || blockedBySetup.length > 0}
                className="w-full rounded-lg bg-violet-600 hover:bg-violet-500 disabled:opacity-40 px-5 py-3.5 text-base font-medium text-white"
              >
                {proving ? "Proving..." : "Prove that I qualify"}
              </button>
              <p className="text-xs text-zinc-400">
                {proveStage ?? "Takes a few seconds. Your income, debt and assets are not sent anywhere."}
              </p>
            </div>
          )}
        </div>
      </section>

      {passport && (
        <Disclosure title="What the proof shows about you" testId="checks">
          <p className="text-xs text-zinc-400">
            Lender {marketKey}, rules version {policy?.version ?? "..."}. These checks run in your browser. The lender
            only learns that all of them pass.
          </p>
          <ul className="mt-3 space-y-2 text-sm">
            {eligibilityChecks.map((c) => (
              <li key={c.label} className="flex justify-between gap-4">
                <span className="text-zinc-300">{c.label}</span>
                <span className={c.ok ? "text-emerald-300" : "text-rose-300"}>{c.ok ? "Pass" : "Fail"}</span>
              </li>
            ))}
          </ul>
        </Disclosure>
      )}

      <Disclosure title="Technical details" testId="technical">
        <dl className="grid gap-3 text-xs sm:grid-cols-2">
          {[
            ["Bound wallet", activeBorrower || "none"],
            ["Market contract", targetMarketId],
            ["Credit ID", creditIdHex ? shortenHash(creditIdHex, 10, 8) : "none"],
            ["Proof day (epoch)", ledgerEpoch.toString()],
            ["Nullifier", validBoundProof ? shortenHash(validBoundProof.sorobanSignalsHex[8], 10, 8) : "no proof yet"],
            ["Proving time", validBoundProof ? `${validBoundProof.provingTimeMs} ms` : "no proof yet"],
          ].map(([k, v]) => (
            <div key={k} className="min-w-0">
              <dt className="text-zinc-500">{k}</dt>
              <dd className="font-mono text-zinc-300 break-all">{v}</dd>
            </div>
          ))}
        </dl>
        <Link href="/proof" className="mt-4 inline-block text-sm text-violet-300 underline underline-offset-4">
          Inspect proofs in the workbench
        </Link>
      </Disclosure>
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
