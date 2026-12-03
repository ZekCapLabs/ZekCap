// Builds the CreditAuthorizationV3 witness input. No Node or snarkjs imports: safe in the browser.
import { BN254_R, addressBinding, computeCreditId } from "../credentials/codec.js";
import { computeNullifierV3, computeTierPolicyHash, proofDomainV3, type TierTermsV3 } from "../credentials/v3.js";
import type { LocalBorrowerCredential } from "../../apps/issuer/src/roster.js";

export interface BuildWitnessV3Params {
  credential: LocalBorrowerCredential;
  creditDomain: bigint;
  borrowerAddress: string;
  marketAddress: string;
  tierId: bigint;
  policyVersion: bigint;
  terms: TierTermsV3;
  principal: bigint;
  requestUsd: bigint;
  priorRiskUsd: bigint;
  duration: bigint;
  quoteExpiry: bigint;
  nonce: bigint;
  epoch: bigint;
  historyVersion: bigint;
}

function attr(c: LocalBorrowerCredential, k: string): bigint {
  const v = (c.envelope.attributes as unknown as Record<string, string | undefined>)[k];
  if (v === undefined) throw new Error(`Passport is not schema 3: missing ${k}. Reissue it.`);
  return BigInt(v);
}

export async function buildCreditAuthV3Witness(p: BuildWitnessV3Params) {
  const env = p.credential.envelope;
  if (env.schemaVersion !== "3") throw new Error("CreditAuthorizationV3 needs a schema 3 passport");
  if (p.nonce <= 0n || p.nonce >= BN254_R) throw new Error("Invalid nonce field element");
  const marketBinding = await addressBinding(p.marketAddress);
  const borrowerBinding = await addressBinding(p.borrowerAddress);
  const domain = await proofDomainV3(p.creditDomain);
  const subjectSecret = BigInt("0x" + p.credential.subjectSecretHex);
  const owner = BigInt("0x" + env.owner.bindingHex);
  const allowance = attr(p.credential, "allowance");
  const policyHash = await computeTierPolicyHash({
    marketBinding,
    tierId: p.tierId,
    version: p.policyVersion,
    terms: p.terms,
  });
  const creditId = await computeCreditId(subjectSecret, p.creditDomain);
  const nullifier = await computeNullifierV3({
    subjectSecret,
    domain,
    marketBinding,
    nonce: p.nonce,
    borrowerBinding,
    principal: p.principal,
    policyHash,
    epoch: p.epoch,
    tierId: p.tierId,
    duration: p.duration,
    quoteExpiry: p.quoteExpiry,
    historyVersion: p.historyVersion,
    requestUsd: p.requestUsd,
    priorRiskUsd: p.priorRiskUsd,
    allowanceUsd: allowance,
    owner,
  });
  const t = p.terms;
  const s = (v: bigint) => v.toString();
  return {
    root: s(BigInt("0x" + env.rootHex)),
    credit_id: s(creditId),
    owner: s(owner),
    allowance_usd: s(allowance),
    policy_hash: s(policyHash),
    tier_id: s(p.tierId),
    market_binding: s(marketBinding),
    borrower_binding: s(borrowerBinding),
    principal: s(p.principal),
    request_usd: s(p.requestUsd),
    prior_risk_usd: s(p.priorRiskUsd),
    duration: s(p.duration),
    quote_expiry: s(p.quoteExpiry),
    nonce: s(p.nonce),
    nullifier: s(nullifier),
    epoch: s(p.epoch),
    domain: s(domain),
    history_version: s(p.historyVersion),

    subject_secret: s(subjectSecret),
    salt: s(BigInt("0x" + env.saltHex)),
    income: s(attr(p.credential, "income")),
    monthly_debt: s(attr(p.credential, "monthlyDebt")),
    liquid_assets: s(attr(p.credential, "liquidAssets")),
    total_assets: s(attr(p.credential, "totalAssets")),
    liabilities: s(attr(p.credential, "liabilities")),
    relationship_start_epoch: s(attr(p.credential, "relationshipStartEpoch")),
    issuance_epoch: s(attr(p.credential, "issuanceEpoch")),
    expiry_epoch: s(attr(p.credential, "expiryEpoch")),
    risk_flags: s(attr(p.credential, "riskFlags")),
    schema_version: "3",
    merkle_siblings: env.merkle.siblingsHex.map((x) => s(BigInt("0x" + x))),
    merkle_path_indices: env.merkle.pathIndices,
    credit_domain: s(p.creditDomain),

    policy_version: s(p.policyVersion),
    collateral_bps: s(t.collateralBps),
    reserve_bps: s(t.reserveBps),
    maintenance_bps: s(t.maintenanceBps),
    apr_bps: s(t.aprBps),
    guarantee_apr_bps: s(t.guaranteeAprBps),
    min_income: s(t.minIncome),
    max_dti_bps: s(t.maxDtiBps),
    min_liquid: s(t.minLiquid),
    min_net_assets: s(t.minNetAssets),
    min_relationship_days: s(t.minRelationshipDays),
    required_flags: s(t.requiredFlags),
    max_risk_ratio_bps: s(t.maxRiskRatioBps),
    haircut_bps: s(t.haircutBps),
    max_loan_usd: s(t.maxLoanUsd),
    min_duration: s(t.minDuration),
    max_duration: s(t.maxDuration),
    history_rule_version: s(t.historyRuleVersion),
    min_volume_usd: s(t.minVolumeUsd),
    min_count: s(t.minCount),
  };
}
