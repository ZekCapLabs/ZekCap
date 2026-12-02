use soroban_sdk::{contracttype, vec, BytesN, Env, Vec};

use crate::errors::ZekCapError;

/// Exact public signal count emitted by `CreditAuthorizationV1`.
pub const CREDIT_AUTH_V1_N_PUBLIC: u32 = 12;

/// BN254 scalar field order `r` in big-endian bytes:
/// r = 21888242871839275222246405745257275088548364400416034343698204186575808495617
///   = 0x30644e72e131a029b85045b68181585d2833e84879b9709143e1f593f0000001
pub const BN254_FR_MODULUS_BE: [u8; 32] = [
    0x30, 0x64, 0x4e, 0x72, 0xe1, 0x31, 0xa0, 0x29, 0xb8, 0x50, 0x45, 0xb6, 0x81, 0x81, 0x58, 0x5d,
    0x28, 0x33, 0xe8, 0x48, 0x79, 0xb9, 0x70, 0x91, 0x43, 0xe1, 0xf5, 0x93, 0xf0, 0x00, 0x00, 0x01,
];

/// Returns `true` iff the 32-byte big-endian scalar is strictly less than BN254 Fr modulus `r`.
/// Prevents `n` vs `n + r` double-encoding replay where the Soroban host silently reduces mod `r`.
#[inline]
pub fn is_canonical_bn254_fr(scalar_be: &BytesN<32>) -> bool {
    scalar_be.to_array() < BN254_FR_MODULUS_BE
}

/// Converts a bounded non-negative `i128` (`0 <= v <= u64::MAX`) into a 32-byte big-endian field scalar.
pub fn u64_i128_to_be32(env: &Env, v: i128) -> Result<BytesN<32>, ZekCapError> {
    if v < 0 || v > (u64::MAX as i128) {
        return Err(ZekCapError::InvalidEncoding);
    }
    Ok(u64_to_be32(env, v as u64))
}

/// Converts a `u64` into a 32-byte big-endian field scalar.
#[inline]
pub fn u64_to_be32(env: &Env, v: u64) -> BytesN<32> {
    let mut bytes = [0u8; 32];
    bytes[24..32].copy_from_slice(&v.to_be_bytes());
    BytesN::from_array(env, &bytes)
}

/// Groth16 proof over BN254 in Soroban uncompressed big-endian layout:
/// - `a`: G1 `be32(X) || be32(Y)` (64 bytes)
/// - `b`: G2 `be32(X_c1) || be32(X_c0) || be32(Y_c1) || be32(Y_c0)` (128 bytes, imaginary first)
/// - `c`: G1 `be32(X) || be32(Y)` (64 bytes)
#[derive(Clone, Debug, Eq, PartialEq)]
#[contracttype]
pub struct Groth16Proof {
    pub a: BytesN<64>,
    pub b: BytesN<128>,
    pub c: BytesN<64>,
}

/// Ordered 12 public signals for `CreditAuthorizationV1`:
/// `[root, credit_id, allowance, policy_hash, amount, market_binding, borrower_binding, nonce, nullifier, epoch, domain, owner]`.
/// `owner` is the main wallet binding written into the passport leaf, zero for an unbound demo passport (ADR 0003).
#[derive(Clone, Debug, Eq, PartialEq)]
#[contracttype]
pub struct PublicSignals {
    pub root: BytesN<32>,
    pub credit_id: BytesN<32>,
    pub allowance: i128,
    pub policy_hash: BytesN<32>,
    pub amount: i128,
    pub market_binding: BytesN<32>,
    pub borrower_binding: BytesN<32>,
    pub nonce: BytesN<32>,
    pub nullifier: BytesN<32>,
    pub epoch: u64,
    pub domain: BytesN<32>,
    pub owner: BytesN<32>,
}

impl PublicSignals {
    /// Checks all bytes fields are strictly `< r`, non-zero where protocol forbids zero,
    /// and integer amounts are strictly within non-negative `u64` bounds.
    pub fn validate_canonical(&self) -> Result<(), ZekCapError> {
        let field_elems = [
            &self.root,
            &self.credit_id,
            &self.policy_hash,
            &self.market_binding,
            &self.borrower_binding,
            &self.nonce,
            &self.nullifier,
            &self.domain,
            &self.owner,
        ];
        for f in field_elems {
            if !is_canonical_bn254_fr(f) {
                return Err(ZekCapError::InvalidEncoding);
            }
        }
        if self.allowance < 0 || self.allowance > (u64::MAX as i128) {
            return Err(ZekCapError::InvalidEncoding);
        }
        if self.amount <= 0 || self.amount > (u64::MAX as i128) {
            return Err(ZekCapError::InvalidAmount);
        }
        Ok(())
    }

    /// Serializes into the exact 12-element ordered vector expected by `zk-verifier`.
    pub fn to_raw_signals(&self, env: &Env) -> Result<Vec<BytesN<32>>, ZekCapError> {
        self.validate_canonical()?;
        let allowance_be = u64_i128_to_be32(env, self.allowance)?;
        let amount_be = u64_i128_to_be32(env, self.amount)?;
        let epoch_be = u64_to_be32(env, self.epoch);
        Ok(vec![
            env,
            self.root.clone(),
            self.credit_id.clone(),
            allowance_be,
            self.policy_hash.clone(),
            amount_be,
            self.market_binding.clone(),
            self.borrower_binding.clone(),
            self.nonce.clone(),
            self.nullifier.clone(),
            epoch_be,
            self.domain.clone(),
            self.owner.clone(),
        ])
    }
}
