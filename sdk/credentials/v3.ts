// CreditAuthorizationV3 encoding (ADR 0005). Mirrors circuits/v3/components.circom and
// crates/zekcap-sdk compute_tier_policy_hash; every Poseidon call has at most 5 inputs.
import { assertCanonicalScalar, poseidonHash, proofDomainFromCreditDomain } from "./codec.js";

export const SCHEMA_VERSION_V3 = 3n;
export const CIRCUIT_VERSION_V3_NUM = 3n;
export const N_PUBLIC_SIGNALS_V3 = 18;
export const CREDIT_AUTH_V3_CIRCUIT_VERSION = "CreditAuthorizationV3";

export const TAG_LEAF_V3 = [30n, 31n, 32n] as const;
export const TAG_LEAF_V3_META = 34n;
export const TAG_LEAF_V3_FINAL = 35n;
export const TAG_TIER_POLICY = [20n, 21n, 22n, 23n, 24n, 25n] as const;
export const TAG_TIER_POLICY_FINAL = 26n;
export const TAG_NULL_V3 = [40n, 41n, 42n, 43n] as const;
export const TAG_NULL_V3_FINAL = 44n;

export const RISK_FLAG_IDENTITY = 1n;
export const RISK_FLAG_INCOME_VERIFIED = 2n;
export const RISK_FLAG_NO_DELINQUENCY = 4n;

export const PUBLIC_SIGNAL_NAMES_V3 = [
  "root",
  "credit_id",
  "owner",
  "allowance_usd",
  "policy_hash",
  "tier_id",
  "market_binding",
  "borrower_binding",
  "principal",
  "request_usd",
  "prior_risk_usd",
  "duration",
  "quote_expiry",
  "nonce",
  "nullifier",
  "epoch",
  "domain",
  "history_version",
] as const;

/** Schema 3 passport attributes. Money is USD micros (10^6), epochs are UTC days. */
export interface PassportV3Attributes {
  income: bigint;
  monthlyDebt: bigint;
  liquidAssets: bigint;
  totalAssets: bigint;
  liabilities: bigint;
  allowance: bigint;
  relationshipStartEpoch: bigint;
  issuanceEpoch: bigint;
  expiryEpoch: bigint;
  riskFlags: bigint;
}

export interface LeafV3Input extends PassportV3Attributes {
  secretCommitment: bigint;
  salt: bigint;
  owner: bigint;
}

export async function computeLeafV3(i: LeafV3Input): Promise<bigint> {
  const l1 = await poseidonHash([TAG_LEAF_V3[0], i.secretCommitment, i.salt, i.income, i.monthlyDebt]);
  const l2 = await poseidonHash([TAG_LEAF_V3[1], i.liquidAssets, i.totalAssets, i.liabilities, i.allowance]);
  const l3 = await poseidonHash([
    TAG_LEAF_V3[2],
    i.relationshipStartEpoch,
    i.issuanceEpoch,
    i.expiryEpoch,
    i.riskFlags,
  ]);
  const l4 = await poseidonHash([TAG_LEAF_V3_META, SCHEMA_VERSION_V3, assertCanonicalScalar(i.owner, "owner")]);
  return poseidonHash([TAG_LEAF_V3_FINAL, l1, l2, l3, l4]);
}

/** Field names follow the on-chain `TierTerms` struct, camelCased. */
export interface TierTermsV3 {
  collateralBps: bigint;
  reserveBps: bigint;
  maintenanceBps: bigint;
  aprBps: bigint;
  guaranteeAprBps: bigint;
  minIncome: bigint;
  maxDtiBps: bigint;
  minLiquid: bigint;
  minNetAssets: bigint;
  minRelationshipDays: bigint;
  requiredFlags: bigint;
  maxRiskRatioBps: bigint;
  haircutBps: bigint;
  maxLoanUsd: bigint;
  minDuration: bigint;
  maxDuration: bigint;
  minVolumeUsd: bigint;
  minCount: bigint;
  historyRuleVersion: bigint;
}

export interface TierPolicyV3 {
  marketBinding: bigint;
  tierId: bigint;
  version: bigint;
  terms: TierTermsV3;
}

export async function computeTierPolicyHash(p: TierPolicyV3): Promise<bigint> {
  const t = p.terms;
  const h1 = await poseidonHash([TAG_TIER_POLICY[0], p.marketBinding, p.tierId, p.version, t.collateralBps]);
  const h2 = await poseidonHash([TAG_TIER_POLICY[1], t.reserveBps, t.maintenanceBps, t.aprBps, t.guaranteeAprBps]);
  const h3 = await poseidonHash([TAG_TIER_POLICY[2], t.minIncome, t.maxDtiBps, t.minLiquid, t.minNetAssets]);
  const h4 = await poseidonHash([
    TAG_TIER_POLICY[3],
    t.minRelationshipDays,
    t.requiredFlags,
    t.maxRiskRatioBps,
    t.haircutBps,
  ]);
  const h5 = await poseidonHash([
    TAG_TIER_POLICY[4],
    t.maxLoanUsd,
    t.minDuration,
    t.maxDuration,
    t.historyRuleVersion,
  ]);
  const h6 = await poseidonHash([TAG_TIER_POLICY[5], t.minVolumeUsd, t.minCount, h1, h2]);
  return poseidonHash([TAG_TIER_POLICY_FINAL, h3, h4, h5, h6]);
}

export interface NullifierV3Input {
  subjectSecret: bigint;
  domain: bigint;
  marketBinding: bigint;
  nonce: bigint;
  borrowerBinding: bigint;
  principal: bigint;
  policyHash: bigint;
  epoch: bigint;
  tierId: bigint;
  duration: bigint;
  quoteExpiry: bigint;
  historyVersion: bigint;
  requestUsd: bigint;
  priorRiskUsd: bigint;
  allowanceUsd: bigint;
  owner: bigint;
}

export async function computeNullifierV3(i: NullifierV3Input): Promise<bigint> {
  const n1 = await poseidonHash([TAG_NULL_V3[0], i.subjectSecret, i.domain, i.marketBinding, i.nonce]);
  const n2 = await poseidonHash([TAG_NULL_V3[1], i.borrowerBinding, i.principal, i.policyHash, i.epoch]);
  const n3 = await poseidonHash([TAG_NULL_V3[2], i.tierId, i.duration, i.quoteExpiry, i.historyVersion]);
  const n4 = await poseidonHash([TAG_NULL_V3[3], i.requestUsd, i.priorRiskUsd, i.allowanceUsd, i.owner]);
  return poseidonHash([TAG_NULL_V3_FINAL, n1, n2, n3, n4]);
}

export async function proofDomainV3(creditDomain: bigint): Promise<bigint> {
  return proofDomainFromCreditDomain(creditDomain, CIRCUIT_VERSION_V3_NUM);
}

/** The spec 6.2 screen in plain integers, for UI hints and pre-proof checks. Circuit is authoritative. */
export function screenV3(
  a: PassportV3Attributes,
  t: TierTermsV3,
  req: { requestUsd: bigint; priorRiskUsd: bigint; duration: bigint; epoch: bigint }
): string[] {
  const fails: string[] = [];
  const committed = req.requestUsd + req.priorRiskUsd;
  if (a.income <= 0n || a.income < t.minIncome) fails.push("income");
  if (a.monthlyDebt > a.income || a.monthlyDebt * 10000n > a.income * t.maxDtiBps) fails.push("dti");
  if (a.liquidAssets < t.minLiquid) fails.push("liquid_assets");
  if (a.liabilities + t.minNetAssets > a.totalAssets) fails.push("net_assets");
  if (a.relationshipStartEpoch > a.issuanceEpoch) fails.push("relationship_start");
  if (a.issuanceEpoch > req.epoch) fails.push("issuance");
  if (req.epoch > a.expiryEpoch) fails.push("expired");
  if (a.relationshipStartEpoch + t.minRelationshipDays > req.epoch) fails.push("relationship_age");
  if ((a.riskFlags & t.requiredFlags) !== t.requiredFlags) fails.push("risk_flags");
  if (req.requestUsd <= 0n || committed > a.allowance) fails.push("allowance");
  if (committed * 10000n > a.liquidAssets * t.maxRiskRatioBps) fails.push("risk_ratio");
  if (req.duration < t.minDuration || req.duration > t.maxDuration) fails.push("duration");
  if (
    t.haircutBps > 0n &&
    committed * 2592000n * 10000n > (a.income - a.monthlyDebt) * req.duration * t.haircutBps
  ) {
    fails.push("ability_to_repay");
  }
  return fails;
}
