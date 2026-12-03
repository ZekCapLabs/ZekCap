use zekcap_fixed_point::{compute_interest_ceil, mul_div_ceil, mul_div_floor};

use crate::types::MarketError;

pub const BPS: i128 = 10_000;
/// Liquidation buyers get the XLM lot 5% below the oracle value.
pub const LIQUIDATION_DISCOUNT_BPS: i128 = 500;

/// `ceil(P * p_debt * collateral_bps / (10000 * p_xlm))`. XLM and the debt token both use
/// 7 decimals and both prices share the oracle's decimals, so all scale factors cancel.
pub fn collateral_xlm(
    principal: i128,
    collateral_bps: u32,
    p_xlm: i128,
    p_debt: i128,
) -> Result<i128, MarketError> {
    if principal <= 0 || p_xlm <= 0 || p_debt <= 0 {
        return Err(MarketError::InvalidAmount);
    }
    let scaled = principal
        .checked_mul(collateral_bps as i128)
        .ok_or(MarketError::Overflow)?;
    let denom = BPS.checked_mul(p_xlm).ok_or(MarketError::Overflow)?;
    Ok(mul_div_ceil(scaled, p_debt, denom)?)
}

pub fn interest(principal: i128, apr_bps: u32, duration: u64) -> Result<i128, MarketError> {
    Ok(compute_interest_ceil(principal, apr_bps, duration)?)
}

/// `floor(locked_xlm * p_xlm * 10000 / (principal * p_debt))`.
pub fn health_bps(
    locked_xlm: i128,
    principal: i128,
    p_xlm: i128,
    p_debt: i128,
) -> Result<i128, MarketError> {
    if principal <= 0 || p_debt <= 0 {
        return Err(MarketError::InvalidAmount);
    }
    let scaled = locked_xlm.checked_mul(BPS).ok_or(MarketError::Overflow)?;
    let denom = principal.checked_mul(p_debt).ok_or(MarketError::Overflow)?;
    Ok(mul_div_floor(scaled, p_xlm, denom)?)
}

/// Debt-token price a buyer pays for the whole XLM lot:
/// `ceil(locked_xlm * p_xlm * (10000 - discount) / (10000 * p_debt))`.
pub fn liquidation_bid(locked_xlm: i128, p_xlm: i128, p_debt: i128) -> Result<i128, MarketError> {
    if locked_xlm <= 0 || p_debt <= 0 {
        return Err(MarketError::InvalidAmount);
    }
    let scaled = locked_xlm
        .checked_mul(BPS - LIQUIDATION_DISCOUNT_BPS)
        .ok_or(MarketError::Overflow)?;
    let denom = BPS.checked_mul(p_debt).ok_or(MarketError::Overflow)?;
    Ok(mul_div_ceil(scaled, p_xlm, denom)?)
}

/// Splits a sale into (paid to the pool, surplus to the borrower, principal loss).
/// The pool takes principal plus interest first.
pub fn waterfall(
    bid: i128,
    principal: i128,
    interest: i128,
) -> Result<(i128, i128, i128), MarketError> {
    let debt = principal
        .checked_add(interest)
        .ok_or(MarketError::Overflow)?;
    let to_pool = bid.min(debt);
    let surplus = bid - to_pool;
    let loss = (principal - bid).max(0);
    Ok((to_pool, surplus, loss))
}
