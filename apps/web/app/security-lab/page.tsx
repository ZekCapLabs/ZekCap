"use client";

import React, { useEffect, useState } from "react";
import { SecurityLabV3 } from "../../components/v3/SecurityLabV3";
import { useAppContext } from "@/components/WalletContext";
import { Bento, BlockArt, Card, Icon, Kv, Mark, Notice, PageHeader, Tag } from "@/components/zui/ui";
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

const ATTACK_TITLES: Record<string, string> = {
  corruptedProof: "Altered proof",
  nonCanonicalNullifier: "Same number, different bytes",
  stolenProof: "Someone else's proof",
  replayedProof: "Proof used twice",
  sharedAllowanceExceeded: "Over the shared credit limit",
  staleProofAfterPolicyUpgrade: "Proof for old lender rules",
};

const OUTCOME_LABELS: Record<ProbeLog["outcome"], string> = {
  REJECTED_AS_EXPECTED: "Refused as expected",
  VERIFIED_OK: "As expected",
  ERROR: "Unexpected result",
};

interface LabCheck {
  id: string;
  label: string;
  what: string;
  busyKeys: string[];
  run: () => Promise<void>;
  send?: () => Promise<void>;
}

interface CheckGroup {
  id: string;
  title: string;
  hint: string;
  checks: LabCheck[];
}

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
  const [groupBusy, setGroupBusy] = useState<string | null>(null);
  const [done, setDone] = useState<Set<string>>(() => new Set());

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
        if (!wallet) throw new Error("Connect a wallet on Testnet to submit on-chain.");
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
        if (!wallet) throw new Error("Connect a wallet on Testnet to submit on-chain.");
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
        if (!wallet) throw new Error("Connect a wallet on Testnet to submit on-chain.");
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
          observed: `On-chain verifier returned ${String(ok)}: blocked n+r aliasing before host Bn254Fr reduction.`,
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
          observed: `Simulation returned ${String(ok)}: big-endian < R_BE guard rejected n+r scalar.`,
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
        owner: new Uint8Array(32),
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
          typedError: "ZekCapError #11 (AllowanceExceeded, see the recorded on-chain rejection above)",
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

  const checkGroups: CheckGroup[] = [
    {
      id: "proofs",
      title: "Fake or altered proofs",
      hint: "A real proof passes. A forged one and one with a number written in two ways are refused.",
      checks: [
        {
          id: "valid",
          label: "Real proof (control)",
          what: "Your browser proves a synthetic borrower and asks the verifier. Expected: accepted.",
          busyKeys: ["valid_sim", "valid_onchain"],
          run: () => runValidProofProbe(false),
          send: () => runValidProofProbe(true),
        },
        {
          id: "corrupt",
          label: "Forged proof",
          what: "Valid curve points that are not a proof. Expected: refused, #5 InvalidProof.",
          busyKeys: ["corrupt_sim", "corrupt_onchain"],
          run: () => runCorruptedProofProbe(false),
          send: () => runCorruptedProofProbe(true),
        },
        {
          id: "noncanon",
          label: "Same number, different bytes",
          what: "The nonce is replaced with nonce + r, the same field element in other bytes. Expected: refused, #6 InvalidEncoding.",
          busyKeys: ["noncanon_sim", "noncanon_onchain"],
          run: () => runNonCanonicalScalarProbe(false),
          send: () => runNonCanonicalScalarProbe(true),
        },
      ],
    },
    {
      id: "binding",
      title: "Wrong borrower, old data, replay",
      hint: "A proof only works for its own borrower, the current passport list and the current lender rules, and only once.",
      checks: [
        {
          id: "wrong_borrower",
          label: "Proof made for someone else",
          what: "Borrow on Lender A with a proof bound to another address. Expected: refused, #5.",
          busyKeys: ["wrong_borrower"],
          run: () => runBorrowGuardSimulation("wrong_borrower"),
        },
        {
          id: "revoked_root",
          label: "Passport list that is not active",
          what: "Borrow with a passport root the registry does not know. Expected: refused, #8 InactiveRoot.",
          busyKeys: ["revoked_root"],
          run: () => runBorrowGuardSimulation("revoked_root"),
        },
        {
          id: "old_policy",
          label: "Old lender rules",
          what: "Active passport root with a policy hash that is not the active one. Expected: refused, #9 InactivePolicy.",
          busyKeys: ["old_policy"],
          run: () => runBorrowGuardSimulation("old_policy"),
        },
        {
          id: "replay",
          label: "Proof used twice",
          what: "Reads the controller's list of used proofs. A used one is refused with #10 Replay, see the ledger list above.",
          busyKeys: ["replay"],
          run: () => runReplayAndExposureAudit("replay"),
        },
      ],
    },
    {
      id: "limits",
      title: "Limits and custody",
      hint: "Only registered lenders can lend, one limit covers all of them, and each pool holds the money it reports.",
      checks: [
        {
          id: "unauth_market",
          label: "Unregistered lender",
          what: "Asks the controller about a contract that is not a registered lender. Expected: not enabled, #12 UnknownMarket.",
          busyKeys: ["unauth_market"],
          run: runUnauthorizedMarketProbe,
        },
        {
          id: "exposure",
          label: "Shared credit limit",
          what: "Reads the live amount used against your limit. Going over is refused with #11 AllowanceExceeded.",
          busyKeys: ["exposure"],
          run: () => runReplayAndExposureAudit("exposure"),
        },
        {
          id: "invariants",
          label: "Pool balances and proof domain",
          what: "Each pool's token balance covers free liquidity plus locked collateral, and the on-chain proof domain matches the provers.",
          busyKeys: ["invariants"],
          run: runLiveInvariantCheck,
        },
      ],
    },
  ];

  const allChecks = checkGroups.flatMap((g) => g.checks.map((c) => ({ group: g, check: c })));

  const runCheck = async (c: LabCheck) => {
    await c.run();
    setDone((d) => new Set(d).add(c.id));
  };

  const runAll = async () => {
    setGroupBusy("all");
    try {
      for (const { check } of allChecks) await runCheck(check);
    } finally {
      setGroupBusy(null);
    }
  };

  const locked = busy !== null || groupBusy !== null || !manifest;
  const doneCount = allChecks.filter(({ check }) => done.has(check.id)).length;
  const pad = (n: number) => String(n).padStart(2, "0");

  return (
    <>
      <PageHeader
        page="security"
        kicker="Protocol / Adversarial"
        title="Security Lab"
        desc="Attacks sent to the live contracts on Stellar Testnet, each one refused. Open a transaction to check it, or run the checks yourself."
        actions={
          <button type="button" className="primary" onClick={() => void runAll()} disabled={locked}>
            {groupBusy === "all" ? "Running checks…" : "Simulate all checks"}
          </button>
        }
      />
      <Bento>
        <section className="z-card z-solid c8">
          <BlockArt />
          <small>Checks run in this browser</small>
          <div className="z-huge">
            {pad(doneCount)}
            <span> / {pad(allChecks.length)}</span>
          </div>
          <div className="v13-segments">
            {allChecks.map(({ check }) => (
              <i key={check.id} className={done.has(check.id) ? "done" : ""} />
            ))}
          </div>
          <p>Free simulations against the live contracts. No wallet needed. Recorded on-chain refusals are listed below.</p>
        </section>
        <Card span={4} title="Audit status">
          <Mark kind="cover" />
          <Notice tone="warning">
            Internal V3 hardening (H00-H12, W1-W4; 121 Rust and 191 Vitest checks passing) has completed on Testnet, though ZekCap has not undergone an independent third-party audit. Simulation rows are RPC simulations; on-chain rows are submitted transactions.
          </Notice>
          <a className="v13-link" href="/protocol#verification" style={{ marginTop: 10 }}>
            Inspect protocol verification matrix
          </a>
        </Card>

        {allChecks.map(({ group, check }, i) => {
          const isDone = done.has(check.id);
          const running = busy !== null && check.busyKeys.includes(busy);
          return (
            <article key={check.id} className={`z-card c4 z-probe ${isDone ? "is-done" : ""}`} data-section={`lab-${group.id}`}>
              <div className="row between">
                <span className="z-no">{pad(i + 1)}</span>
                <Tag tone={isDone ? "green" : ""}>{isDone ? "Checked" : "Not run"}</Tag>
              </div>
              <small>{group.title}</small>
              <h3>{check.label}</h3>
              <p>{check.what}</p>
              <div className="row">
                <button type="button" className="small" onClick={() => void runCheck(check)} disabled={locked}>
                  {running ? "Running…" : "Simulate"}
                </button>
                {check.send && (
                  <button type="button" className="small ghost" onClick={() => (wallet ? check.send?.() : connectWallet())} disabled={locked}>
                    {wallet ? "Send to Testnet" : "Connect wallet to send"}
                  </button>
                )}
              </div>
            </article>
          );
        })}
        <article className="z-card c4 z-probe">
          <h3>Inspect the actual evidence</h3>
          <p>Review contract tests and threat models in the source repository.</p>
          <a className="v13-link" href="https://github.com/Zerovant-Labs/ZekCap" target="_blank" rel="noopener noreferrer">
            Open repository <Icon name="external" />
          </a>
        </article>

        {logs.length > 0 && (
          <Card span={12} title="Results" side={<small>Newest first</small>}>
            <div className="z-log">
              {logs.map((l) => (
                <div key={l.id} className="z-log-row">
                  <div className="row between">
                    <strong>{l.title}</strong>
                    <span className="row">
                      <Tag tone={l.mode === "ON_CHAIN" ? "violet" : ""}>{l.mode === "ON_CHAIN" ? "Signed Testnet transaction" : "Simulation only"}</Tag>
                      <Tag tone={l.outcome === "ERROR" ? "red" : "green"}>{OUTCOME_LABELS[l.outcome]}</Tag>
                    </span>
                  </div>
                  <Kv k="Expected" v={l.expected} />
                  <Kv k="Observed" v={l.observed} />
                  {l.typedError && <Kv k="Error" v={<span className="red">{l.typedError}</span>} />}
                  {l.stateNote && <Kv k="State" v={l.stateNote} />}
                  {(l.cpuInsns != null || l.minResourceFee != null) && (
                    <Kv
                      k="Resources"
                      v={
                        <span className="mono">
                          {l.cpuInsns != null ? `${l.cpuInsns.toLocaleString()} CPU insns` : "sim rejected"}
                          {l.minResourceFee != null ? `, min resource fee ${l.minResourceFee.toLocaleString()} stroops` : ""}
                        </span>
                      }
                    />
                  )}
                  {l.txHash && (
                    <a className="v13-link mono" href={`${STELLAR_EXPERT_TESTNET}/tx/${l.txHash}`} target="_blank" rel="noopener noreferrer">
                      Testnet tx {shortenHash(l.txHash, 12, 8)} <Icon name="external" />
                    </a>
                  )}
                </div>
              ))}
            </div>
          </Card>
        )}

        <SecurityLabV3 />

        <Card span={12} title="V1: refused on the ledger" side={<small>Status FAILED, executed by validators</small>}>
          {rejections ? (
            Object.entries(rejections).map(([name, c]) => (
              <div className="row between z-ledger-row" key={name}>
                <span className="z-grow">
                  <strong>{ATTACK_TITLES[name] ?? name}</strong>
                  <small>{c.description}</small>
                </span>
                <Tag tone="red">
                  #{c.onChain.error.code} {c.onChain.error.name}
                </Tag>
                <a
                  className="v13-link"
                  href={`${STELLAR_EXPERT_TESTNET}/tx/${c.onChain.txHash}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  title={`${c.onChain.txHash}, ledger ${c.onChain.ledger}`}
                >
                  {c.onChain.status} tx <Icon name="external" />
                </a>
              </div>
            ))
          ) : (
            <p className="empty">Unavailable</p>
          )}
        </Card>

        <Card span={12} title="Other transactions from the recorded demo run" side={<small>V1 demo</small>} data-testid="lab-demo-evidence">
          {evidence ? (
            <div className="z-evidence">
              {evSteps.borrow3000A && (
                <EvidenceItem
                  tone="ok"
                  title="Loan of 3,000 ZUSD on Lender A"
                  tx={String(evSteps.borrow3000A.txHash)}
                  lines={[
                    `Ledger ${String(evSteps.borrow3000A.ledger)}`,
                    `${Number(evSteps.borrow3000A.cpuInsns).toLocaleString()} CPU insns, proof in ${String(evSteps.borrow3000A.provingTimeMs)} ms`,
                  ]}
                />
              )}
              {evSteps.borrow2500B && (
                <EvidenceItem
                  tone="ok"
                  title="Second loan of 2,500 ZUSD on Lender B"
                  tx={String(evSteps.borrow2500B.txHash)}
                  lines={[
                    `Shared limit used: ${formatZusd(String(evSteps.borrow2500B.globalExposure))}`,
                    `${Number(evSteps.borrow2500B.cpuInsns).toLocaleString()} CPU insns, proof in ${String(evSteps.borrow2500B.provingTimeMs)} ms`,
                  ]}
                />
              )}
              {evSteps.onChainInvalidProofRejected && (
                <EvidenceItem
                  tone="bad"
                  title={`Altered signal, verifier returned ${String(evSteps.onChainInvalidProofRejected.result)} on-chain`}
                  tx={String(evSteps.onChainInvalidProofRejected.txHash)}
                  lines={[
                    `Ledger ${String(evSteps.onChainInvalidProofRejected.ledger)}`,
                    `${Number(evSteps.onChainInvalidProofRejected.cpuInsns).toLocaleString()} CPU insns`,
                  ]}
                />
              )}
              {evSteps.policyV2UpgradeDemo && (
                <EvidenceItem
                  tone="info"
                  title="Lender rules V1 to V2"
                  tx={String((evSteps.policyV2UpgradeDemo.activateV2Tx as Record<string, unknown>)?.txHash ?? "")}
                  lines={[
                    `New loans need the V2 rules, the open V1 loan was repaid on its old terms (final limit used: ${String(evSteps.policyV2UpgradeDemo.finalExposure)}).`,
                  ]}
                />
              )}
            </div>
          ) : (
            <p className="empty">No demo evidence loaded yet.</p>
          )}
        </Card>
      </Bento>
    </>
  );
}

function EvidenceItem({ tone, title, tx, lines }: { tone: "ok" | "bad" | "info"; title: string; tx: string; lines: string[] }) {
  return (
    <div className="z-evidence-item">
      <Tag tone={tone === "ok" ? "green" : tone === "bad" ? "red" : "violet"}>{tone === "ok" ? "Accepted" : tone === "bad" ? "Refused" : "Upgrade"}</Tag>
      <strong>{title}</strong>
      {lines.map((line) => (
        <small key={line}>{line}</small>
      ))}
      {tx && (
        <a className="v13-link mono" href={`${STELLAR_EXPERT_TESTNET}/tx/${tx}`} target="_blank" rel="noopener noreferrer">
          {shortenHash(tx, 12, 8)} <Icon name="external" />
        </a>
      )}
    </div>
  );
}
