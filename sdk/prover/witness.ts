import {
  BN254_R,
  CIRCUIT_VERSION_V1_NUM,
  addressBinding,
  computeCreditId,
  computeNullifier,
  computePolicyHash,
  proofDomainFromCreditDomain,
} from "../credentials/codec.js";
import type { LocalBorrowerCredential } from "../../apps/issuer/src/roster.js";

export interface ProvingPolicyParams {
  marketAddress: string;
  version: bigint;
  minIncome: bigint;
  maxDtiBps: bigint;
  minAssets: bigint;
  collateralBps: bigint;
  aprBps: bigint;
  durationSeconds: bigint;
  maxPrincipal: bigint;
}

export interface BuildWitnessParams {
  credential: LocalBorrowerCredential;
  creditDomain: bigint;
  borrowerAddress: string;
  policy: ProvingPolicyParams;
  amount: bigint;
  nonce: bigint;
  epoch: bigint;
}

export async function buildCreditAuthV1Witness(params: BuildWitnessParams) {
  const { credential, creditDomain, borrowerAddress, policy, amount, nonce, epoch } = params;
  const env = credential.envelope;

  const marketBinding = await addressBinding(policy.marketAddress);
  const borrowerBinding = await addressBinding(borrowerAddress);
  const proofDomain = await proofDomainFromCreditDomain(creditDomain, CIRCUIT_VERSION_V1_NUM);
  const subjectSecret = BigInt("0x" + credential.subjectSecretHex);

  const policyHash = await computePolicyHash({
    marketBinding,
    version: policy.version,
    minIncome: policy.minIncome,
    maxDtiBps: policy.maxDtiBps,
    minAssets: policy.minAssets,
    collateralBps: policy.collateralBps,
    aprBps: policy.aprBps,
    durationSeconds: policy.durationSeconds,
    maxPrincipal: policy.maxPrincipal,
  });

  const creditId = await computeCreditId(subjectSecret, creditDomain);
  const nullifier = await computeNullifier({
    subjectSecret,
    domain: proofDomain,
    marketBinding,
    nonce,
    borrowerBinding,
    amount,
    policyHash,
    epoch,
  });

  if (nonce <= 0n || nonce >= BN254_R) {
    throw new Error("Invalid nonce field element");
  }

  return {
    // Public [0..11]
    root: BigInt("0x" + env.rootHex).toString(),
    credit_id: creditId.toString(),
    allowance: env.attributes.allowance,
    policy_hash: policyHash.toString(),
    amount: amount.toString(),
    market_binding: marketBinding.toString(),
    borrower_binding: borrowerBinding.toString(),
    nonce: nonce.toString(),
    nullifier: nullifier.toString(),
    epoch: epoch.toString(),
    domain: proofDomain.toString(),
    owner: BigInt("0x" + env.owner.bindingHex).toString(),

    // Private witness
    subject_secret: subjectSecret.toString(),
    salt: BigInt("0x" + env.saltHex).toString(),
    income: env.attributes.income,
    monthly_debt: env.attributes.monthlyDebt,
    assets: env.attributes.assets,
    allowance_witness: env.attributes.allowance,
    expiry_epoch: env.attributes.expiryEpoch,
    schema_version: env.schemaVersion,
    merkle_siblings: env.merkle.siblingsHex.map((s) => BigInt("0x" + s).toString()),
    merkle_path_indices: env.merkle.pathIndices,
    credit_domain: creditDomain.toString(),
    policy_version: policy.version.toString(),
    min_income: policy.minIncome.toString(),
    max_dti_bps: policy.maxDtiBps.toString(),
    min_assets: policy.minAssets.toString(),
    collateral_bps: policy.collateralBps.toString(),
    apr_bps: policy.aprBps.toString(),
    duration_seconds: policy.durationSeconds.toString(),
    max_principal: policy.maxPrincipal.toString(),
  };
}
