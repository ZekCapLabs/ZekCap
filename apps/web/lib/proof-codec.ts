import {
  BN254_FP,
  BN254_R,
  CIRCUIT_VERSION_V1_NUM,
  MERKLE_DEPTH,
  SCHEMA_VERSION,
  UNBOUND_OWNER,
  N_PUBLIC_SIGNALS,
  addressBinding,
  computeCreditId,
  computeEmptyLeaf,
  computeLeaf,
  computeMerkleNode,
  computeNullifier,
  computePolicyHash,
  computeSecretCommitment,
  encodePublicSignalsArray,
  encodeSnarkjsProofToHex,
  hex32FromScalar,
  hexToBytes,
  proofDomainFromCreditDomain,
  scalarFromHex,
  type SnarkjsProofJson,
} from "../../../sdk/credentials/codec";

export {
  BN254_FP,
  BN254_R,
  CIRCUIT_VERSION_V1_NUM,
  MERKLE_DEPTH,
  SCHEMA_VERSION,
  UNBOUND_OWNER,
  N_PUBLIC_SIGNALS,
  addressBinding,
  computeCreditId,
  computeEmptyLeaf,
  computeLeaf,
  computeMerkleNode,
  computeNullifier,
  computePolicyHash,
  computeSecretCommitment,
  encodePublicSignalsArray,
  encodeSnarkjsProofToHex,
  hex32FromScalar,
  hexToBytes,
  proofDomainFromCreditDomain,
  scalarFromHex,
};

export function toSorobanProofAndSignals(
  proof: SnarkjsProofJson,
  publicSignals: readonly string[]
) {
  const sorobanProof = encodeSnarkjsProofToHex(proof);
  const signalsHex = encodePublicSignalsArray(publicSignals);

  return {
    proof: {
      a: hexToBytes(sorobanProof.a),
      b: hexToBytes(sorobanProof.b),
      c: hexToBytes(sorobanProof.c),
    },
    signals: {
      root: hexToBytes(signalsHex[0]),
      credit_id: hexToBytes(signalsHex[1]),
      allowance: BigInt(publicSignals[2]),
      policy_hash: hexToBytes(signalsHex[3]),
      amount: BigInt(publicSignals[4]),
      market_binding: hexToBytes(signalsHex[5]),
      borrower_binding: hexToBytes(signalsHex[6]),
      nonce: hexToBytes(signalsHex[7]),
      nullifier: hexToBytes(signalsHex[8]),
      epoch: BigInt(publicSignals[9]),
      domain: hexToBytes(signalsHex[10]),
      owner: hexToBytes(signalsHex[11]),
    },
    rawSignals: signalsHex.map((h) => hexToBytes(h)),
    signalsHex,
    sorobanProofHex: sorobanProof,
  };
}
