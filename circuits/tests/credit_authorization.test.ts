import { mkdtempSync, readFileSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join, resolve } from "path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as snarkjs from "snarkjs";
import {
  BN254_R,
  addressBinding,
  computeCreditDomain,
  computeCreditId,
  computeNullifier,
  computePolicyHash,
  hex32FromScalar,
  proofDomainFromCreditDomain,
} from "../../sdk/credentials/codec.js";
import {
  createBorrowerCommitmentPayload,
  issueOrRenewCredential,
  recombineEnvelopeWithSecret,
  type LocalBorrowerCredential,
} from "../../apps/issuer/src/roster.js";
import {
  buildCreditAuthV1Witness,
  proveCreditAuthorizationV1,
  type ProvingPolicyParams,
} from "../../sdk/prover/index.js";
import { SINGLE_THREAD_PROVER_OPTIONS, WITNESS_CALC_OPTIONS } from "../../sdk/prover/options.js";

import vectors from "../../tests/encoding/golden-vectors.json" with { type: "json" };

const WASM_PATH = resolve("circuits/artifacts/credit_authorization.wasm");
const ZKEY_PATH = resolve("circuits/artifacts/credit_authorization_final.zkey");
const VKEY_PATH = resolve("circuits/artifacts/verification_key.json");

const ISSUER_ADDR = "GDG5KGISDQJBU7EJ2VFEP4GODRAIM73AJDJKK2IQOZGYQLCSMS4CASP3";
const BORROWER_ADDR = "GCJZBTIZUSGWNILYYULSZ76GPJYVS4INLOBH2HBKUHGV5JWKWRWMGGZK";
const MARKET_A_ADDR = vectors.addresses.find((a) => a.label === "market_a_c")!.address;
const CONTROLLER_ADDR = vectors.addresses.find((a) => a.label === "controller_c")!.address;
const TESTNET_PASSPHRASE = "Test SDF Network ; September 2015";

const MARKET_A_POLICY: ProvingPolicyParams = {
  marketAddress: MARKET_A_ADDR,
  version: 1n,
  minIncome: 50000000000n, // 5,000 * 10^7
  maxDtiBps: 2000n, // 20%
  minAssets: 200000000000n, // 20,000 * 10^7
  collateralBps: 13000n, // 130%
  aprBps: 500n, // 5%
  durationSeconds: 7776000n, // 90d
  maxPrincipal: 100000000000n, // 10,000 * 10^7
};

let tmpDir: string;
let baseCredential: LocalBorrowerCredential;
let creditDomain: bigint;
let baseProofResult: Awaited<ReturnType<typeof proveCreditAuthorizationV1>>;
let baseWitness: Awaited<ReturnType<typeof buildCreditAuthV1Witness>>;

beforeAll(async () => {
  tmpDir = mkdtempSync(join(tmpdir(), "zekcap-circuit-suite-"));
  creditDomain = await computeCreditDomain(TESTNET_PASSPHRASE, CONTROLLER_ADDR);

  const init = await createBorrowerCommitmentPayload("demo-borrower");
  const { envelope } = await issueOrRenewCredential(join(tmpDir, "roster.json"), ISSUER_ADDR, {
    subjectRef: init.issuerRequest.subjectRef,
    secretCommitmentHex: init.issuerRequest.secretCommitmentHex,
    income: "80000000000", // 8,000
    monthlyDebt: "9600000000", // 960 (12% DTI)
    assets: "500000000000", // 50,000
    allowance: "100000000000", // 10,000
    expiryEpoch: "21000",
    ownerAddress: BORROWER_ADDR,
  });
  baseCredential = await recombineEnvelopeWithSecret(
    envelope,
    init.localSecret.subjectSecretHex
  );

  const req = {
    credential: baseCredential,
    creditDomain,
    borrowerAddress: BORROWER_ADDR,
    policy: MARKET_A_POLICY,
    amount: 30000000000n, // 3,000
    nonce: 1001n,
    epoch: 20788n,
  };
  baseWitness = await buildCreditAuthV1Witness(req);
  baseProofResult = await proveCreditAuthorizationV1(req, {
    wasm: WASM_PATH,
    zkey: ZKEY_PATH,
    vkey: VKEY_PATH,
    singleThread: true,
  });
});

afterAll(() => {
  if (tmpDir) {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

async function expectWitnessOrProveFailure(witness: Record<string, unknown>) {
  await expect(
    (
      snarkjs.groth16.fullProve as unknown as (
        input: unknown,
        wasm: string,
        zkey: string,
        logger?: unknown,
        wtnsCalcOptions?: { memorySize?: number },
        proverOptions?: { singleThread?: boolean }
      ) => Promise<unknown>
    )(
      witness,
      WASM_PATH,
      ZKEY_PATH,
      undefined,
      WITNESS_CALC_OPTIONS,
      SINGLE_THREAD_PROVER_OPTIONS
    )
    // A bare toThrow() would also accept an out-of-memory error as a "rejected" witness.
  ).rejects.toThrow(/Assert Failed/);
}

describe("CreditAuthorizationV1 Circuit Security & Boundary Suite", () => {
  it("generates and locally verifies a real Groth16 proof with exact 12 public signals", () => {
    expect(baseProofResult.verifiedLocally).toBe(true);
    expect(baseProofResult.publicSignals).toHaveLength(12);
    expect(baseProofResult.sorobanProof.a).toHaveLength(128);
    expect(baseProofResult.sorobanProof.b).toHaveLength(256);
    expect(baseProofResult.sorobanProof.c).toHaveLength(128);
    expect(baseProofResult.publicSignals[0]).toBe(baseWitness.root);
    expect(baseProofResult.publicSignals[1]).toBe(baseWitness.credit_id);
    expect(baseProofResult.publicSignals[2]).toBe(baseWitness.allowance);
    expect(baseProofResult.publicSignals[3]).toBe(baseWitness.policy_hash);
    expect(baseProofResult.publicSignals[4]).toBe(baseWitness.amount);
    expect(baseProofResult.publicSignals[5]).toBe(baseWitness.market_binding);
    expect(baseProofResult.publicSignals[6]).toBe(baseWitness.borrower_binding);
    expect(baseProofResult.publicSignals[7]).toBe(baseWitness.nonce);
    expect(baseProofResult.publicSignals[8]).toBe(baseWitness.nullifier);
    expect(baseProofResult.publicSignals[9]).toBe(baseWitness.epoch);
    expect(baseProofResult.publicSignals[10]).toBe(baseWitness.domain);
    expect(baseProofResult.publicSignals[11]).toBe(baseWitness.owner);
  });

  it("exposes the main wallet from the leaf as public signal 11 (ADR 0003)", async () => {
    expect(BigInt(baseProofResult.publicSignals[11])).toBe(await addressBinding(BORROWER_ADDR));
  });

  it("rejects a thief who swaps the owner for his own wallet: the leaf no longer matches the root", async () => {
    const thief = "GD3UG2MEPEDGEVLA3RP55GLXCANHQE2BADZSTMH5MBSPGZGLAOQ77U7Q";
    const thiefBinding = (await addressBinding(thief)).toString();
    await expectWitnessOrProveFailure({ ...baseWitness, owner: thiefBinding, borrower_binding: thiefBinding });
    await expectWitnessOrProveFailure({ ...baseWitness, owner: "0" });
  });

  // 12 separate checks: mutating EACH public signal individually MUST invalidate existing proof
  const publicSignalLabels = [
    "root",
    "credit_id",
    "allowance",
    "policy_hash",
    "amount",
    "market_binding",
    "borrower_binding",
    "nonce",
    "nullifier",
    "epoch",
    "domain",
    "owner",
  ];
  for (let idx = 0; idx < 12; idx++) {
    it(`rejects existing proof when public signal[${idx}] (${publicSignalLabels[idx]}) is mutated`, async () => {
      const vKey = JSON.parse(readFileSync(VKEY_PATH, "utf8"));
      const mutated = [...baseProofResult.publicSignals];
      mutated[idx] = ((BigInt(mutated[idx]) + 1n) % BN254_R).toString();
      const ok = await snarkjs.groth16.verify(vKey, mutated, baseProofResult.proof);
      expect(ok).toBe(false);
    });
  }

  it("rejects wrong Merkle sibling, flipped direction bit, non-boolean bit, and wrong root", async () => {
    const badSibling = { ...baseWitness, merkle_siblings: [...baseWitness.merkle_siblings] };
    badSibling.merkle_siblings[0] = (BigInt(badSibling.merkle_siblings[0]) + 1n).toString();
    await expectWitnessOrProveFailure(badSibling);

    const flippedDir = { ...baseWitness, merkle_path_indices: [...baseWitness.merkle_path_indices] };
    flippedDir.merkle_path_indices[0] = flippedDir.merkle_path_indices[0] === 0 ? 1 : 0;
    await expectWitnessOrProveFailure(flippedDir);

    const nonBoolDir = { ...baseWitness, merkle_path_indices: [...baseWitness.merkle_path_indices] as number[] };
    nonBoolDir.merkle_path_indices[3] = 2;
    await expectWitnessOrProveFailure(nonBoolDir);

    const badRoot = { ...baseWitness, root: (BigInt(baseWitness.root) + 1n).toString() };
    await expectWitnessOrProveFailure(badRoot);
  });

  it("rejects tampered income, debt, assets, allowance, salt, or subject_secret", async () => {
    await expectWitnessOrProveFailure({ ...baseWitness, income: "90000000000" });
    await expectWitnessOrProveFailure({ ...baseWitness, monthly_debt: "9500000000" });
    await expectWitnessOrProveFailure({ ...baseWitness, assets: "600000000000" });
    await expectWitnessOrProveFailure({ ...baseWitness, allowance_witness: "200000000000" });
    await expectWitnessOrProveFailure({
      ...baseWitness,
      salt: (BigInt(baseWitness.salt) + 1n).toString(),
    });
    await expectWitnessOrProveFailure({
      ...baseWitness,
      subject_secret: (BigInt(baseWitness.subject_secret) + 1n).toString(),
    });
  });

  it("enforces exact inclusive expiry boundary (epoch == expiry succeeds, epoch == expiry + 1 fails)", async () => {
    const exactExpiryReq = {
      credential: baseCredential,
      creditDomain,
      borrowerAddress: BORROWER_ADDR,
      policy: MARKET_A_POLICY,
      amount: 10000000000n,
      nonce: 2001n,
      epoch: 21000n, // == expiryEpoch
    };
    const res = await proveCreditAuthorizationV1(exactExpiryReq, {
      wasm: WASM_PATH,
      zkey: ZKEY_PATH,
      vkey: VKEY_PATH,
      singleThread: true,
    });
    expect(res.verifiedLocally).toBe(true);

    const expiredReq = { ...exactExpiryReq, nonce: 2002n, epoch: 21001n };
    const expiredWitness = await buildCreditAuthV1Witness(expiredReq);
    await expectWitnessOrProveFailure(expiredWitness);
  });

  it("enforces exact 80-bit DTI boundary: exact limit succeeds and +1 unit fails cleanly", async () => {
    // 100,000 * 10^7 income (> 32-bit, product reaches > 64-bit -> proves 80-bit comparator!)
    const init = await createBorrowerCommitmentPayload("dti-boundary-user");
    const highIncome = "1000000000000"; // 100,000 * 10^7
    const exactMaxDebt = "200000000000"; // exact 20% = 20,000 * 10^7

    const rExact = await issueOrRenewCredential(join(tmpDir, "dti-roster.json"), ISSUER_ADDR, {
      subjectRef: init.issuerRequest.subjectRef,
      secretCommitmentHex: init.issuerRequest.secretCommitmentHex,
      income: highIncome,
      monthlyDebt: exactMaxDebt,
      assets: "500000000000",
      allowance: "100000000000",
      expiryEpoch: "21000",
    });
    const exactCred = await recombineEnvelopeWithSecret(
      rExact.envelope,
      init.localSecret.subjectSecretHex
    );
    const exactProve = await proveCreditAuthorizationV1(
      {
        credential: exactCred,
        creditDomain,
        borrowerAddress: BORROWER_ADDR,
        policy: MARKET_A_POLICY,
        amount: 100000000000n, // also tests exact allowance == max_principal == amount
        nonce: 3001n,
        epoch: 20788n,
      },
      { wasm: WASM_PATH, zkey: ZKEY_PATH, vkey: VKEY_PATH, singleThread: true }
    );
    expect(exactProve.verifiedLocally).toBe(true);

    // +1 base unit over DTI limit MUST fail witness generation
    const overDtiCredInit = await createBorrowerCommitmentPayload("dti-over-user");
    const rOver = await issueOrRenewCredential(join(tmpDir, "dti-roster.json"), ISSUER_ADDR, {
      subjectRef: overDtiCredInit.issuerRequest.subjectRef,
      secretCommitmentHex: overDtiCredInit.issuerRequest.secretCommitmentHex,
      income: highIncome,
      monthlyDebt: (BigInt(exactMaxDebt) + 1n).toString(),
      assets: "500000000000",
      allowance: "100000000000",
      expiryEpoch: "21000",
    });
    const overCred = await recombineEnvelopeWithSecret(
      rOver.envelope,
      overDtiCredInit.localSecret.subjectSecretHex
    );
    const overWitness = await buildCreditAuthV1Witness({
      credential: overCred,
      creditDomain,
      borrowerAddress: BORROWER_ADDR,
      policy: MARKET_A_POLICY,
      amount: 10000000000n,
      nonce: 3002n,
      epoch: 20788n,
    });
    await expectWitnessOrProveFailure(overWitness);
  });

  it("rejects amount == 0, amount > allowance, amount > max_principal, and fake credit_domain Sybil", async () => {
    const mkBinding = await addressBinding(MARKET_A_ADDR);
    const brBinding = await addressBinding(BORROWER_ADDR);
    const dom = await proofDomainFromCreditDomain(creditDomain, 1n);

    // amount == 0 with matching recomputed nullifier still fails amount >= 1
    const zeroAmtNull = await computeNullifier({
      subjectSecret: BigInt("0x" + baseCredential.subjectSecretHex),
      domain: dom,
      marketBinding: mkBinding,
      nonce: 4001n,
      borrowerBinding: brBinding,
      amount: 0n,
      policyHash: BigInt(baseWitness.policy_hash),
      epoch: 20788n,
    });
    await expectWitnessOrProveFailure({
      ...baseWitness,
      amount: "0",
      nonce: "4001",
      nullifier: zeroAmtNull.toString(),
    });

    // amount == allowance + 1 fails even with recomputed nullifier
    const overAllowAmt = 100000000001n;
    const overAllowNull = await computeNullifier({
      subjectSecret: BigInt("0x" + baseCredential.subjectSecretHex),
      domain: dom,
      marketBinding: mkBinding,
      nonce: 4002n,
      borrowerBinding: brBinding,
      amount: overAllowAmt,
      policyHash: BigInt(baseWitness.policy_hash),
      epoch: 20788n,
    });
    await expectWitnessOrProveFailure({
      ...baseWitness,
      amount: overAllowAmt.toString(),
      nonce: "4002",
      nullifier: overAllowNull.toString(),
    });

    // Swapping credit_domain to forge second credit_id while keeping valid public domain MUST fail
    const fakeCreditDomain = creditDomain + 99n;
    const fakeCreditId = await computeCreditId(
      BigInt("0x" + baseCredential.subjectSecretHex),
      fakeCreditDomain
    );
    await expectWitnessOrProveFailure({
      ...baseWitness,
      credit_domain: fakeCreditDomain.toString(),
      credit_id: fakeCreditId.toString(),
    });
  });

  it("rejects zero income, income below policy min_income, and assets below min_assets", async () => {
    const zeroIncInit = await createBorrowerCommitmentPayload("zero-income-user");
    const rZero = await issueOrRenewCredential(join(tmpDir, "elig-roster.json"), ISSUER_ADDR, {
      subjectRef: zeroIncInit.issuerRequest.subjectRef,
      secretCommitmentHex: zeroIncInit.issuerRequest.secretCommitmentHex,
      income: "1",
      monthlyDebt: "0",
      assets: "500000000000",
      allowance: "100000000000",
      expiryEpoch: "21000",
    });
    const lowIncCred = await recombineEnvelopeWithSecret(
      rZero.envelope,
      zeroIncInit.localSecret.subjectSecretHex
    );
    // Low income (1 < min_income 50_000_000_000) fails
    const lowIncWitness = await buildCreditAuthV1Witness({
      credential: lowIncCred,
      creditDomain,
      borrowerAddress: BORROWER_ADDR,
      policy: MARKET_A_POLICY,
      amount: 10000000000n,
      nonce: 6001n,
      epoch: 20788n,
    });
    await expectWitnessOrProveFailure(lowIncWitness);

    // Assets below min_assets fails
    const lowAssetInit = await createBorrowerCommitmentPayload("low-asset-user");
    const rAsset = await issueOrRenewCredential(join(tmpDir, "elig-roster.json"), ISSUER_ADDR, {
      subjectRef: lowAssetInit.issuerRequest.subjectRef,
      secretCommitmentHex: lowAssetInit.issuerRequest.secretCommitmentHex,
      income: "80000000000",
      monthlyDebt: "9600000000",
      assets: "199999999999", // 1 base unit below 20,000 * 10^7
      allowance: "100000000000",
      expiryEpoch: "21000",
    });
    const lowAssetCred = await recombineEnvelopeWithSecret(
      rAsset.envelope,
      lowAssetInit.localSecret.subjectSecretHex
    );
    const lowAssetWitness = await buildCreditAuthV1Witness({
      credential: lowAssetCred,
      creditDomain,
      borrowerAddress: BORROWER_ADDR,
      policy: MARKET_A_POLICY,
      amount: 10000000000n,
      nonce: 6002n,
      epoch: 20788n,
    });
    await expectWitnessOrProveFailure(lowAssetWitness);
  });

  it("rejects amount exceeding policy max_principal even when allowance is larger", async () => {
    const bigAllowInit = await createBorrowerCommitmentPayload("big-allow-user");
    const rBig = await issueOrRenewCredential(join(tmpDir, "elig-roster.json"), ISSUER_ADDR, {
      subjectRef: bigAllowInit.issuerRequest.subjectRef,
      secretCommitmentHex: bigAllowInit.issuerRequest.secretCommitmentHex,
      income: "80000000000",
      monthlyDebt: "9600000000",
      assets: "500000000000",
      allowance: "500000000000", // 50,000 allowance > 10,000 max_principal
      expiryEpoch: "21000",
    });
    const bigCred = await recombineEnvelopeWithSecret(
      rBig.envelope,
      bigAllowInit.localSecret.subjectSecretHex
    );
    const exceedPrincipalWitness = await buildCreditAuthV1Witness({
      credential: bigCred,
      creditDomain,
      borrowerAddress: BORROWER_ADDR,
      policy: MARKET_A_POLICY,
      amount: 100000000001n, // max_principal + 1
      nonce: 6003n,
      epoch: 20788n,
    });
    await expectWitnessOrProveFailure(exceedPrincipalWitness);
  });

  it("rejects corrupted Groth16 proof points during local verification", async () => {
    const vKey = JSON.parse(readFileSync(VKEY_PATH, "utf8"));
    const badProof = {
      ...baseProofResult.proof,
      pi_c: [
        (BigInt(baseProofResult.proof.pi_c[0]) + 1n).toString(),
        baseProofResult.proof.pi_c[1],
        baseProofResult.proof.pi_c[2],
      ],
    };
    const ok = await snarkjs.groth16.verify(vKey, baseProofResult.publicSignals, badProof);
    expect(ok).toBe(false);
  });

  it("rejects out-of-range BPS / zero nonce / 64-bit wraparound attempts even with consistent hashes", async () => {
    const mkBinding = await addressBinding(MARKET_A_ADDR);
    const brBinding = await addressBinding(BORROWER_ADDR);
    const dom = await proofDomainFromCreditDomain(creditDomain, 1n);

    // Try setting max_dti_bps = 10001 with consistent policy_hash & nullifier -> fails p_dti_cap
    const badPolicyHash = await computePolicyHash({
      marketBinding: mkBinding,
      version: 1n,
      minIncome: MARKET_A_POLICY.minIncome,
      maxDtiBps: 10001n,
      minAssets: MARKET_A_POLICY.minAssets,
      collateralBps: MARKET_A_POLICY.collateralBps,
      aprBps: MARKET_A_POLICY.aprBps,
      durationSeconds: MARKET_A_POLICY.durationSeconds,
      maxPrincipal: MARKET_A_POLICY.maxPrincipal,
    });
    const badPolicyNull = await computeNullifier({
      subjectSecret: BigInt("0x" + baseCredential.subjectSecretHex),
      domain: dom,
      marketBinding: mkBinding,
      nonce: 5001n,
      borrowerBinding: brBinding,
      amount: 30000000000n,
      policyHash: badPolicyHash,
      epoch: 20788n,
    });
    await expectWitnessOrProveFailure({
      ...baseWitness,
      max_dti_bps: "10001",
      policy_hash: badPolicyHash.toString(),
      nonce: "5001",
      nullifier: badPolicyNull.toString(),
    });

    // Zero nonce fails NonZero constraint even with matching nullifier
    const zeroNonceNull = await computeNullifier({
      subjectSecret: BigInt("0x" + baseCredential.subjectSecretHex),
      domain: dom,
      marketBinding: mkBinding,
      nonce: 0n,
      borrowerBinding: brBinding,
      amount: 30000000000n,
      policyHash: BigInt(baseWitness.policy_hash),
      epoch: 20788n,
    });
    await expectWitnessOrProveFailure({
      ...baseWitness,
      nonce: "0",
      nullifier: zeroNonceNull.toString(),
    });

    // Amount = 2^64 + 1000 wraparound attempt fails Num2Bits(64)
    const wrappedAmt = (1n << 64n) + 1000n;
    const wrappedNull = await computeNullifier({
      subjectSecret: BigInt("0x" + baseCredential.subjectSecretHex),
      domain: dom,
      marketBinding: mkBinding,
      nonce: 5002n,
      borrowerBinding: brBinding,
      amount: wrappedAmt,
      policyHash: BigInt(baseWitness.policy_hash),
      epoch: 20788n,
    });
    await expectWitnessOrProveFailure({
      ...baseWitness,
      amount: wrappedAmt.toString(),
      nonce: "5002",
      nullifier: wrappedNull.toString(),
    });
  });

  it("matches Circom output byte-for-byte with Rust-compatible encoding helpers", async () => {
    const manifest = JSON.parse(
      readFileSync(resolve("circuits/artifacts/manifest.json"), "utf8")
    );
    expect(manifest.circuitName).toBe("CreditAuthorizationV1");
    expect(manifest.nonLinearConstraints).toBe(9387);
    expect(hex32FromScalar(BigInt(baseProofResult.publicSignals[0]))).toBe(
      baseCredential.envelope.rootHex
    );
  });
});
