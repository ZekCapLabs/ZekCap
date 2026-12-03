#![no_std]

pub mod encoding;

pub use encoding::{
    address_binding, bn254_fr_modulus_u256, credit_domain, empty_leaf, sha256_to_fr,
    CIRCUIT_VERSION_V1_NUM, CIRCUIT_VERSION_V3_NUM, MAX_BPS, MAX_COLLATERAL_BPS, SCHEMA_VERSION,
    TAG_CREDIT, TAG_LEAF_1, TAG_LEAF_2, TAG_LEAF_FINAL, TAG_NULL_1, TAG_NULL_2, TAG_NULL_FINAL,
    TAG_POLICY_1, TAG_POLICY_2, TAG_POLICY_3, TAG_POLICY_FINAL, TAG_PROOF_DOMAIN, TAG_SECRET,
};
#[cfg(feature = "poseidon")]
pub use encoding::{
    compute_credit_id, compute_leaf, compute_merkle_node, compute_nullifier, compute_policy_hash,
    compute_secret_commitment, compute_tier_policy_hash, proof_domain,
    proof_domain_from_credit_domain,
};
