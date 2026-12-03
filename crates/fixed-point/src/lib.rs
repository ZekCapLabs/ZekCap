#![no_std]

use zekcap_protocol_types::ZekCapError;

pub const BPS_DENOM: i128 = 10_000;
pub const MAX_COLLATERAL_BPS: u32 = 30_000;
pub const SECONDS_PER_YEAR: i128 = 31_536_000;
pub const SECONDS_PER_EPOCH: u64 = 86_400;
pub const MAX_DURATION_SECONDS: u64 = 10 * 31_536_000;

/// Authoritative ledger epoch: `floor(timestamp / 86400)`.
#[inline]
pub fn epoch_from_timestamp(timestamp_secs: u64) -> u64 {
    timestamp_secs / SECONDS_PER_EPOCH
}

/// Checked addition for non-negative monetary `i128` values.
#[inline]
pub fn checked_add_nonneg(a: i128, b: i128) -> Result<i128, ZekCapError> {
    if a < 0 || b < 0 {
        return Err(ZekCapError::InvalidAmount);
    }
    a.checked_add(b).ok_or(ZekCapError::Overflow)
}

/// Checked subtraction enforcing `a >= b >= 0` explicitly before subtracting (SRB-TOK-01).
#[inline]
pub fn checked_sub_nonneg(
    a: i128,
    b: i128,
    err_if_insufficient: ZekCapError,
) -> Result<i128, ZekCapError> {
    if a < 0 || b < 0 {
        return Err(ZekCapError::InvalidAmount);
    }
    if a < b {
        return Err(err_if_insufficient);
    }
    a.checked_sub(b).ok_or(ZekCapError::Overflow)
}

/// Exact 256-bit unsigned multiplication `(a * b) -> (hi, lo)` without external crates.
#[inline]
fn mul_u128_wide(a: u128, b: u128) -> (u128, u128) {
    let a_lo = a as u64 as u128;
    let a_hi = a >> 64;
    let b_lo = b as u64 as u128;
    let b_hi = b >> 64;

    let p0 = a_lo * b_lo;
    let p1 = a_lo * b_hi;
    let p2 = a_hi * b_lo;
    let p3 = a_hi * b_hi;

    let mid = (p0 >> 64) + (p1 as u64 as u128) + (p2 as u64 as u128);
    let lo = (p0 & 0xFFFF_FFFF_FFFF_FFFF) | (mid << 64);
    let hi = p3 + (p1 >> 64) + (p2 >> 64) + (mid >> 64);
    (hi, lo)
}

/// Exact 256-bit by 128-bit division returning `(quotient_u128, remainder_u128)`.
/// Returns `Err(Overflow)` if `quotient > u128::MAX`.
fn div_wide_u128(hi: u128, lo: u128, d: u128) -> Result<(u128, u128), ZekCapError> {
    if d == 0 {
        return Err(ZekCapError::Overflow);
    }
    if hi >= d {
        return Err(ZekCapError::Overflow);
    }
    if hi == 0 {
        return Ok((lo / d, lo % d));
    }

    let mut q: u128 = 0;
    let mut rem: u128 = hi;
    for i in (0..128).rev() {
        let bit = (lo >> i) & 1;
        let rem_overflow = (rem >> 127) & 1;
        rem = (rem << 1) | bit;
        if rem_overflow == 1 || rem >= d {
            rem = rem.wrapping_sub(d);
            q |= 1u128 << i;
        }
    }
    Ok((q, rem))
}

/// Computes `floor(a * b / denom)` using 256-bit intermediate precision.
pub fn mul_div_floor(a: i128, b: i128, denom: i128) -> Result<i128, ZekCapError> {
    if a < 0 || b < 0 || denom <= 0 {
        return Err(ZekCapError::InvalidAmount);
    }
    let (hi, lo) = mul_u128_wide(a as u128, b as u128);
    let (q, _) = div_wide_u128(hi, lo, denom as u128)?;
    i128::try_from(q).map_err(|_| ZekCapError::Overflow)
}

/// Computes `ceil(a * b / denom)` using 256-bit intermediate precision.
pub fn mul_div_ceil(a: i128, b: i128, denom: i128) -> Result<i128, ZekCapError> {
    if a < 0 || b < 0 || denom <= 0 {
        return Err(ZekCapError::InvalidAmount);
    }
    let (hi, lo) = mul_u128_wide(a as u128, b as u128);
    let (q, rem) = div_wide_u128(hi, lo, denom as u128)?;
    let q_rounded = if rem > 0 {
        q.checked_add(1).ok_or(ZekCapError::Overflow)?
    } else {
        q
    };
    i128::try_from(q_rounded).map_err(|_| ZekCapError::Overflow)
}

/// Fixed simple interest rounded UP:
/// `ceil(principal * apr_bps * duration_seconds / (10000 * 31536000))`
pub fn compute_interest_ceil(
    principal: i128,
    apr_bps: u32,
    duration_seconds: u64,
) -> Result<i128, ZekCapError> {
    if principal <= 0 || duration_seconds == 0 {
        return Err(ZekCapError::InvalidAmount);
    }
    if apr_bps > 10_000 {
        return Err(ZekCapError::InvalidTerms);
    }
    let num_factor = (apr_bps as i128)
        .checked_mul(duration_seconds as i128)
        .ok_or(ZekCapError::Overflow)?;
    let denom = BPS_DENOM
        .checked_mul(SECONDS_PER_YEAR)
        .ok_or(ZekCapError::Overflow)?;
    mul_div_ceil(principal, num_factor, denom)
}

/// Required collateral rounded UP:
/// `ceil(principal * collateral_bps / 10000)`
pub fn compute_collateral_ceil(principal: i128, collateral_bps: u32) -> Result<i128, ZekCapError> {
    if principal <= 0 {
        return Err(ZekCapError::InvalidAmount);
    }
    if collateral_bps > MAX_COLLATERAL_BPS {
        return Err(ZekCapError::InvalidTerms);
    }
    mul_div_ceil(principal, collateral_bps as i128, BPS_DENOM)
}

/// LP share minting rounded DOWN. Rejects zero shares or non-zero NAV with zero shares.
pub fn compute_deposit_shares_floor(
    deposit: i128,
    total_shares: i128,
    nav: i128,
) -> Result<i128, ZekCapError> {
    if deposit <= 0 || total_shares < 0 || nav < 0 {
        return Err(ZekCapError::InvalidAmount);
    }
    if total_shares == 0 {
        if nav != 0 {
            return Err(ZekCapError::InvalidState);
        }
        return Ok(deposit);
    }
    if nav == 0 {
        return Err(ZekCapError::InvalidState);
    }
    let shares = mul_div_floor(deposit, total_shares, nav)?;
    if shares <= 0 {
        return Err(ZekCapError::InvalidAmount);
    }
    Ok(shares)
}

/// LP share withdrawal rounded DOWN.
pub fn compute_withdraw_amount_floor(
    shares: i128,
    total_shares: i128,
    nav: i128,
) -> Result<i128, ZekCapError> {
    if shares <= 0 || total_shares <= 0 || nav < 0 || shares > total_shares {
        return Err(ZekCapError::InvalidAmount);
    }
    let amount = mul_div_floor(shares, nav, total_shares)?;
    if amount <= 0 {
        return Err(ZekCapError::InvalidAmount);
    }
    Ok(amount)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn interest_and_collateral_round_up() {
        // 3000 * 1e7 = 30_000_000_000 base units; 500 bps; 90 days = 7_776_000s
        let principal: i128 = 30_000_000_000;
        let interest = compute_interest_ceil(principal, 500, 90 * 86_400).unwrap();
        // Exact: 30_000_000_000 * 500 * 7_776_000 / 315_360_000_000 = 369_863_013.698... -> ceil = 369_863_014
        assert_eq!(interest, 369_863_014);

        let collateral = compute_collateral_ceil(principal, 13_000).unwrap();
        assert_eq!(collateral, 39_000_000_000);

        // Odd rounding check: ceil(1 * 1 / 2) = 1, floor(1 * 1 / 2) = 0
        assert_eq!(mul_div_ceil(1, 1, 2).unwrap(), 1);
        assert_eq!(mul_div_floor(1, 1, 2).unwrap(), 0);
    }

    #[test]
    fn wide_mul_div_handles_large_intermediate_products() {
        // 10^25 * 10^20 / 10^20 = 10^25 (intermediate 10^45 > i128::MAX ~1.7e38)
        let a: i128 = 10_000_000_000_000_000_000_000_000; // 10^25
        let b: i128 = 100_000_000_000_000_000_000; // 10^20
        assert_eq!(mul_div_floor(a, b, b).unwrap(), a);
        assert_eq!(mul_div_ceil(a, b, b).unwrap(), a);
    }

    #[test]
    fn share_math_guards_zero_nav_and_dust() {
        assert_eq!(compute_deposit_shares_floor(1000, 0, 0).unwrap(), 1000);
        assert_eq!(
            compute_deposit_shares_floor(1000, 0, 100),
            Err(ZekCapError::InvalidState)
        );
        assert_eq!(
            compute_deposit_shares_floor(1, 100, 1000),
            Err(ZekCapError::InvalidAmount)
        );
        assert_eq!(compute_withdraw_amount_floor(50, 100, 200).unwrap(), 100);
    }
}
pub mod v3;
