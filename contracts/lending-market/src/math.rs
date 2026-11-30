use zekcap_fixed_point::{
    checked_add_nonneg, compute_collateral_ceil, compute_deposit_shares_floor,
    compute_interest_ceil, compute_withdraw_amount_floor,
};
use zekcap_protocol_types::ZekCapError;

/// Pool NAV strictly ignores locked collateral, unearned interest, and unsolicited token donations.
#[inline]
pub fn pool_nav(
    available_liquidity: i128,
    outstanding_principal: i128,
) -> Result<i128, ZekCapError> {
    checked_add_nonneg(available_liquidity, outstanding_principal)
}

pub fn quote_deposit_shares(
    deposit_amount: i128,
    total_shares: i128,
    available_liquidity: i128,
    outstanding_principal: i128,
) -> Result<i128, ZekCapError> {
    if deposit_amount <= 0 {
        return Err(ZekCapError::InvalidAmount);
    }
    let nav = pool_nav(available_liquidity, outstanding_principal)?;
    if total_shares == 0 {
        if nav != 0 {
            return Err(ZekCapError::InvalidState);
        }
        return Ok(deposit_amount);
    }
    compute_deposit_shares_floor(deposit_amount, total_shares, nav)
}

pub fn quote_withdraw_amount(
    shares: i128,
    total_shares: i128,
    available_liquidity: i128,
    outstanding_principal: i128,
) -> Result<i128, ZekCapError> {
    if shares <= 0 || total_shares <= 0 || shares > total_shares {
        return Err(ZekCapError::InvalidAmount);
    }
    let nav = pool_nav(available_liquidity, outstanding_principal)?;
    compute_withdraw_amount_floor(shares, total_shares, nav)
}

pub fn quote_loan_terms(
    principal: i128,
    apr_bps: u32,
    duration_seconds: u64,
    collateral_bps: u32,
) -> Result<(i128, i128), ZekCapError> {
    let interest = compute_interest_ceil(principal, apr_bps, duration_seconds)?;
    let collateral = compute_collateral_ceil(principal, collateral_bps)?;
    Ok((interest, collateral))
}

pub fn split_default_settlement(
    collateral: i128,
    principal: i128,
    interest: i128,
) -> Result<(i128, i128), ZekCapError> {
    let total_debt = checked_add_nonneg(principal, interest)?;
    if collateral >= total_debt {
        Ok((total_debt, collateral - total_debt))
    } else {
        Ok((collateral, 0))
    }
}
