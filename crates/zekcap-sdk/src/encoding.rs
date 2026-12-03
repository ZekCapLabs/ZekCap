use soroban_sdk::{xdr::ToXdr, Address, Bytes, BytesN, Env, U256};
use zekcap_protocol_types::{is_canonical_bn254_fr, ZekCapError, BN254_FR_MODULUS_BE};

pub const TAG_SECRET: u32 = 1;
pub const TAG_LEAF_1: u32 = 2;
pub const TAG_LEAF_2: u32 = 3;
pub const TAG_LEAF_FINAL: u32 = 4;
pub const TAG_CREDIT: u32 = 5;
pub const TAG_NULL_1: u32 = 6;
pub const TAG_NULL_2: u32 = 7;
pub const TAG_NULL_FINAL: u32 = 8;
pub const TAG_POLICY_1: u32 = 9;
pub const TAG_POLICY_2: u32 = 10;
pub const TAG_POLICY_3: u32 = 11;
pub const TAG_POLICY_FINAL: u32 = 12;
pub const TAG_PROOF_DOMAIN: u32 = 13;
/// Leaf schema 2 adds the owner wallet binding (ADR 0003).
pub const SCHEMA_VERSION: u32 = 2;
pub const CIRCUIT_VERSION_V1_NUM: u32 = 1;
/// `CreditAuthorizationV3` (ADR 0005). Gives V3 its own proof domain under the same credit domain.
pub const CIRCUIT_VERSION_V3_NUM: u32 = 3;
pub const TAG_TIER_POLICY_1: u32 = 20;
pub const TAG_TIER_POLICY_2: u32 = 21;
pub const TAG_TIER_POLICY_3: u32 = 22;
pub const TAG_TIER_POLICY_4: u32 = 23;
pub const TAG_TIER_POLICY_5: u32 = 24;
pub const TAG_TIER_POLICY_6: u32 = 25;
pub const TAG_TIER_POLICY_FINAL: u32 = 26;

pub const MAX_BPS: u32 = 10_000;
pub const MAX_COLLATERAL_BPS: u32 = 30_000;

/// Returns the BN254 Fr scalar field modulus `r` as a Soroban `U256`.
#[inline]
pub fn bn254_fr_modulus_u256(env: &Env) -> U256 {
    let mod_bytes = Bytes::from_slice(env, &BN254_FR_MODULUS_BE);
    U256::from_be_bytes(env, &mod_bytes)
}

/// Converts a canonical 32-byte big-endian BN254 scalar into `U256`, failing if `>= r`.
pub fn canonical_bytes_to_u256(env: &Env, scalar_be: &BytesN<32>) -> Result<U256, ZekCapError> {
    if !is_canonical_bn254_fr(scalar_be) {
        return Err(ZekCapError::InvalidEncoding);
    }
    Ok(U256::from_be_bytes(env, scalar_be.as_ref()))
}

/// Converts a `U256` already `< r` back into big-endian `BytesN<32>`.
pub fn u256_to_canonical_bytes(_env: &Env, val: &U256) -> Result<BytesN<32>, ZekCapError> {
    let b: BytesN<32> = val
        .to_be_bytes()
        .try_into()
        .map_err(|_| ZekCapError::InvalidEncoding)?;
    if !is_canonical_bn254_fr(&b) {
        return Err(ZekCapError::InvalidEncoding);
    }
    Ok(b)
}

/// Converts a bounded non-negative `i128` (`0 <= v <= u64::MAX`) into `U256`.
#[inline]
pub fn bounded_i128_to_u256(env: &Env, v: i128) -> Result<U256, ZekCapError> {
    if v < 0 || v > (u64::MAX as i128) {
        return Err(ZekCapError::InvalidEncoding);
    }
    Ok(u64_to_u256(env, v as u64))
}

/// Converts a `u64` into `U256` cleanly without host errors.
#[inline]
pub fn u64_to_u256(env: &Env, v: u64) -> U256 {
    U256::from_parts(env, 0, 0, 0, v)
}

/// Computes `SHA-256(data) mod r` as a canonical 32-byte big-endian field element.
pub fn sha256_to_fr(env: &Env, data: &Bytes) -> BytesN<32> {
    let digest = env.crypto().sha256(data);
    let as_u256 = U256::from_be_bytes(env, digest.to_bytes().as_ref());
    let reduced = as_u256.rem_euclid(&bn254_fr_modulus_u256(env));
    reduced
        .to_be_bytes()
        .try_into()
        .expect("U256::to_be_bytes is always 32 bytes")
}

/// Canonical Soroban `Address` binding: `SHA-256(ScVal::Address(addr).to_xdr()) mod r`.
pub fn address_binding(env: &Env, addr: &Address) -> BytesN<32> {
    let xdr_bytes = addr.to_xdr(env);
    sha256_to_fr(env, &xdr_bytes)
}

/// Stable `credit_domain` binding network passphrase + `CreditController` address.
/// Distinct from `proof_domain` and preserved across V1 -> V2 circuit upgrades.
pub fn credit_domain(env: &Env, network_passphrase: &[u8], controller: &Address) -> BytesN<32> {
    let mut preimage = Bytes::from_slice(env, b"ZEKCAP:CREDIT:V1:");
    preimage.extend_from_slice(network_passphrase);
    preimage.extend_from_slice(b":");
    preimage.append(&controller.to_xdr(env));
    sha256_to_fr(env, &preimage)
}

/// Empty Merkle leaf constant: `SHA-256("ZEKCAP:EMPTY_LEAF_V1") mod r`.
pub fn empty_leaf(env: &Env) -> BytesN<32> {
    let data = Bytes::from_slice(env, b"ZEKCAP:EMPTY_LEAF_V1");
    sha256_to_fr(env, &data)
}

#[cfg(feature = "poseidon")]
mod poseidon_ops {
    use super::*;
    use soroban_poseidon::poseidon_hash;
    use soroban_sdk::{crypto::bn254::Bn254Fr, vec};
    use zekcap_protocol_types::PolicyTerms;

    /// Versioned `proof_domain` derived inside ZK via `Poseidon3(TAG_PROOF_DOMAIN, circuit_version, credit_domain)`
    /// so `credit_domain` is cryptographically constrained by public signal `domain` (`index 10`) without a 12th public signal.
    pub fn proof_domain_from_credit_domain(
        env: &Env,
        credit_dom: &BytesN<32>,
        circuit_version_num: u32,
    ) -> Result<BytesN<32>, ZekCapError> {
        let cd = canonical_bytes_to_u256(env, credit_dom)?;
        let out = poseidon3(
            env,
            &U256::from_u32(env, TAG_PROOF_DOMAIN),
            &U256::from_u32(env, circuit_version_num),
            &cd,
        )?;
        u256_to_canonical_bytes(env, &out)
    }

    /// Convenience helper computing `proof_domain` directly from network passphrase + `CreditController`.
    pub fn proof_domain(
        env: &Env,
        circuit_version_num: u32,
        network_passphrase: &[u8],
        controller: &Address,
    ) -> BytesN<32> {
        let cd = credit_domain(env, network_passphrase, controller);
        proof_domain_from_credit_domain(env, &cd, circuit_version_num)
            .expect("credit_domain output is strictly canonical")
    }

    fn poseidon2(env: &Env, a: &U256, b: &U256) -> Result<U256, ZekCapError> {
        let inputs = vec![env, a.clone(), b.clone()];
        Ok(poseidon_hash::<3, Bn254Fr>(env, &inputs))
    }

    fn poseidon3(env: &Env, a: &U256, b: &U256, c: &U256) -> Result<U256, ZekCapError> {
        let inputs = vec![env, a.clone(), b.clone(), c.clone()];
        Ok(poseidon_hash::<4, Bn254Fr>(env, &inputs))
    }

    fn poseidon4(env: &Env, a: &U256, b: &U256, c: &U256, d: &U256) -> Result<U256, ZekCapError> {
        let inputs = vec![env, a.clone(), b.clone(), c.clone(), d.clone()];
        Ok(poseidon_hash::<5, Bn254Fr>(env, &inputs))
    }

    fn poseidon5(
        env: &Env,
        a: &U256,
        b: &U256,
        c: &U256,
        d: &U256,
        e: &U256,
    ) -> Result<U256, ZekCapError> {
        let inputs = vec![env, a.clone(), b.clone(), c.clone(), d.clone(), e.clone()];
        Ok(poseidon_hash::<6, Bn254Fr>(env, &inputs))
    }

    pub fn compute_secret_commitment(
        env: &Env,
        subject_secret: &BytesN<32>,
    ) -> Result<BytesN<32>, ZekCapError> {
        let s = canonical_bytes_to_u256(env, subject_secret)?;
        let tag = U256::from_u32(env, TAG_SECRET);
        let h = poseidon2(env, &tag, &s)?;
        u256_to_canonical_bytes(env, &h)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn compute_leaf(
        env: &Env,
        secret_commitment: &BytesN<32>,
        salt: &BytesN<32>,
        income: i128,
        monthly_debt: i128,
        assets: i128,
        allowance: i128,
        expiry_epoch: u64,
        schema_version: u32,
        owner: &BytesN<32>,
    ) -> Result<BytesN<32>, ZekCapError> {
        let left = poseidon5(
            env,
            &U256::from_u32(env, TAG_LEAF_1),
            &canonical_bytes_to_u256(env, secret_commitment)?,
            &canonical_bytes_to_u256(env, salt)?,
            &bounded_i128_to_u256(env, income)?,
            &bounded_i128_to_u256(env, monthly_debt)?,
        )?;
        let right = poseidon5(
            env,
            &U256::from_u32(env, TAG_LEAF_2),
            &bounded_i128_to_u256(env, assets)?,
            &bounded_i128_to_u256(env, allowance)?,
            &u64_to_u256(env, expiry_epoch),
            &U256::from_u32(env, schema_version),
        )?;
        let out = poseidon4(
            env,
            &U256::from_u32(env, TAG_LEAF_FINAL),
            &left,
            &right,
            &canonical_bytes_to_u256(env, owner)?,
        )?;
        u256_to_canonical_bytes(env, &out)
    }

    pub fn compute_merkle_node(
        env: &Env,
        left: &BytesN<32>,
        right: &BytesN<32>,
    ) -> Result<BytesN<32>, ZekCapError> {
        let l = canonical_bytes_to_u256(env, left)?;
        let r = canonical_bytes_to_u256(env, right)?;
        let out = poseidon2(env, &l, &r)?;
        u256_to_canonical_bytes(env, &out)
    }

    pub fn compute_credit_id(
        env: &Env,
        subject_secret: &BytesN<32>,
        credit_dom: &BytesN<32>,
    ) -> Result<BytesN<32>, ZekCapError> {
        let out = poseidon3(
            env,
            &U256::from_u32(env, TAG_CREDIT),
            &canonical_bytes_to_u256(env, subject_secret)?,
            &canonical_bytes_to_u256(env, credit_dom)?,
        )?;
        u256_to_canonical_bytes(env, &out)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn compute_nullifier(
        env: &Env,
        subject_secret: &BytesN<32>,
        domain: &BytesN<32>,
        market_binding: &BytesN<32>,
        nonce: &BytesN<32>,
        borrower_binding: &BytesN<32>,
        amount: i128,
        policy_hash: &BytesN<32>,
        epoch: u64,
    ) -> Result<BytesN<32>, ZekCapError> {
        let left = poseidon5(
            env,
            &U256::from_u32(env, TAG_NULL_1),
            &canonical_bytes_to_u256(env, subject_secret)?,
            &canonical_bytes_to_u256(env, domain)?,
            &canonical_bytes_to_u256(env, market_binding)?,
            &canonical_bytes_to_u256(env, nonce)?,
        )?;
        let right = poseidon5(
            env,
            &U256::from_u32(env, TAG_NULL_2),
            &canonical_bytes_to_u256(env, borrower_binding)?,
            &bounded_i128_to_u256(env, amount)?,
            &canonical_bytes_to_u256(env, policy_hash)?,
            &u64_to_u256(env, epoch),
        )?;
        let out = poseidon3(env, &U256::from_u32(env, TAG_NULL_FINAL), &left, &right)?;
        u256_to_canonical_bytes(env, &out)
    }

    /// Validates policy term bounds and computes the canonical 2-layer Poseidon `policy_hash`.
    /// V3 tier policy hash over every term (ADR 0005). Seven chained Poseidon calls of at most five
    /// inputs, mirrored by `TierPolicyHashV3` in the circuit and by `apps/web/lib/v3/policy.ts`.
    pub fn compute_tier_policy_hash(
        env: &Env,
        market_binding: &BytesN<32>,
        tier_id: u32,
        version: u32,
        t: &zekcap_protocol_types::v3::TierTerms,
    ) -> Result<BytesN<32>, ZekCapError> {
        let n = |v: i128| bounded_i128_to_u256(env, v);
        let u = |v: u32| U256::from_u32(env, v);
        let h1 = poseidon5(
            env,
            &u(TAG_TIER_POLICY_1),
            &canonical_bytes_to_u256(env, market_binding)?,
            &u(tier_id),
            &u(version),
            &u(t.collateral_bps),
        )?;
        let h2 = poseidon5(
            env,
            &u(TAG_TIER_POLICY_2),
            &u(t.reserve_bps),
            &u(t.maintenance_bps),
            &u(t.apr_bps),
            &u(t.guarantee_apr_bps),
        )?;
        let h3 = poseidon5(
            env,
            &u(TAG_TIER_POLICY_3),
            &n(t.min_income)?,
            &u(t.max_dti_bps),
            &n(t.min_liquid)?,
            &n(t.min_net_assets)?,
        )?;
        let h4 = poseidon5(
            env,
            &u(TAG_TIER_POLICY_4),
            &u64_to_u256(env, t.min_relationship_days),
            &u(t.required_flags),
            &u(t.max_risk_ratio_bps),
            &u(t.haircut_bps),
        )?;
        let h5 = poseidon5(
            env,
            &u(TAG_TIER_POLICY_5),
            &n(t.max_loan_usd)?,
            &u64_to_u256(env, t.min_duration),
            &u64_to_u256(env, t.max_duration),
            &u(t.history_rule_version),
        )?;
        let h6 = poseidon5(
            env,
            &u(TAG_TIER_POLICY_6),
            &n(t.min_volume_usd)?,
            &u(t.min_count),
            &h1,
            &h2,
        )?;
        let out = poseidon5(env, &u(TAG_TIER_POLICY_FINAL), &h3, &h4, &h5, &h6)?;
        u256_to_canonical_bytes(env, &out)
    }

    pub fn compute_policy_hash(
        env: &Env,
        market_binding: &BytesN<32>,
        version: u32,
        terms: &PolicyTerms,
    ) -> Result<BytesN<32>, ZekCapError> {
        if version == 0
            || terms.min_income <= 0
            || terms.min_assets < 0
            || terms.max_principal <= 0
            || terms.duration_seconds == 0
            || terms.max_dti_bps > MAX_BPS
            || terms.apr_bps > MAX_BPS
            || terms.collateral_bps > MAX_COLLATERAL_BPS
        {
            return Err(ZekCapError::InvalidTerms);
        }

        let p_a = poseidon4(
            env,
            &U256::from_u32(env, TAG_POLICY_1),
            &canonical_bytes_to_u256(env, market_binding)?,
            &U256::from_u32(env, version),
            &bounded_i128_to_u256(env, terms.min_income)?,
        )?;
        let p_b = poseidon5(
            env,
            &U256::from_u32(env, TAG_POLICY_2),
            &U256::from_u32(env, terms.max_dti_bps),
            &bounded_i128_to_u256(env, terms.min_assets)?,
            &U256::from_u32(env, terms.collateral_bps),
            &U256::from_u32(env, terms.apr_bps),
        )?;
        let p_c = poseidon3(
            env,
            &U256::from_u32(env, TAG_POLICY_3),
            &u64_to_u256(env, terms.duration_seconds),
            &bounded_i128_to_u256(env, terms.max_principal)?,
        )?;
        let out = poseidon4(
            env,
            &U256::from_u32(env, TAG_POLICY_FINAL),
            &p_a,
            &p_b,
            &p_c,
        )?;
        u256_to_canonical_bytes(env, &out)
    }
}

#[cfg(feature = "poseidon")]
pub use poseidon_ops::*;
