use soroban_sdk::{Address, BytesN, Env};
use zekcap_fixed_point::{compute_collateral_ceil, compute_interest_ceil, MAX_DURATION_SECONDS};
use zekcap_protocol_types::{PolicyTerms, ZekCapError};
use zekcap_sdk::{address_binding, compute_policy_hash, MAX_BPS, MAX_COLLATERAL_BPS};

use crate::storage;

pub fn require_admin(env: &Env) -> Result<Address, ZekCapError> {
    let admin = storage::get_admin(env)?;
    admin.require_auth();
    Ok(admin)
}

/// Requires the registered `MarketOwner(market)` if present, otherwise protocol `admin`.
pub fn require_market_authority(env: &Env, market: &Address) -> Result<Address, ZekCapError> {
    if let Some(owner) = storage::get_market_owner(env, market) {
        owner.require_auth();
        return Ok(owner);
    }
    require_admin(env)
}

/// Validates term bounds and ensures collateral covers `principal + interest` at `max_principal`,
/// then returns the canonical 2-layer Poseidon `policy_hash`.
pub fn validate_and_hash_terms(
    env: &Env,
    market: &Address,
    version: u32,
    terms: &PolicyTerms,
) -> Result<BytesN<32>, ZekCapError> {
    if version == 0
        || terms.min_income <= 0
        || terms.min_assets < 0
        || terms.max_principal <= 0
        || terms.duration_seconds == 0
        || terms.duration_seconds > MAX_DURATION_SECONDS
        || terms.max_dti_bps > MAX_BPS
        || terms.apr_bps > MAX_BPS
        || terms.collateral_bps < 10_000
        || terms.collateral_bps > MAX_COLLATERAL_BPS
    {
        return Err(ZekCapError::InvalidTerms);
    }

    // Ensure non-negative u64 upper bounds matching CreditAuthorizationV1 Num2Bits(64)
    let u64_max = u64::MAX as i128;
    if terms.min_income > u64_max || terms.min_assets > u64_max || terms.max_principal > u64_max {
        return Err(ZekCapError::InvalidTerms);
    }

    // Same-asset demo safety rule: collateral >= principal + interest at worst-case max_principal
    let max_interest =
        compute_interest_ceil(terms.max_principal, terms.apr_bps, terms.duration_seconds)?;
    let max_collateral = compute_collateral_ceil(terms.max_principal, terms.collateral_bps)?;
    let max_debt = terms
        .max_principal
        .checked_add(max_interest)
        .ok_or(ZekCapError::Overflow)?;
    if max_collateral < max_debt {
        return Err(ZekCapError::InvalidTerms);
    }

    let market_binding = address_binding(env, market);
    compute_policy_hash(env, &market_binding, version, terms)
}
