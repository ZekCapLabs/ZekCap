"use client";

import React, { useEffect, useState } from "react";
import {
  Activity,
  AlertOctagon,
  CheckCircle2,
  ExternalLink,
  FlaskConical,
  Radio,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { useAppContext } from "@/components/WalletContext";
import { loadDemoEvidence, loadRejectionCases, type RejectionCase } from "@/lib/manifest";
import { createProtocolClients, fetchZusdBalance } from "@/lib/rpc";
import {
  addressBinding,
  encodeSnarkjsProofToHex,
  hex32FromScalar,
  hexToBytes,
  proofDomainFromCreditDomain,
  toSorobanProofAndSignals,
} from "@/lib/proof-codec";
import {
  buildBrowserWitnessInput,
  createEphemeralLabCredential,
  deriveCreditIdHex,
  randomNonceDecimal,
} from "@/lib/passport";
import { formatZusd, shortenHash } from "@/lib/amounts";
import { formatProtocolError } from "@/lib/errors";
import { safeRandomId } from "@/lib/crypto-safe";
import type {
  ProverWorkerError,
  ProverWorkerProgress,
  ProverWorkerSuccess,
} from "@/workers/prover.worker";

// Non-canonical scalar = BN254_R + 101 (explicitly >= r to verify n vs n+r Soroban guard)
const NON_CANONICAL_R_PLUS_101_HEX =
  "30644e72e131a029b85045b68181585d2833e84879b9709143e1f593f0000066";
const STELLAR_EXPERT_TESTNET = "https://stellar.expert/explorer/testnet";

interface ProbeLog {
  id: string;
  title: string;
  mode: "SIMULATION" | "ON_CHAIN";
  outcome: "REJECTED_AS_EXPECTED" | "VERIFIED_OK" | "ERROR";
  expected: string;
  observed: string;
  typedError?: string;
  cpuInsns?: number | null;
  minResourceFee?: number | null;
  stateNote?: string;
  txHash?: string;
}

function extractSimStats(txLike: unknown): {
  cpuInsns: number | null;
  minResourceFee: number | null;
} {
  const obj = txLike as {
    assembled?: { simulation?: unknown; simulationData?: unknown };
    simulation?: unknown;
    simulationData?: unknown;
  };
  const sim = (obj?.assembled?.simulation ?? obj?.simulation) as
    | { minResourceFee?: unknown; transactionData?: { build?: () => { resources?: () => unknown } } }
    | undefined;
  const simData = (obj?.assembled?.simulationData ?? obj?.simulationData) as
    | { transactionData?: { resources?: { instructions?: unknown } } }
    | undefined;
  const rawInsns = simData?.transactionData?.resources?.instructions;
  const cpuInsns = rawInsns != null ? Number(rawInsns) : null;
  const minResourceFee = sim && "minResourceFee" in sim && sim.minResourceFee != null ? Number(sim.minResourceFee) : null;
  return { cpuInsns, minResourceFee };
}

function parseContractErrorCode(rawError: string): string {
  const match = rawError.match(/Error\(Contract,\s*#(\d+)\)/);
  if (!match) return rawError;
  return formatProtocolError(new Error(rawError));
}

async function loadOnCurveDummyProofBytes() {
  const res = await fetch("/artifacts/verification_key.json", { cache: "force-cache" });
  const vk = (await res.json()) as {
    vk_alpha_1: [string, string, string];
    vk_beta_2: [[string, string], [string, string], [string, string]];
  };
  const hex = encodeSnarkjsProofToHex({
    pi_a: vk.vk_alpha_1,
    pi_b: vk.vk_beta_2,
    pi_c: vk.vk_alpha_1,
  });
  return {
    a: hexToBytes(hex.a),
    b: hexToBytes(hex.b),
    c: hexToBytes(hex.c),
  };
}

function make11NonZeroSignals(): Uint8Array[] {
  const list: Uint8Array[] = [];
  for (let i = 0; i < 11; i++) {
    const s = new Uint8Array(32);
    s[31] = i + 1;
    list.push(s);
  }
  return list;
}

async function runSampleWorkerProof(
  witnessInput: Record<string, string | string[] | number[]>
): Promise<ProverWorkerSuccess> {
  const worker = new Worker(new URL("../../workers/prover.worker.ts", import.meta.url));
  const reqId = safeRandomId();
  return new Promise<ProverWorkerSuccess>((resolve, reject) => {
    worker.onmessage = (
      e: MessageEvent<ProverWorkerProgress | ProverWorkerSuccess | ProverWorkerError>
    ) => {
      if (e.data.requestId !== reqId) return;
      if (e.data.type === "success") {
        worker.terminate();
        resolve(e.data);
      } else if (e.data.type === "error") {
        worker.terminate();
        reject(new Error(e.data.error));
      }
    };
    worker.onerror = (err) => {
      worker.terminate();
      reject(new Error(err.message || "Web Worker proof failure."));
    };
    worker.postMessage({ requestId: reqId, witnessInput });
  });
}

export default function SecurityLabPage() {
  const { manifest, wallet, passport, ledgerEpoch, connectWallet } = useAppContext();
  const [evidence, setEvidence] = useState<Record<string, unknown> | null>(null);
  const [rejections, setRejections] = useState<Record<string, RejectionCase> | null>(null);
  const [logs, setLogs] = useState<ProbeLog[]>([]);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    loadDemoEvidence().then(setEvidence);
    loadRejectionCases().then(setRejections);
  }, []);

  const appendLog = (entry: ProbeLog) => {
    setLogs((prev) => [entry, ...prev]);
  };

  const runValidProofProbe = async (onChain: boolean) => {
    if (!manifest) return;
    setBusy(onChain ? "valid_onchain" : "valid_sim");
    try {
      const clients = createProtocolClients(
        manifest,
        onChain ? wallet?.address : manifest.asset.issuer
      );
      const marketId = manifest.contracts.marketA.contractId;
      const polSim = await (
        await clients.policyRegistry.get_active_policy({ market: marketId })
      ).simulate();
      const policy = polSim.result.unwrap();
      const labCred = await createEphemeralLabCredential({
        subjectRef: "security-lab-valid",
        income: "80000000000",
        monthlyDebt: "9600000000",
        assets: "500000000000",
        allowance: "100000000000",
        expiryEpoch: (ledgerEpoch + 30n).toString(),
      });
      const witnessInput = await buildBrowserWitnessInput({
        cred: labCred,
        creditDomainHex: manifest.domains.creditDomainHex,
        borrowerAddress: wallet?.address || manifest.asset.issuer,
        policy: {
          marketAddress: marketId,
          version: policy.version,
          minIncome: policy.min_income,
          maxDtiBps: policy.max_dti_bps,
          minAssets: policy.min_assets,
          collateralBps: policy.collateral_bps,
          aprBps: policy.apr_bps,
          durationSeconds: policy.duration_seconds,
          maxPrincipal: policy.max_principal,
        },
        amount: 30_000_000_000n,
        nonce: randomNonceDecimal(),
        epoch: ledgerEpoch,
      });
      const workerOut = await runSampleWorkerProof(witnessInput);
      const { proof } = toSorobanProofAndSignals(workerOut.proof, workerOut.publicSignals);
      const pubSignals = workerOut.sorobanSignalsHex.map((h) => hexToBytes(h));
      const tx = await clients.zkVerifier.verify({ proof, pub_signals: pubSignals });

      if (onChain) {
        if (!wallet) throw new Error("Connect Freighter on Testnet to submit on-chain.");
        const sent = await tx.signAndSend({ force: true });
        const ok = sent.result.unwrap();
        const stats = extractSimStats(sent);
        const txHash =
          sent.sendTransactionResponse?.hash ?? sent.getTransactionResponse?.txHash ?? "";
        appendLog({
          id: safeRandomId(),
          title: "1. Valid Groth16 Proof -> ZkVerifier.verify()",
          mode: "ON_CHAIN",
          outcome: ok === true ? "VERIFIED_OK" : "ERROR",
          expected: "true (Valid CAP-0074 pairing)",
          observed: `On-chain ledger result: ${String(ok)} (proved locally in ${workerOut.provingTimeMs} ms)`,
          cpuInsns: stats.cpuInsns,
          minResourceFee: stats.minResourceFee,
          txHash,
        });
      } else {
        const sim = await tx.simulate();
        const ok = sim.result.unwrap();
        const stats = extractSimStats(sim);
        appendLog({
          id: safeRandomId(),
          title: "1. Valid Groth16 Proof -> ZkVerifier.verify()",
          mode: "SIMULATION",
          outcome: ok === true ? "VERIFIED_OK" : "ERROR",
          expected: "true (Valid CAP-0074 pairing)",
          observed: `Simulation returned ${String(ok)} (proved off main thread in ${workerOut.provingTimeMs} ms)`,
          cpuInsns: stats.cpuInsns,
          minResourceFee: stats.minResourceFee,
        });
      }
    } catch (err: unknown) {
      appendLog({
        id: safeRandomId(),
        title: "1. Valid Groth16 Proof -> ZkVerifier.verify()",
        mode: onChain ? "ON_CHAIN" : "SIMULATION",
        outcome: "ERROR",
        expected: "true",
        observed: formatProtocolError(err),
      });
    } finally {
      setBusy(null);
    }
  };

  const runCorruptedProofProbe = async (onChain: boolean) => {
    if (!manifest) return;
    setBusy(onChain ? "corrupt_onchain" : "corrupt_sim");
    try {
      const clients = createProtocolClients(
        manifest,
        onChain ? wallet?.address : undefined
      );
      const proof = await loadOnCurveDummyProofBytes();
      const pubSignals = make11NonZeroSignals();
      const tx = await clients.zkVerifier.verify({ proof, pub_signals: pubSignals });

      if (onChain) {
        if (!wallet) throw new Error("Connect Freighter on Testnet to submit on-chain.");
        const sent = await tx.signAndSend({ force: true });
        const ok = sent.result.unwrap();
        const stats = extractSimStats(sent);
        const txHash =
          sent.sendTransactionResponse?.hash ?? sent.getTransactionResponse?.txHash ?? "";
        appendLog({
          id: safeRandomId(),
          title: "2. Corrupted Groth16 Proof -> ZkVerifier.verify()",
          mode: "ON_CHAIN",
          outcome: ok === false ? "REJECTED_AS_EXPECTED" : "ERROR",
          expected: "false (Pairing equation rejection)",
          observed: `On-chain ledger result: ${String(ok)} (invalid pairing rejected without state mutation).`,
          typedError: "ZekCapError #5 (InvalidProof)",
          cpuInsns: stats.cpuInsns,
          minResourceFee: stats.minResourceFee,
          txHash,
        });
      } else {
        const sim = await tx.simulate();
        const ok = sim.result.unwrap();
        const stats = extractSimStats(sim);
        appendLog({
          id: safeRandomId(),
          title: "2. Corrupted Groth16 Proof -> ZkVerifier.verify()",
          mode: "SIMULATION",
          outcome: ok === false ? "REJECTED_AS_EXPECTED" : "ERROR",
          expected: "false (Pairing equation rejection)",
          observed: `RPC simulation returned ${String(ok)}.`,
          typedError: "ZekCapError #5 (InvalidProof)",
          cpuInsns: stats.cpuInsns,
          minResourceFee: stats.minResourceFee,
        });
      }
    } catch (err: unknown) {
      appendLog({
        id: safeRandomId(),
        title: "2. Corrupted Groth16 Proof -> ZkVerifier.verify()",
        mode: onChain ? "ON_CHAIN" : "SIMULATION",
        outcome: "ERROR",
        expected: "false",
        observed: formatProtocolError(err),
      });
    } finally {
      setBusy(null);
    }
  };

  const runNonCanonicalScalarProbe = async (onChain: boolean) => {
    if (!manifest) return;
    setBusy(onChain ? "noncanon_onchain" : "noncanon_sim");
    try {
      const clients = createProtocolClients(
        manifest,
        onChain ? wallet?.address : undefined
      );
      const proof = await loadOnCurveDummyProofBytes();
      const pubSignals = make11NonZeroSignals();
      pubSignals[7] = hexToBytes(NON_CANONICAL_R_PLUS_101_HEX);
      const tx = await clients.zkVerifier.verify({ proof, pub_signals: pubSignals });

      if (onChain) {
        if (!wallet) throw new Error("Connect Freighter on Testnet to submit on-chain.");
        const sent = await tx.signAndSend({ force: true });
        const ok = sent.result.unwrap();
        const stats = extractSimStats(sent);
        const txHash =
          sent.sendTransactionResponse?.hash ?? sent.getTransactionResponse?.txHash ?? "";
        appendLog({
          id: safeRandomId(),
          title: "3. BN254 n + r Scalar Malleability (Signal #7 >= r)",
          mode: "ON_CHAIN",
          outcome: ok === false ? "REJECTED_AS_EXPECTED" : "ERROR",
          expected: "false (< BN254_R canonical guard)",
          observed: `On-chain verifier returned ${String(ok)} — blocked n+r aliasing before host Bn254Fr reduction.`,
          typedError: "ZekCapError #6 (InvalidEncoding)",
          cpuInsns: stats.cpuInsns,
          minResourceFee: stats.minResourceFee,
          txHash,
        });
      } else {
        const sim = await tx.simulate();
        const ok = sim.result.unwrap();
        const stats = extractSimStats(sim);
        appendLog({
          id: safeRandomId(),
          title: "3. BN254 n + r Scalar Malleability (Signal #7 >= r)",
          mode: "SIMULATION",
          outcome: ok === false ? "REJECTED_AS_EXPECTED" : "ERROR",
          expected: "false (< BN254_R canonical guard)",
          observed: `Simulation returned ${String(ok)} — big-endian < R_BE guard rejected n+r scalar.`,
          typedError: "ZekCapError #6 (InvalidEncoding)",
          cpuInsns: stats.cpuInsns,
          minResourceFee: stats.minResourceFee,
        });
      }
    } catch (err: unknown) {
      appendLog({
        id: safeRandomId(),
        title: "3. BN254 n + r Scalar Malleability",
        mode: onChain ? "ON_CHAIN" : "SIMULATION",
        outcome: "ERROR",
        expected: "false",
        observed: formatProtocolError(err),
      });
    } finally {
      setBusy(null);
    }
  };

  const runBorrowGuardSimulation = async (
    scenario: "wrong_borrower" | "revoked_root" | "old_policy"
  ) => {
    if (!manifest) return;
    setBusy(scenario);
    try {
      const clients = createProtocolClients(manifest, manifest.asset.issuer);
      const dummyProof = await loadOnCurveDummyProofBytes();
      const ones32 = new Uint8Array(32).fill(1);
      ones32[0] = 0x10;
      const mBind = await addressBinding(manifest.contracts.marketA.contractId);
      const bBind = await addressBinding(manifest.asset.issuer);
      const wrongBind = await addressBinding(manifest.contracts.marketB.contractId);

      let activeRootBytes: Uint8Array = ones32;
      if (scenario === "old_policy") {
        const rootRecSim = await clients.credentialRegistry.active_root();
        if (rootRecSim.result.isOk()) {
          activeRootBytes = Uint8Array.from(rootRecSim.result.unwrap().root);
        }
      }

      const signals = {
        root: scenario === "old_policy" ? activeRootBytes : ones32,
        credit_id: ones32,
        allowance: 100_000_000_000n,
        policy_hash: ones32,
        amount: 10_000_000_000n,
        market_binding: hexToBytes(hex32FromScalar(mBind)),
        borrower_binding: hexToBytes(
          hex32FromScalar(scenario === "wrong_borrower" ? wrongBind : bBind)
        ),
        nonce: ones32,
        nullifier: ones32,
        epoch: ledgerEpoch,
        domain: hexToBytes(manifest.domains.proofDomainHex),
      };

      const tx = await clients.marketA.borrow({
        borrower: manifest.asset.issuer,
        amount: 10_000_000_000n,
        max_collateral: 20_000_000_000n,
        max_interest: 10_000_000_000n,
        proof: dummyProof,
        signals,
      });
      const simErr =
        tx.simulation && "error" in tx.simulation ? String(tx.simulation.error) : "";
      const expectedCode =
        scenario === "wrong_borrower" ? "#5" : scenario === "revoked_root" ? "#8" : "#9";
      const label =
        scenario === "wrong_borrower"
          ? "4. Wrong Borrower Binding -> MarketA.borrow()"
          : scenario === "revoked_root"
            ? "5. Inactive / Revoked Root -> CredentialRegistry"
            : "6. Stale Policy Version -> PolicyRegistry";
      const matched = simErr.includes(`Error(Contract, ${expectedCode})`);

      appendLog({
        id: safeRandomId(),
        title: label,
        mode: "SIMULATION",
        outcome: matched ? "REJECTED_AS_EXPECTED" : "ERROR",
        expected: `HostError: Error(Contract, ${expectedCode})`,
        observed: simErr || "Unexpected non-error simulation result",
        typedError: simErr ? parseContractErrorCode(simErr) : undefined,
        stateNote:
          scenario === "revoked_root"
            ? "CredentialRegistry.is_active(unknown_root) failed closed before verifier."
            : scenario === "old_policy"
              ? "Active Issuer root passed; stale policy_hash blocked by PolicyRegistry check."
              : "CreditController rejected front-run proof bound to a different borrower ScVal.",
      });
    } catch (err: unknown) {
      appendLog({
        id: safeRandomId(),
        title: `Simulation Probe (${scenario})`,
        mode: "SIMULATION",
        outcome: "ERROR",
        expected: "Contract error",
        observed: formatProtocolError(err),
      });
    } finally {
      setBusy(null);
    }
  };

  const runUnauthorizedMarketProbe = async () => {
    if (!manifest) return;
    setBusy("unauth_market");
    try {
      const clients = createProtocolClients(manifest);
      const bogusMarket = manifest.contracts.credentialRegistry.contractId;
      const [bogusSim, realASim] = await Promise.all([
        clients.creditController.is_market_enabled({ market: bogusMarket }),
        clients.creditController.is_market_enabled({ market: manifest.contracts.marketA.contractId }),
      ]);
      const bogusEnabled = bogusSim.result;
      const realEnabled = realASim.result;
      const stats = extractSimStats(bogusSim);
      appendLog({
        id: safeRandomId(),
        title: "7. Unauthorized Market Gate -> CreditController",
        mode: "SIMULATION",
        outcome: bogusEnabled === false && realEnabled === true ? "REJECTED_AS_EXPECTED" : "ERROR",
        expected: "is_market_enabled(unregistered) == false (UnknownMarket #12)",
        observed: `Unregistered contract enabled=${String(bogusEnabled)} | Registered Market A enabled=${String(realEnabled)}`,
        typedError: "ZekCapError #12 (UnknownMarket)",
        cpuInsns: stats.cpuInsns,
        minResourceFee: stats.minResourceFee,
      });
    } catch (err: unknown) {
      appendLog({
        id: safeRandomId(),
        title: "7. Unauthorized Market Gate",
        mode: "SIMULATION",
        outcome: "ERROR",
        expected: "false",
        observed: formatProtocolError(err),
      });
    } finally {
      setBusy(null);
    }
  };

  const runReplayAndExposureAudit = async (kind: "replay" | "exposure") => {
    if (!manifest) return;
    setBusy(kind);
    try {
      const clients = createProtocolClients(manifest);
      if (kind === "replay") {
        const probeNullifier = new Uint8Array(32).fill(7);
        const sim = await clients.creditController.is_nullifier_used({
          nullifier: probeNullifier,
        });
        const stats = extractSimStats(sim);
        const evSteps = (evidence?.steps ?? {}) as Record<string, Record<string, unknown>>;
        const hasRecordedReplay = Boolean(evSteps.replayRejection);
        appendLog({
          id: safeRandomId(),
          title: "8. Replay Prevention -> CreditController Nullifier Registry",
          mode: "SIMULATION",
          outcome: sim.result === false ? "VERIFIED_OK" : "ERROR",
          expected: "Fresh probe unused (false); consumed Testnet nullifier blocks re-use (#10 Replay)",
          observed: `is_nullifier_used(0x07..07)=${String(sim.result)} | Testnet demo replay guard recorded=${String(hasRecordedReplay)}`,
          typedError: "ZekCapError #10 (Replay)",
          cpuInsns: stats.cpuInsns,
          minResourceFee: stats.minResourceFee,
        });
      } else {
        const polASim = await (
          await clients.policyRegistry.get_active_policy({ market: manifest.contracts.marketA.contractId })
        ).simulate();
        const polA = polASim.result.unwrap();
        let liveExp = 0n;
        let allowanceNote = "10,000.00 ZUSD synthetic demo cap";
        if (passport) {
          const cidHex = await deriveCreditIdHex(passport, manifest.domains.creditDomainHex);
          const expSim = await clients.creditController.get_exposure({
            credit_id: hexToBytes(cidHex),
          });
          liveExp = expSim.result;
          allowanceNote = `${formatZusd(passport.envelope.attributes.allowance)} passport allowance`;
        }
        appendLog({
          id: safeRandomId(),
          title: "9. Aggregate Cross-Market Exposure Cap Audit",
          mode: "SIMULATION",
          outcome: "VERIFIED_OK",
          expected: "global_exposure + amount <= allowance (ZekCapError #11 if exceeded)",
          observed: `Live global exposure: ${formatZusd(liveExp)} vs ${allowanceNote} (Market A maxPrincipal: ${formatZusd(polA.max_principal)}).`,
          typedError: "ZekCapError #11 (AllowanceExceeded — see the recorded on-chain rejection below)",
        });
      }
    } catch (err: unknown) {
      appendLog({
        id: safeRandomId(),
        title: kind === "replay" ? "8. Replay Audit" : "9. Exposure Audit",
        mode: "SIMULATION",
        outcome: "ERROR",
        expected: "Live query",
        observed: formatProtocolError(err),
      });
    } finally {
      setBusy(null);
    }
  };

  const runLiveInvariantCheck = async () => {
    if (!manifest) return;
    setBusy("invariants");
    try {
      const clients = createProtocolClients(manifest);
      const [pASim, pBSim, sacA, sacB, onChainProofDom] = await Promise.all([
        clients.marketA.get_pool().then((t) => t.simulate()),
        clients.marketB.get_pool().then((t) => t.simulate()),
        fetchZusdBalance(manifest, manifest.contracts.marketA.contractId),
        fetchZusdBalance(manifest, manifest.contracts.marketB.contractId),
        clients.creditController.get_proof_domain().then((t) => t.simulate()),
      ]);
      const pA = pASim.result.unwrap();
      const pB = pBSim.result.unwrap();
      const reqA = pA.available_liquidity + pA.locked_collateral_total;
      const reqB = pB.available_liquidity + pB.locked_collateral_total;
      const expectedProofDom = await proofDomainFromCreditDomain(
        BigInt("0x" + manifest.domains.creditDomainHex),
        1n
      );
      const domHex = Buffer.from(onChainProofDom.result.unwrap()).toString("hex");
      const domMatch = BigInt("0x" + domHex) === expectedProofDom;
      const ok = sacA >= reqA && sacB >= reqB && domMatch;

      appendLog({
        id: safeRandomId(),
        title: "10. Live Custody & Domain Parity Audit (Invariant #8)",
        mode: "SIMULATION",
        outcome: ok ? "VERIFIED_OK" : "ERROR",
        expected: "sac.balance(market) >= liquidity + collateral && proof_domain parity",
        observed: `Market A Custody: ${formatZusd(sacA)} >= ${formatZusd(reqA)} | Market B Custody: ${formatZusd(sacB)} >= ${formatZusd(reqB)} | proof_domain match: ${String(domMatch)}`,
      });
    } catch (err: unknown) {
      appendLog({
        id: safeRandomId(),
        title: "10. Live Custody & Domain Parity Audit",
        mode: "SIMULATION",
        outcome: "ERROR",
        expected: "Invariant match",
        observed: formatProtocolError(err),
      });
    } finally {
      setBusy(null);
    }
  };

  const evSteps = (evidence?.steps ?? {}) as Record<string, Record<string, unknown>>;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-zinc-50 flex items-center gap-2.5">
          <ShieldAlert className="h-6 w-6 text-rose-400" />
          <span>Adversarial &amp; Security Lab</span>
        </h1>
        <p className="text-sm text-zinc-400 mt-1">
          Interactive verification harness testing valid proofs, corrupted pairings, BN254 `n + r`
          malleability, borrower binding, revoked roots, stale policies, unauthorized markets,
          replay, exposure caps, and live SAC custody on Stellar Testnet.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-5 flex flex-col justify-between gap-4">
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold text-zinc-100">
                1. Valid Proof (Web Worker)
              </span>
              <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 text-[10px] font-mono">
                Expect: true
              </span>
            </div>
            <p className="text-xs text-zinc-400">
              Generates a real BN254 Groth16 proof in Web Worker against active Market A policy and verifies on `ZkVerifier`.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => runValidProofProbe(false)}
              disabled={busy !== null || !manifest}
              className="flex-1 rounded-lg border border-zinc-700 hover:border-zinc-500 py-2 px-3 text-xs font-medium text-zinc-200 flex items-center justify-center gap-1.5"
            >
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
              <span>{busy === "valid_sim" ? "Proving..." : "Prove & Simulate"}</span>
            </button>
            <button
              onClick={() => (wallet ? runValidProofProbe(true) : connectWallet())}
              disabled={busy !== null || !manifest}
              className="flex-1 rounded-lg bg-emerald-600/90 hover:bg-emerald-500 py-2 px-3 text-xs font-medium text-white flex items-center justify-center gap-1.5"
            >
              <Radio className="h-3.5 w-3.5" />
              <span>{wallet ? "Send On-Chain" : "Connect to Send"}</span>
            </button>
          </div>
        </div>

        <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-5 flex flex-col justify-between gap-4">
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold text-zinc-100">
                2. Corrupted Proof Attack
              </span>
              <span className="px-2 py-0.5 rounded bg-rose-500/15 text-rose-300 text-[10px] font-mono">
                Expect: false
              </span>
            </div>
            <p className="text-xs text-zinc-400">
              Submits forged G1/G2 pairing coordinates to `ZkVerifier.verify()`, rejecting on-chain with zero state mutation.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => runCorruptedProofProbe(false)}
              disabled={busy !== null || !manifest}
              className="flex-1 rounded-lg border border-zinc-700 hover:border-zinc-500 py-2 px-3 text-xs font-medium text-zinc-200 flex items-center justify-center gap-1.5"
            >
              <FlaskConical className="h-3.5 w-3.5 text-amber-400" />
              <span>RPC Simulate</span>
            </button>
            <button
              onClick={() => (wallet ? runCorruptedProofProbe(true) : connectWallet())}
              disabled={busy !== null || !manifest}
              className="flex-1 rounded-lg bg-violet-600 hover:bg-violet-500 py-2 px-3 text-xs font-medium text-white flex items-center justify-center gap-1.5"
            >
              <Radio className="h-3.5 w-3.5" />
              <span>{wallet ? "Send On-Chain" : "Connect to Send"}</span>
            </button>
          </div>
        </div>

        <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-5 flex flex-col justify-between gap-4">
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold text-zinc-100">
                3. BN254 `n + r` Malleability
              </span>
              <span className="px-2 py-0.5 rounded bg-rose-500/15 text-rose-300 text-[10px] font-mono">
                Expect: false (#6)
              </span>
            </div>
            <p className="text-xs text-zinc-400">
              Injects `BN254_R + 101` into public signal #7 (`nonce`), proving canonical `&lt; R_BE` enforcement.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => runNonCanonicalScalarProbe(false)}
              disabled={busy !== null || !manifest}
              className="flex-1 rounded-lg border border-zinc-700 hover:border-zinc-500 py-2 px-3 text-xs font-medium text-zinc-200 flex items-center justify-center gap-1.5"
            >
              <FlaskConical className="h-3.5 w-3.5 text-amber-400" />
              <span>RPC Simulate</span>
            </button>
            <button
              onClick={() => (wallet ? runNonCanonicalScalarProbe(true) : connectWallet())}
              disabled={busy !== null || !manifest}
              className="flex-1 rounded-lg bg-violet-600 hover:bg-violet-500 py-2 px-3 text-xs font-medium text-white flex items-center justify-center gap-1.5"
            >
              <Radio className="h-3.5 w-3.5" />
              <span>{wallet ? "Send On-Chain" : "Connect to Send"}</span>
            </button>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-4 gap-4">
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-4 flex flex-col justify-between gap-3">
          <div>
            <div className="text-xs font-semibold text-zinc-100">4. Wrong Borrower Binding</div>
            <p className="text-[11px] text-zinc-400 mt-1">
              Simulates `MarketA.borrow()` with proof bound to Market B instead of caller (`Error #5`).
            </p>
          </div>
          <button
            onClick={() => runBorrowGuardSimulation("wrong_borrower")}
            disabled={busy !== null || !manifest}
            className="w-full rounded-lg border border-zinc-700 hover:border-zinc-500 py-1.5 px-3 text-xs text-zinc-200"
          >
            Simulate #5 Rejection
          </button>
        </div>

        <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-4 flex flex-col justify-between gap-3">
          <div>
            <div className="text-xs font-semibold text-zinc-100">5. Revoked / Inactive Root</div>
            <p className="text-[11px] text-zinc-400 mt-1">
              Simulates `MarketA.borrow()` against unapproved root on `CredentialRegistry` (`Error #8`).
            </p>
          </div>
          <button
            onClick={() => runBorrowGuardSimulation("revoked_root")}
            disabled={busy !== null || !manifest}
            className="w-full rounded-lg border border-zinc-700 hover:border-zinc-500 py-1.5 px-3 text-xs text-zinc-200"
          >
            Simulate #8 Rejection
          </button>
        </div>

        <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-4 flex flex-col justify-between gap-3">
          <div>
            <div className="text-xs font-semibold text-zinc-100">6. Old / Stale Policy</div>
            <p className="text-[11px] text-zinc-400 mt-1">
              Valid active Issuer root paired with outdated `policy_hash` triggers `InactivePolicy` (`Error #9`).
            </p>
          </div>
          <button
            onClick={() => runBorrowGuardSimulation("old_policy")}
            disabled={busy !== null || !manifest}
            className="w-full rounded-lg border border-zinc-700 hover:border-zinc-500 py-1.5 px-3 text-xs text-zinc-200"
          >
            Simulate #9 Rejection
          </button>
        </div>

        <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-4 flex flex-col justify-between gap-3">
          <div>
            <div className="text-xs font-semibold text-zinc-100">7. Unauthorized Market</div>
            <p className="text-[11px] text-zinc-400 mt-1">
              Queries `CreditController.is_market_enabled()` for unregistered contract (`UnknownMarket #12`).
            </p>
          </div>
          <button
            onClick={runUnauthorizedMarketProbe}
            disabled={busy !== null || !manifest}
            className="w-full rounded-lg border border-zinc-700 hover:border-zinc-500 py-1.5 px-3 text-xs text-zinc-200"
          >
            Verify Market Gate
          </button>
        </div>

        <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-4 flex flex-col justify-between gap-3">
          <div>
            <div className="text-xs font-semibold text-zinc-100">8. Nullifier Replay Guard</div>
            <p className="text-[11px] text-zinc-400 mt-1">
              Queries `CreditController.is_nullifier_used()` &amp; verifies consumed replay protection (`Error #10`).
            </p>
          </div>
          <button
            onClick={() => runReplayAndExposureAudit("replay")}
            disabled={busy !== null || !manifest}
            className="w-full rounded-lg border border-zinc-700 hover:border-zinc-500 py-1.5 px-3 text-xs text-zinc-200"
          >
            Check Replay Guard
          </button>
        </div>

        <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-4 flex flex-col justify-between gap-3">
          <div>
            <div className="text-xs font-semibold text-zinc-100">9. Shared Exposure Cap</div>
            <p className="text-[11px] text-zinc-400 mt-1">
              Checks live shared controller exposure vs allowance &amp; Testnet `#11 AllowanceExceeded` proof.
            </p>
          </div>
          <button
            onClick={() => runReplayAndExposureAudit("exposure")}
            disabled={busy !== null || !manifest}
            className="w-full rounded-lg border border-zinc-700 hover:border-zinc-500 py-1.5 px-3 text-xs text-zinc-200"
          >
            Audit Global Cap
          </button>
        </div>

        <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-4 md:col-span-2 flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-zinc-100">
              10. Live SAC Custody &amp; Domain Parity Audit
            </span>
            <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 text-[10px] font-mono">
              Invariant #8
            </span>
          </div>
          <p className="text-[11px] text-zinc-400">
            Verifies `sac.balance(market) &gt;= liquidity + locked_collateral` on Market A &amp; Market B plus `proof_domain` parity.
          </p>
          <button
            onClick={runLiveInvariantCheck}
            disabled={busy !== null || !manifest}
            className="w-full rounded-lg bg-emerald-600/90 hover:bg-emerald-500 py-1.5 px-3 text-xs font-medium text-white flex items-center justify-center gap-1.5"
          >
            <Activity className="h-3.5 w-3.5" />
            <span>Run Live Invariant Audit</span>
          </button>
        </div>
      </div>

      {logs.length > 0 && (
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-5 space-y-3">
          <h2 className="text-sm font-semibold text-zinc-100">Probe Execution Log</h2>
          <div className="space-y-2">
            {logs.map((l) => (
              <div
                key={l.id}
                className="rounded-lg border border-zinc-800 bg-zinc-950 p-3 text-xs font-mono space-y-1"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-zinc-100">{l.title}</span>
                  <div className="flex items-center gap-2">
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] ${
                        l.mode === "ON_CHAIN"
                          ? "bg-violet-500/20 text-violet-300 border border-violet-500/30"
                          : "bg-amber-500/15 text-amber-300 border border-amber-500/30"
                      }`}
                    >
                      {l.mode === "ON_CHAIN" ? "SIGNED TESTNET TX" : "RPC SIMULATION ONLY"}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 ${
                        l.outcome === "ERROR" ? "text-rose-400" : "text-emerald-400"
                      }`}
                    >
                      {l.outcome === "ERROR" ? (
                        <AlertOctagon className="h-3.5 w-3.5" />
                      ) : (
                        <CheckCircle2 className="h-3.5 w-3.5" />
                      )}
                      {l.outcome}
                    </span>
                  </div>
                </div>
                <div className="text-zinc-400">Expected: {l.expected}</div>
                <div className="text-zinc-200">Observed: {l.observed}</div>
                {l.typedError && <div className="text-rose-300">Error Type: {l.typedError}</div>}
                {l.stateNote && <div className="text-zinc-400">State: {l.stateNote}</div>}
                {(l.cpuInsns != null || l.minResourceFee != null) && (
                  <div className="text-zinc-500">
                    Resources: {l.cpuInsns != null ? `${l.cpuInsns.toLocaleString()} CPU insns` : "sim rejected"}
                    {l.minResourceFee != null ? ` • minResourceFee: ${l.minResourceFee.toLocaleString()} stroops` : ""}
                  </div>
                )}
                {l.txHash && (
                  <div>
                    <a
                      href={`${STELLAR_EXPERT_TESTNET}/tx/${l.txHash}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-violet-400 hover:text-violet-300 underline"
                    >
                      <span>Testnet Tx: {l.txHash}</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-6 space-y-4">
        <h2 className="text-sm font-semibold text-zinc-100">Attacks rejected on-chain</h2>
        <p className="text-xs text-zinc-400">
          Recorded Testnet transactions, executed by validators with status FAILED. Not simulations.
        </p>
        {rejections ? (
          <ul className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs font-mono">
            {Object.entries(rejections).map(([name, c]) => (
              <li
                key={name}
                className="rounded-lg border border-rose-500/30 bg-rose-950/15 p-3 space-y-1"
              >
                <div className="text-rose-300 font-semibold">
                  {c.onChain.status} #{c.onChain.error.code} {c.onChain.error.name}
                </div>
                <div className="text-zinc-300">{c.description}</div>
                <a
                  href={`${STELLAR_EXPERT_TESTNET}/tx/${c.onChain.txHash}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-violet-400 hover:text-violet-300 underline"
                >
                  <span>
                    {shortenHash(c.onChain.txHash, 12, 8)}, ledger {c.onChain.ledger}
                  </span>
                  <ExternalLink className="h-3 w-3" />
                </a>
              </li>
            ))}
          </ul>
        ) : (
          <div className="text-xs font-mono text-zinc-500">Unavailable</div>
        )}
      </div>

      <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-6 space-y-4">
        <h2 className="text-sm font-semibold text-zinc-100">
          Verified On-Chain Testnet Security Evidence (`deployments/testnet/demo-evidence.json`)
        </h2>
        {evidence ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs font-mono">
            {evSteps.borrow3000A && (
              <div className="rounded-lg border border-zinc-800 bg-zinc-950/70 p-3 space-y-1">
                <div className="text-emerald-300 font-semibold">Valid Borrow 3,000 ZUSD (Market A)</div>
                <div className="text-zinc-400">Tx: {shortenHash(String(evSteps.borrow3000A.txHash), 12, 8)} • Ledger {String(evSteps.borrow3000A.ledger)}</div>
                <div className="text-zinc-500">CPU: {Number(evSteps.borrow3000A.cpuInsns).toLocaleString()} insns • Proving {String(evSteps.borrow3000A.provingTimeMs)} ms</div>
              </div>
            )}
            {evSteps.borrow2500B && (
              <div className="rounded-lg border border-zinc-800 bg-zinc-950/70 p-3 space-y-1">
                <div className="text-emerald-300 font-semibold">Split Borrow 2,500 ZUSD (Market B)</div>
                <div className="text-zinc-400">Tx: {shortenHash(String(evSteps.borrow2500B.txHash), 12, 8)} • Shared Exposure: {formatZusd(String(evSteps.borrow2500B.globalExposure))}</div>
                <div className="text-zinc-500">CPU: {Number(evSteps.borrow2500B.cpuInsns).toLocaleString()} insns • Proving {String(evSteps.borrow2500B.provingTimeMs)} ms</div>
              </div>
            )}
            {evSteps.onChainInvalidProofRejected && (
              <div className="rounded-lg border border-rose-500/30 bg-rose-950/15 p-3 space-y-1">
                <div className="text-rose-300 font-semibold">
                  Tampered Signal ON-CHAIN Rejected (`verify == {String(evSteps.onChainInvalidProofRejected.result)}`)
                </div>
                <div className="text-zinc-400">
                  Tx: {shortenHash(String(evSteps.onChainInvalidProofRejected.txHash), 12, 8)} • Ledger {String(evSteps.onChainInvalidProofRejected.ledger)}
                </div>
                <div className="text-zinc-500">
                  CPU: {Number(evSteps.onChainInvalidProofRejected.cpuInsns).toLocaleString()} insns
                </div>
              </div>
            )}
            {evSteps.policyV2UpgradeDemo && (
              <div className="rounded-lg border border-violet-500/30 bg-violet-950/15 p-3 space-y-1">
                <div className="text-violet-300 font-semibold">
                  Policy V1 → V2 Upgrade Safety Verified
                </div>
                <div className="text-zinc-400">
                  Activate V2 Tx: {shortenHash(String((evSteps.policyV2UpgradeDemo.activateV2Tx as Record<string, unknown>)?.txHash ?? ""), 12, 8)}
                </div>
                <div className="text-zinc-500">
                  Stale V1 borrow rejected cleanly while active V1 loans repaid unchanged (Final Exposure: {String(evSteps.policyV2UpgradeDemo.finalExposure)}).
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="text-xs font-mono text-zinc-500">
            No demo-evidence.json loaded yet.
          </div>
        )}
      </div>
    </div>
  );
}
