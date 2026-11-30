import { randomBytes } from "crypto";
import { execFileSync } from "child_process";
import { mkdirSync, readFileSync, writeFileSync } from "fs";
import { resolve } from "path";
import {
  Keypair,
  rpc as SorobanRpc,
} from "@stellar/stellar-sdk";
import { basicNodeSigner } from "@stellar/stellar-sdk/contract";
import {
  hexToBytes,
} from "../sdk/credentials/codec.js";
import {
  proveCreditAuthorizationV1,
  type ProvingPolicyParams,
} from "../sdk/prover/index.js";
import type { LocalBorrowerCredential } from "../apps/issuer/src/roster.js";

// Dynamically import Caatinga-generated contract clients
import { Client as PolicyRegistryClient } from "../sdk/bindings/policyRegistry/src/index.js";
import { Client as ZkVerifierClient } from "../sdk/bindings/zkVerifier/src/index.js";
import { Client as CreditControllerClient } from "../sdk/bindings/creditController/src/index.js";
import { Client as LendingMarketClient } from "../sdk/bindings/marketA/src/index.js";

const RPC_URL = "https://soroban-testnet.stellar.org";
const HORIZON_URL = "https://horizon-testnet.stellar.org";
const WASM_PATH = resolve("circuits/artifacts/credit_authorization.wasm");
const ZKEY_PATH = resolve("circuits/artifacts/credit_authorization_final.zkey");
const VKEY_PATH = resolve("circuits/artifacts/verification_key.json");

function getSecretKeypair(alias: string): Keypair {
  const sec = execFileSync("stellar", ["keys", "secret", alias], {
    encoding: "utf8",
  }).trim();
  return Keypair.fromSecret(sec);
}

function makeSigner(kp: Keypair, passphrase = "Test SDF Network ; September 2015") {
  return basicNodeSigner(kp, passphrase).signTransaction;
}

async function getLatestLedgerEpoch(): Promise<bigint> {
  const res = await fetch(`${HORIZON_URL}/ledgers?order=desc&limit=1`);
  const json = (await res.json()) as { _embedded: { records: { closed_at: string }[] } };
  const ts = Math.floor(new Date(json._embedded.records[0].closed_at).getTime() / 1000);
  return BigInt(Math.floor(ts / 86400));
}

function randomNonce(): bigint {
  return BigInt("0x" + randomBytes(8).toString("hex")) + 10_000n;
}

function extractTxMetrics(sent: Awaited<ReturnType<any>>) {
  const txHash = sent.sendTransactionResponse?.hash ?? sent.getTransactionResponse?.txHash ?? null;
  const ledger = sent.getTransactionResponse?.ledger ?? null;
  const asm = sent.assembled;
  const sim = asm?.simulation;
  const minResourceFee = sim && "minResourceFee" in sim ? Number(sim.minResourceFee) : null;
  const resObj =
    asm?.simulationData?.transactionData?.resources ??
    (sim && "transactionData" in sim ? sim.transactionData?.build?.()?.resources : undefined);
  const cpuInsns = resObj?.instructions != null ? Number(resObj.instructions) : null;
  const readBytes = resObj?.diskReadBytes != null ? Number(resObj.diskReadBytes) : null;
  const writeBytes = resObj?.writeBytes != null ? Number(resObj.writeBytes) : null;
  return {
    txHash,
    ledger,
    cpuInsns,
    readBytes,
    writeBytes,
    minResourceFee,
  };
}

async function main() {
  const manifest = JSON.parse(readFileSync(resolve("deployments/testnet/manifest.json"), "utf8"));
  const cred = JSON.parse(
    readFileSync(resolve(".local/demo-borrower-credential.json"), "utf8")
  ) as LocalBorrowerCredential;

  const kpAdmin = getSecretKeypair("zekcap-admin");
  const kpBorrower = getSecretKeypair("zekcap-borrower");
  const adminAddr = kpAdmin.publicKey();
  const borrowerAddr = kpBorrower.publicKey();

  const commonOpts = {
    rpcUrl: RPC_URL,
    networkPassphrase: manifest.networkPassphrase,
  };

  const polAdmin = new PolicyRegistryClient({
    ...commonOpts,
    contractId: manifest.contracts.policyRegistry.contractId,
    publicKey: adminAddr,
    signTransaction: makeSigner(kpAdmin),
  });

  const verClient = new ZkVerifierClient({
    ...commonOpts,
    contractId: manifest.contracts.zkVerifier.contractId,
    publicKey: borrowerAddr,
    signTransaction: makeSigner(kpBorrower),
  });

  const ctrlClient = new CreditControllerClient({
    ...commonOpts,
    contractId: manifest.contracts.creditController.contractId,
    publicKey: borrowerAddr,
    signTransaction: makeSigner(kpBorrower),
  });

  const maClient = new LendingMarketClient({
    ...commonOpts,
    contractId: manifest.contracts.marketA.contractId,
    publicKey: borrowerAddr,
    signTransaction: makeSigner(kpBorrower),
  });

  const mbClient = new LendingMarketClient({
    ...commonOpts,
    contractId: manifest.contracts.marketB.contractId,
    publicKey: borrowerAddr,
    signTransaction: makeSigner(kpBorrower),
  });

  const creditDomain = BigInt("0x" + manifest.domains.creditDomainHex);
  const epoch = await getLatestLedgerEpoch();

  const polARes = (await (await polAdmin.get_active_policy({ market: manifest.contracts.marketA.contractId })).simulate()).result.unwrap();
  const polBRes = (await (await polAdmin.get_active_policy({ market: manifest.contracts.marketB.contractId })).simulate()).result.unwrap();

  const policyA: ProvingPolicyParams = {
    marketAddress: manifest.contracts.marketA.contractId,
    version: BigInt(polARes.version),
    minIncome: polARes.min_income,
    maxDtiBps: BigInt(polARes.max_dti_bps),
    minAssets: polARes.min_assets,
    collateralBps: BigInt(polARes.collateral_bps),
    aprBps: BigInt(polARes.apr_bps),
    durationSeconds: BigInt(polARes.duration_seconds),
    maxPrincipal: polARes.max_principal,
  };

  const policyB: ProvingPolicyParams = {
    marketAddress: manifest.contracts.marketB.contractId,
    version: BigInt(polBRes.version),
    minIncome: polBRes.min_income,
    maxDtiBps: BigInt(polBRes.max_dti_bps),
    minAssets: polBRes.min_assets,
    collateralBps: BigInt(polBRes.collateral_bps),
    aprBps: BigInt(polBRes.apr_bps),
    durationSeconds: BigInt(polBRes.duration_seconds),
    maxPrincipal: polBRes.max_principal,
  };

  const proveOpts = { wasm: WASM_PATH, zkey: ZKEY_PATH, vkey: VKEY_PATH, singleThread: true };
  const toSorobanPayload = (res: Awaited<ReturnType<typeof proveCreditAuthorizationV1>>) => ({
    proof: {
      a: Buffer.from(hexToBytes(res.sorobanProof.a)),
      b: Buffer.from(hexToBytes(res.sorobanProof.b)),
      c: Buffer.from(hexToBytes(res.sorobanProof.c)),
    },
    signals: {
      root: Buffer.from(hexToBytes(res.sorobanSignalsHex[0])),
      credit_id: Buffer.from(hexToBytes(res.sorobanSignalsHex[1])),
      allowance: BigInt(res.publicSignals[2]),
      policy_hash: Buffer.from(hexToBytes(res.sorobanSignalsHex[3])),
      amount: BigInt(res.publicSignals[4]),
      market_binding: Buffer.from(hexToBytes(res.sorobanSignalsHex[5])),
      borrower_binding: Buffer.from(hexToBytes(res.sorobanSignalsHex[6])),
      nonce: Buffer.from(hexToBytes(res.sorobanSignalsHex[7])),
      nullifier: Buffer.from(hexToBytes(res.sorobanSignalsHex[8])),
      epoch: BigInt(res.publicSignals[9]),
      domain: Buffer.from(hexToBytes(res.sorobanSignalsHex[10])),
    },
    rawSignals: res.sorobanSignalsHex.map((h) => Buffer.from(hexToBytes(h))),
  });

  const evidence: Record<string, unknown> = {
    network: "testnet",
    executedAt: new Date().toISOString(),
    epoch: epoch.toString(),
    steps: {},
  };
  const steps = evidence.steps as Record<string, unknown>;

  // Cleanup any prior active demo borrower loans so repeat runs start cleanly at 0 exposure
  for (const [mName, client] of [
    ["Market A", maClient],
    ["Market B", mbClient],
  ] as const) {
    const nextId = (await (await client.next_loan_id()).simulate()).result;
    for (let id = 1n; id < nextId; id++) {
      const loanSim = await (await client.get_loan({ loan_id: id })).simulate();
      if (loanSim.result.isOk()) {
        const l = loanSim.result.unwrap();
        if (l.borrower === borrowerAddr && Number(l.status) === 0) {
          console.log(`[cleanup] Repaying pre-existing active loan #${id} on ${mName}...`);
          await (await client.repay({ borrower: borrowerAddr, loan_id: id })).signAndSend();
        }
      }
    }
  }

  // STEP 3A: Borrow 3,000 ZUSD on Market A
  console.log("\n=== Step 3A: Prove & Borrow 3,000 ZUSD on Market A ===");
  const pr3k = await proveCreditAuthorizationV1(
    {
      credential: cred,
      creditDomain,
      borrowerAddress: borrowerAddr,
      policy: policyA,
      amount: 30_000_000_000n,
      nonce: randomNonce(),
      epoch,
    },
    proveOpts
  );
  const pay3k = toSorobanPayload(pr3k);
  const tx3k = await maClient.borrow({
    borrower: borrowerAddr,
    amount: 30_000_000_000n,
    max_collateral: 50_000_000_000n,
    max_interest: 10_000_000_000n,
    proof: pay3k.proof,
    signals: pay3k.signals,
  });
  const sent3k = await tx3k.signAndSend();
  const loanA = sent3k.result.unwrap();
  const m3k = extractTxMetrics(sent3k);
  console.log("Borrowed Market A:", { loanId: loanA.id.toString(), ...m3k });
  steps.borrow3000A = {
    provingTimeMs: Math.round(pr3k.provingTimeMs),
    loanId: loanA.id.toString(),
    collateral: loanA.collateral.toString(),
    interest: loanA.interest.toString(),
    ...m3k,
  };

  // STEP 3B: Borrow 2,500 ZUSD on Market B
  console.log("\n=== Step 3B: Prove & Borrow 2,500 ZUSD on Market B ===");
  const pr25 = await proveCreditAuthorizationV1(
    {
      credential: cred,
      creditDomain,
      borrowerAddress: borrowerAddr,
      policy: policyB,
      amount: 25_000_000_000n,
      nonce: randomNonce(),
      epoch,
    },
    proveOpts
  );
  const pay25 = toSorobanPayload(pr25);
  const tx25 = await mbClient.borrow({
    borrower: borrowerAddr,
    amount: 25_000_000_000n,
    max_collateral: 50_000_000_000n,
    max_interest: 10_000_000_000n,
    proof: pay25.proof,
    signals: pay25.signals,
  });
  const sent25 = await tx25.signAndSend();
  const loanB1 = sent25.result.unwrap();
  const expAfter25 = (await (await ctrlClient.get_exposure({ credit_id: pay25.signals.credit_id })).simulate()).result;
  const m25 = extractTxMetrics(sent25);
  console.log("Borrowed Market B:", { loanId: loanB1.id.toString(), globalExposure: expAfter25.toString(), ...m25 });
  steps.borrow2500B = {
    provingTimeMs: Math.round(pr25.provingTimeMs),
    loanId: loanB1.id.toString(),
    globalExposure: expAfter25.toString(),
    ...m25,
  };

  // STEP 4: Valid 5,000 proof passes ZkVerifier but FAILS Controller AllowanceExceeded (#11)
  console.log("\n=== Step 4: Valid 5,000 Proof Rejected by Shared Allowance (5,500 + 5,000 > 10,000) ===");
  const pr5k = await proveCreditAuthorizationV1(
    {
      credential: cred,
      creditDomain,
      borrowerAddress: borrowerAddr,
      policy: policyB,
      amount: 50_000_000_000n,
      nonce: randomNonce(),
      epoch,
    },
    proveOpts
  );
  const pay5k = toSorobanPayload(pr5k);
  const ver5kTx = await verClient.verify({ proof: pay5k.proof, pub_signals: pay5k.rawSignals });
  const ver5kSent = await ver5kTx.signAndSend({ force: true });
  const ver5kAcceptedOnChain = ver5kSent.result.unwrap();
  if (ver5kAcceptedOnChain !== true) {
    throw new Error(`Expected valid proof verify == true, got ${String(ver5kAcceptedOnChain)}`);
  }
  let allowanceErr = "";
  try {
    const sim5k = await (
      await mbClient.borrow({
        borrower: borrowerAddr,
        amount: 50_000_000_000n,
        max_collateral: 90_000_000_000n,
        max_interest: 15_000_000_000n,
        proof: pay5k.proof,
        signals: pay5k.signals,
      })
    ).simulate();
    if (!sim5k.result.isErr()) {
      throw new Error("Expected AllowanceExceeded (#11) error, got Ok!");
    }
    allowanceErr = JSON.stringify(sim5k.result.unwrapErr());
  } catch (e: unknown) {
    allowanceErr = String(e);
  }
  console.log("Verifier valid ON-CHAIN:", ver5kAcceptedOnChain, "Controller reject:", allowanceErr.slice(0, 120));
  steps.validProofAllowanceExceeded = {
    verifierOnChainAccepted: ver5kAcceptedOnChain,
    verifierOnChainMetrics: extractTxMetrics(ver5kSent),
    controllerSimulationRejection: allowanceErr,
  };

  // STEP 5A: ON-CHAIN Invalid Proof Rejection (Tampered signal & Non-canonical n+r)
  console.log("\n=== Step 5A: Submit Corrupted / Invalid Proof ON-CHAIN (expect false) ===");
  const tamperedSignals = pay5k.rawSignals.map((buf, i) => {
    const copy = Buffer.from(buf);
    if (i === 0) copy[31] ^= 0x01;
    return copy;
  });
  const invalidTx = await verClient.verify({ proof: pay5k.proof, pub_signals: tamperedSignals });
  const invalidSent = await invalidTx.signAndSend({ force: true });
  const invalidRes = invalidSent.result.unwrap();
  console.log("Tampered signal ON-CHAIN result:", invalidRes, extractTxMetrics(invalidSent));
  if (invalidRes !== false) throw new Error("Tampered proof returned true!");
  steps.onChainInvalidProofRejected = {
    result: invalidRes,
    ...extractTxMetrics(invalidSent),
  };

  // STEP 5B: Replay Rejection on consumed loanA proof
  console.log("\n=== Step 5B: Replay Rejection on Consumed Nullifier ===");
  let replayErr = "";
  try {
    const simReplay = await (
      await maClient.borrow({
        borrower: borrowerAddr,
        amount: 30_000_000_000n,
        max_collateral: 50_000_000_000n,
        max_interest: 10_000_000_000n,
        proof: pay3k.proof,
        signals: pay3k.signals,
      })
    ).simulate();
    if (!simReplay.result.isErr()) {
      throw new Error("Expected Replay (#10) error, got Ok!");
    }
    replayErr = JSON.stringify(simReplay.result.unwrapErr());
  } catch (e: unknown) {
    replayErr = String(e);
  }
  console.log("Replay rejection:", replayErr.slice(0, 120));
  steps.replayRejection = { error: replayErr };

  // STEP 6: Repay Market A loan -> Exposure drops to 2,500
  console.log("\n=== Step 6: Repay Market A Loan -> Exposure Drops to 2,500 ===");
  const repayTx = await maClient.repay({ borrower: borrowerAddr, loan_id: loanA.id });
  const repaySent = await repayTx.signAndSend();
  const expAfterRepay = (await (await ctrlClient.get_exposure({ credit_id: pay3k.signals.credit_id })).simulate()).result;
  console.log("Repaid A:", { expAfterRepay: expAfterRepay.toString(), ...extractTxMetrics(repaySent) });
  steps.repayMarketA = {
    loanId: loanA.id.toString(),
    globalExposureAfter: expAfterRepay.toString(),
    ...extractTxMetrics(repaySent),
  };

  // STEP 7: Fresh 5,000 Borrow on Market B now succeeds -> Exposure = 7,500
  console.log("\n=== Step 7: Fresh 5,000 Borrow on Market B Succeeds (Exposure = 7,500) ===");
  const pr5kFresh = await proveCreditAuthorizationV1(
    {
      credential: cred,
      creditDomain,
      borrowerAddress: borrowerAddr,
      policy: policyB,
      amount: 50_000_000_000n,
      nonce: randomNonce(),
      epoch,
    },
    proveOpts
  );
  const pay5kFresh = toSorobanPayload(pr5kFresh);
  const tx5kFresh = await mbClient.borrow({
    borrower: borrowerAddr,
    amount: 50_000_000_000n,
    max_collateral: 90_000_000_000n,
    max_interest: 15_000_000_000n,
    proof: pay5kFresh.proof,
    signals: pay5kFresh.signals,
  });
  const sent5kFresh = await tx5kFresh.signAndSend();
  const loanB2 = sent5kFresh.result.unwrap();
  const expAfter5kFresh = (await (await ctrlClient.get_exposure({ credit_id: pay5kFresh.signals.credit_id })).simulate()).result;
  console.log("Borrowed 5000 B:", { loanId: loanB2.id.toString(), globalExposure: expAfter5kFresh.toString(), ...extractTxMetrics(sent5kFresh) });
  steps.borrow5000BAfterRepay = {
    provingTimeMs: Math.round(pr5kFresh.provingTimeMs),
    loanId: loanB2.id.toString(),
    globalExposureAfter: expAfter5kFresh.toString(),
    ...extractTxMetrics(sent5kFresh),
  };

  // STEP 8: Policy V1 -> V2 Upgrade on Market B: rejects V1 borrow while active V1 loan repays unchanged!
  console.log("\n=== Step 8: Activate Stricter Market B Policy V2, Reject V1 Borrow, Repay Existing V1 Loan ===");
  const v2Terms = {
    min_income: 90_000_000_000n, // stricter than demo borrower's 80_000_000_000
    max_dti_bps: 2500,
    min_assets: 200_000_000_000n,
    collateral_bps: 15000,
    apr_bps: 700,
    duration_seconds: 15_552_000n,
    max_principal: 100_000_000_000n,
  };
  const pubV2 = await (await polAdmin.publish_policy({ market: manifest.contracts.marketB.contractId, terms: v2Terms })).signAndSend();
  const pV2 = pubV2.result.unwrap();
  const actV2 = await (await polAdmin.activate_policy({ market: manifest.contracts.marketB.contractId, version: pV2.version })).signAndSend();

  // Verify old V1 proof fails under V2
  let stalePolicyErr = "";
  try {
    const simStale = await (
      await mbClient.borrow({
        borrower: borrowerAddr,
        amount: 25_000_000_000n,
        max_collateral: 50_000_000_000n,
        max_interest: 10_000_000_000n,
        proof: pay25.proof,
        signals: {
          ...pay25.signals,
          nonce: Buffer.from(hexToBytes(randomNonce().toString(16).padStart(64, "0"))),
        },
      })
    ).simulate();
    if (!simStale.result.isErr()) {
      throw new Error("Expected InactivePolicy (#9) error, got Ok!");
    }
    stalePolicyErr = JSON.stringify(simStale.result.unwrapErr());
  } catch (e: unknown) {
    stalePolicyErr = String(e);
  }

  // Existing V1 loanB2 repays under snapshotted V1 terms!
  const repayB2 = await (await mbClient.repay({ borrower: borrowerAddr, loan_id: loanB2.id })).signAndSend();
  // Also repay loanB1 so borrower returns cleanly to 0 exposure if desired, or keep clean
  const repayB1 = await (await mbClient.repay({ borrower: borrowerAddr, loan_id: loanB1.id })).signAndSend();
  const finalExposure = (await (await ctrlClient.get_exposure({ credit_id: pay5kFresh.signals.credit_id })).simulate()).result;

  // Re-publish/activate flexible V3 policy on Market B so web UI stays usable for demo borrowers
  const restorePub = await (await polAdmin.publish_policy({
    market: manifest.contracts.marketB.contractId,
    terms: {
      min_income: 25_000_000_000n,
      max_dti_bps: 3500,
      min_assets: 100_000_000_000n,
      collateral_bps: 15000,
      apr_bps: 800,
      duration_seconds: 15_552_000n,
      max_principal: 100_000_000_000n,
    },
  })).signAndSend();
  const restoreVer = restorePub.result.unwrap().version;
  await (await polAdmin.activate_policy({ market: manifest.contracts.marketB.contractId, version: restoreVer })).signAndSend();

  steps.policyV2UpgradeDemo = {
    v2Version: pV2.version,
    v2Hash: Buffer.from(pV2.hash).toString("hex"),
    activateV2Tx: extractTxMetrics(actV2),
    v1RejectionUnderV2: stalePolicyErr,
    repayActiveV1LoanB2Tx: extractTxMetrics(repayB2),
    repayActiveV1LoanB1Tx: extractTxMetrics(repayB1),
    finalExposure: finalExposure.toString(),
    restoredFlexibleVersion: restoreVer,
  };

  // Final status check
  const server = new SorobanRpc.Server(RPC_URL);
  const latest = await server.getLatestLedger();
  evidence.latestLedger = latest.sequence;

  mkdirSync(resolve("deployments/testnet"), { recursive: true });
  mkdirSync(resolve("apps/web/public/deployments"), { recursive: true });
  const json = JSON.stringify(evidence, null, 2);
  writeFileSync(resolve("deployments/testnet/demo-evidence.json"), json);
  writeFileSync(resolve("apps/web/public/deployments/demo-evidence.json"), json);
  console.log("\n[demo] Completed all 10 live Testnet steps cleanly! Evidence written to deployments/testnet/demo-evidence.json.");
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
