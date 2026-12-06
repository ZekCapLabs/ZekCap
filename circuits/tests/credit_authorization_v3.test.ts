import { mkdtempSync, readFileSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join, resolve } from "path";
import { createHash } from "crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as snarkjs from "snarkjs";
import { StrKey } from "@stellar/stellar-sdk";
import { BN254_R, computeCreditDomain } from "../../sdk/credentials/codec.js";
import { TIERS } from "../../sdk/credentials/v3-tiers.js";
import { screenV3, type PassportV3Attributes } from "../../sdk/credentials/v3.js";
import {
  createBorrowerCommitmentPayload,
  issueOrRenewCredential,
  recombineEnvelopeWithSecret,
  type LocalBorrowerCredential,
} from "../../apps/issuer/src/roster.js";
import { buildCreditAuthV3Witness, proveWitnessV3, type BuildWitnessV3Params } from "../../sdk/prover/v3.js";

const ART = resolve("circuits/artifacts-v3");
const WASM = join(ART, "credit_authorization_v3.wasm");
const ZKEY = join(ART, "credit_authorization_v3_final.zkey");
const VKEY = JSON.parse(readFileSync(join(ART, "verification_key.json"), "utf8"));
const seedC = (s: string) => StrKey.encodeContract(createHash("sha256").update(s).digest());
const MARKET = seedC("zekcap:v3:market:tusdc");
const BORROWER = "GCJZBTIZUSGWNILYYULSZ76GPJYVS4INLOBH2HBKUHGV5JWKWRWMGGZK";
const ISSUER = "GDG5KGISDQJBU7EJ2VFEP4GODRAIM73AJDJKK2IQOZGYQLCSMS4CASP3";
const USD = 1_000_000n;
const DAY = 86_400n;
const EPOCH = 20800n;

type Input = Record<string, unknown>;
let dir: string;
let creditDomain: bigint;

async function passport(over: Partial<Record<string, bigint>> = {}): Promise<LocalBorrowerCredential> {
  const a = {
    income: 8_000n * USD,
    monthlyDebt: 960n * USD,
    assets: 50_000n * USD,
    allowance: 10_000n * USD,
    expiryEpoch: EPOCH + 200n,
    totalAssets: 80_000n * USD,
    liabilities: 10_000n * USD,
    relationshipStartEpoch: EPOCH - 400n,
    issuanceEpoch: EPOCH - 1n,
    riskFlags: 7n,
    ...over,
  };
  const ref = `p-${Math.random().toString(36).slice(2)}`;
  const init = await createBorrowerCommitmentPayload(ref);
  const { envelope } = await issueOrRenewCredential(join(dir, `${ref}.json`), ISSUER, {
    ...init.issuerRequest,
    income: a.income.toString(),
    monthlyDebt: a.monthlyDebt.toString(),
    assets: a.assets.toString(),
    allowance: a.allowance.toString(),
    expiryEpoch: a.expiryEpoch.toString(),
    ownerAddress: BORROWER,
    v3: {
      totalAssets: a.totalAssets.toString(),
      liabilities: a.liabilities.toString(),
      relationshipStartEpoch: a.relationshipStartEpoch.toString(),
      issuanceEpoch: a.issuanceEpoch.toString(),
      riskFlags: a.riskFlags.toString(),
    },
  });
  return recombineEnvelopeWithSecret(envelope, init.localSecret.subjectSecretHex);
}

function params(cred: LocalBorrowerCredential, over: Partial<BuildWitnessV3Params> = {}): BuildWitnessV3Params {
  return {
    credential: cred,
    creditDomain,
    borrowerAddress: BORROWER,
    marketAddress: MARKET,
    tierId: 0n,
    policyVersion: 1n,
    terms: TIERS[0].terms,
    principal: 1_000n * 10_000_000n,
    requestUsd: 1_100n * USD,
    priorRiskUsd: 0n,
    duration: 30n * DAY,
    quoteExpiry: EPOCH * DAY + 4_200n,
    nonce: 77n,
    epoch: EPOCH,
    historyVersion: 0n,
    ...over,
  };
}

async function witnessOk(input: Input): Promise<boolean> {
  const wtns = { type: "mem" } as unknown as Uint8Array;
  try {
    await (snarkjs.wtns as unknown as { calculate: (i: Input, w: string, o: unknown) => Promise<void> }).calculate(
      input,
      WASM,
      wtns
    );
    return true;
  } catch {
    return false;
  }
}

async function ok(p: BuildWitnessV3Params): Promise<boolean> {
  return witnessOk(await buildCreditAuthV3Witness(p));
}

let base: LocalBorrowerCredential;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "zekcap-v3-circuit-"));
  creditDomain = await computeCreditDomain("Test SDF Network ; September 2015", seedC("zekcap:controller:v1:testnet"));
  base = await passport();
}, 120_000);

afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("CreditAuthorizationV3", () => {
  it("proves, verifies, and rejects every mutated public signal", async () => {
    const r = await proveWitnessV3(await buildCreditAuthV3Witness(params(base)), {
      wasm: WASM,
      zkey: ZKEY,
      vkey: VKEY,
      singleThread: true,
    });
    expect(r.publicSignals).toHaveLength(18);
    const g = snarkjs.groth16 as unknown as { verify: (v: unknown, s: string[], p: unknown) => Promise<boolean> };
    for (let i = 0; i < 18; i++) {
      const m = [...r.publicSignals];
      m[i] = ((BigInt(m[i]) + 1n) % BN254_R).toString();
      expect(await g.verify(VKEY, m, r.proof), `signal ${i}`).toBe(false);
    }
  }, 120_000);

  it("DTI boundary: exact cap passes, one micro over fails", async () => {
    // Quartz cap 5000 bps: debt = income / 2.
    expect(await ok(params(await passport({ monthlyDebt: 4_000n * USD })))).toBe(true);
    expect(await ok(params(await passport({ monthlyDebt: 4_000n * USD + 1n })))).toBe(false);
  }, 120_000);

  it("liquid assets, net assets and income floors", async () => {
    const t = TIERS[1].terms; // Onyx: income 750, liquid 1000, net 250
    const onyx = (c: LocalBorrowerCredential) => params(c, { tierId: 1n, terms: t });
    expect(await ok(onyx(await passport({ income: 750n * USD, monthlyDebt: 0n })))).toBe(true);
    expect(await ok(onyx(await passport({ income: 750n * USD - 1n, monthlyDebt: 0n })))).toBe(false);
    expect(await ok(onyx(await passport({ assets: 1_000n * USD - 1n })))).toBe(false);
    expect(await ok(onyx(await passport({ totalAssets: 10_250n * USD })))).toBe(true);
    expect(await ok(onyx(await passport({ totalAssets: 10_250n * USD - 1n })))).toBe(false);
  }, 120_000);

  it("credential window and relationship age", async () => {
    const t = TIERS[2].terms; // Sapphire: 30 days, flags identity + income
    const s = (c: LocalBorrowerCredential) => params(c, { tierId: 2n, terms: t });
    expect(await ok(s(await passport({ relationshipStartEpoch: EPOCH - 30n })))).toBe(true);
    expect(await ok(s(await passport({ relationshipStartEpoch: EPOCH - 29n, issuanceEpoch: EPOCH - 29n })))).toBe(false);
    expect(await ok(params(base, { epoch: EPOCH + 201n }))).toBe(false); // expired
    expect(await ok(params(base, { epoch: EPOCH - 2n }))).toBe(false); // before issuance
  }, 120_000);

  it("risk flags must cover the tier requirement", async () => {
    const t = TIERS[3].terms; // Emerald needs 7
    const e = (c: LocalBorrowerCredential) =>
      params(c, { tierId: 3n, terms: t, requestUsd: 1_000n * USD, duration: 90n * DAY });
    expect(await ok(e(base))).toBe(true);
    expect(await ok(e(await passport({ riskFlags: 3n })))).toBe(false);
    expect(await ok(e(await passport({ riskFlags: 0xffn })))).toBe(true);
  }, 120_000);

  it("allowance, risk ratio and duration window", async () => {
    expect(await ok(params(base, { requestUsd: 6_000n * USD, priorRiskUsd: 4_000n * USD }))).toBe(true);
    expect(await ok(params(base, { requestUsd: 6_000n * USD, priorRiskUsd: 4_000n * USD + 1n }))).toBe(false);
    // Liquid 1000 at Quartz 2x: committed max 2000.
    const thin = await passport({ assets: 1_000n * USD });
    expect(await ok(params(thin, { requestUsd: 2_000n * USD }))).toBe(true);
    expect(await ok(params(thin, { requestUsd: 2_000n * USD + 1n }))).toBe(false);
    expect(await ok(params(base, { duration: 7n * DAY - 1n }))).toBe(false);
    expect(await ok(params(base, { duration: 180n * DAY + 1n }))).toBe(false);
    expect(await ok(params(base, { requestUsd: 0n }))).toBe(false);
  }, 120_000);

  it("ability to repay applies only with a haircut", async () => {
    const d = TIERS[4].terms; // Diamond: haircut 7000
    // Disposable 7040/month, 30 days: 7040 * 0.7 = 4928 USD.
    const dia = (req: bigint) =>
      params(base, { tierId: 4n, terms: d, requestUsd: req, duration: 30n * DAY });
    const attrs: PassportV3Attributes = {
      income: 8_000n * USD, monthlyDebt: 960n * USD, liquidAssets: 50_000n * USD, totalAssets: 80_000n * USD,
      liabilities: 10_000n * USD, allowance: 10_000n * USD, relationshipStartEpoch: EPOCH - 400n,
      issuanceEpoch: EPOCH - 1n, expiryEpoch: EPOCH + 200n, riskFlags: 7n,
    };
    const req = { priorRiskUsd: 0n, duration: 30n * DAY, epoch: EPOCH };
    expect(screenV3(attrs, d, { ...req, requestUsd: 4_928n * USD })).toEqual([]);
    expect(screenV3(attrs, d, { ...req, requestUsd: 4_928n * USD + 1n })).toEqual(["ability_to_repay"]);
    expect(await ok(dia(4_928n * USD))).toBe(true);
    expect(await ok(dia(4_928n * USD + 1n))).toBe(false);
    // Quartz has no haircut, the same request passes.
    expect(await ok(params(base, { requestUsd: 4_928n * USD + 1n }))).toBe(true);
  }, 120_000);

  it("rejects forged policy, domain, nullifier, schema and tier", async () => {
    const w = await buildCreditAuthV3Witness(params(base));
    expect(await witnessOk(w)).toBe(true);
    expect(await witnessOk({ ...w, apr_bps: "1" })).toBe(false);
    expect(await witnessOk({ ...w, domain: "5" })).toBe(false);
    expect(await witnessOk({ ...w, nullifier: "5" })).toBe(false);
    expect(await witnessOk({ ...w, credit_id: "5" })).toBe(false);
    expect(await witnessOk({ ...w, schema_version: "2" })).toBe(false);
    expect(await witnessOk({ ...w, owner: "0" })).toBe(false);
    expect(await witnessOk({ ...w, merkle_path_indices: [2, ...(w.merkle_path_indices as number[]).slice(1)] })).toBe(false);
    const t5 = await buildCreditAuthV3Witness(params(base, { tierId: 5n }));
    expect(await witnessOk(t5)).toBe(false);
    expect(await witnessOk({ ...w, principal: "0" })).toBe(false);
    expect(await witnessOk({ ...w, income: (1n << 64n).toString() })).toBe(false);
  }, 120_000);

  it("H03 matrix check: max_loan_usd is bound into policy_hash on-chain only (circuit does not bound request_usd <= max_loan_usd)", async () => {
    const smallCapTerms = { ...TIERS[0].terms, maxLoanUsd: 500n * USD };
    const w = await buildCreditAuthV3Witness(
      params(base, { requestUsd: 1_500n * USD, terms: smallCapTerms })
    );
    // Witness satisfies the circuit because CreditAuthorizationV3 hashes max_loan_usd into policy_hash
    // and relies on CreditControllerV3 on-chain principal_usd_ceil <= t.max_loan_usd at fresh oracle price.
    expect(await witnessOk(w)).toBe(true);
  }, 120_000);
});
