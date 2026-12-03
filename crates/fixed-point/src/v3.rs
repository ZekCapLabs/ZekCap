//! Integer V3 money math (ADR 0005, spec 5.3). Every helper is checked and states its rounding.

use zekcap_protocol_types::v3::{V3Error, BPS, MONTH_SECONDS, YEAR_SECONDS};

fn prod(factors: &[i128]) -> Result<i128, V3Error> {
    let mut acc: i128 = 1;
    for f in factors {
        if *f < 0 {
            return Err(V3Error::InvalidAmount);
        }
        acc = acc.checked_mul(*f).ok_or(V3Error::Overflow)?;
    }
    Ok(acc)
}

/// `floor(prod(num) / prod(den))`.
pub fn muldiv_floor(num: &[i128], den: &[i128]) -> Result<i128, V3Error> {
    let n = prod(num)?;
    let d = prod(den)?;
    if d == 0 {
        return Err(V3Error::InvalidAmount);
    }
    Ok(n / d)
}

/// `ceil(prod(num) / prod(den))`.
pub fn muldiv_ceil(num: &[i128], den: &[i128]) -> Result<i128, V3Error> {
    let n = prod(num)?;
    let d = prod(den)?;
    if d == 0 {
        return Err(V3Error::InvalidAmount);
    }
    let q = n / d;
    Ok(if n % d == 0 { q } else { q + 1 })
}

pub fn pow10(decimals: u32) -> Result<i128, V3Error> {
    if decimals > 18 {
        return Err(V3Error::InvalidEncoding);
    }
    Ok(10i128.pow(decimals))
}

/// USD micros of `units` of a token priced at `price` micros per whole token, rounded up
/// (credit limits).
pub fn usd_ceil(units: i128, price: i128, decimals: u32) -> Result<i128, V3Error> {
    muldiv_ceil(&[units, price], &[pow10(decimals)?])
}

/// Same, rounded down (history credit, collateral value).
pub fn usd_floor(units: i128, price: i128, decimals: u32) -> Result<i128, V3Error> {
    muldiv_floor(&[units, price], &[pow10(decimals)?])
}

/// `required_xlm = ceil(P * p_a * collateral_bps * S_x / (S_a * B * p_x))`, one rounding.
pub fn required_xlm(
    principal: i128,
    debt_price: i128,
    debt_decimals: u32,
    xlm_price: i128,
    xlm_decimals: u32,
    collateral_bps: u32,
) -> Result<i128, V3Error> {
    muldiv_ceil(
        &[
            principal,
            debt_price,
            collateral_bps as i128,
            pow10(xlm_decimals)?,
        ],
        &[pow10(debt_decimals)?, BPS, xlm_price],
    )
}

/// `reserve = ceil(P * max(0, B - collateral_bps) / B)`; zero at 100% and above.
pub fn reserve(principal: i128, collateral_bps: u32) -> Result<i128, V3Error> {
    let gap = BPS - collateral_bps as i128;
    if gap <= 0 {
        return Ok(0);
    }
    muldiv_ceil(&[principal, gap], &[BPS])
}

/// `ceil(amount * apr_bps * duration / (B * year))`, used for interest and the guarantee premium.
pub fn simple_interest(amount: i128, apr_bps: u32, duration: u64) -> Result<i128, V3Error> {
    if amount == 0 || apr_bps == 0 {
        return Ok(0);
    }
    muldiv_ceil(
        &[amount, apr_bps as i128, duration as i128],
        &[BPS, YEAR_SECONDS],
    )
}

/// `floor(collateral_usd * B / debt_usd)`; `i128::MAX` when there is no debt.
pub fn health_bps(collateral_usd: i128, debt_usd: i128) -> Result<i128, V3Error> {
    if debt_usd == 0 {
        return Ok(i128::MAX);
    }
    muldiv_floor(&[collateral_usd, BPS], &[debt_usd])
}

/// Fixed-price sale bid for the whole lot:
/// `ceil(floor(xlm * p_x / S_x) * (B - discount) * S_a / (B * p_a))`.
pub fn liquidation_bid(
    locked_xlm: i128,
    xlm_price: i128,
    xlm_decimals: u32,
    debt_price: i128,
    debt_decimals: u32,
    discount_bps: u32,
) -> Result<i128, V3Error> {
    let lot_usd = usd_floor(locked_xlm, xlm_price, xlm_decimals)?;
    muldiv_ceil(
        &[lot_usd, BPS - discount_bps as i128, pow10(debt_decimals)?],
        &[BPS, debt_price],
    )
}

/// Ability-to-repay proxy, spec 6.2: `(new + existing) <= disposable * duration / month * haircut`.
pub fn ability_to_repay(
    committed_usd: i128,
    disposable_monthly_usd: i128,
    duration: u64,
    haircut_bps: u32,
) -> Result<bool, V3Error> {
    let lhs = prod(&[committed_usd, MONTH_SECONDS, BPS])?;
    let rhs = prod(&[
        disposable_monthly_usd,
        duration as i128,
        haircut_bps as i128,
    ])?;
    Ok(lhs <= rhs)
}

/// Senior or junior shares for a deposit at pre-deposit NAV, with a virtual offset of 10^4 shares
/// and 10^4 base units against first-deposit inflation.
pub const VIRTUAL: i128 = 10_000;

pub fn shares_for_deposit(amount: i128, supply: i128, nav: i128) -> Result<i128, V3Error> {
    muldiv_floor(&[amount, supply + VIRTUAL], &[nav + VIRTUAL])
}

pub fn assets_for_shares(shares: i128, supply: i128, nav: i128) -> Result<i128, V3Error> {
    muldiv_floor(&[shares, nav + VIRTUAL], &[supply + VIRTUAL])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn spec_example_collateral_and_reserve() {
        // 5,000 USDC at $1, XLM at $0.25, 7 decimals each (spec 1.1 and 5.3).
        let p = 5_000 * 10_000_000;
        let usdc = 1_000_000;
        let xlm = 250_000;
        let q = |bps| required_xlm(p, usdc, 7, xlm, 7, bps).unwrap() / 10_000_000;
        assert_eq!(q(15_000), 30_000);
        assert_eq!(q(13_000), 26_000);
        assert_eq!(q(10_000), 20_000);
        assert_eq!(q(9_000), 18_000);
        assert_eq!(q(7_000), 14_000);
        assert_eq!(reserve(p, 9_000).unwrap(), 500 * 10_000_000);
        assert_eq!(reserve(p, 7_000).unwrap(), 1_500 * 10_000_000);
        assert_eq!(reserve(p, 10_000).unwrap(), 0);
        assert_eq!(reserve(p, 15_000).unwrap(), 0);
    }

    #[test]
    fn eurc_example() {
        // 5,000 EURC at $1.10 is $5,500; Emerald locks $4,950 of XLM = 19,800 XLM at $0.25.
        let p = 5_000 * 10_000_000;
        assert_eq!(usd_ceil(p, 1_100_000, 7).unwrap(), 5_500 * USD_);
        assert_eq!(
            required_xlm(p, 1_100_000, 7, 250_000, 7, 9_000).unwrap(),
            19_800 * 10_000_000
        );
    }
    const USD_: i128 = 1_000_000;

    #[test]
    fn rounding_directions() {
        assert_eq!(simple_interest(1, 1, 1).unwrap(), 1);
        assert_eq!(usd_floor(1, 999_999, 7).unwrap(), 0);
        assert_eq!(usd_ceil(1, 999_999, 7).unwrap(), 1);
        assert_eq!(health_bps(15, 10).unwrap(), 15_000);
    }

    #[test]
    fn first_deposit_cannot_be_inflated_to_zero_shares() {
        let s = shares_for_deposit(1_000, 0, 0).unwrap();
        assert_eq!(s, 1_000);
        // Attacker donates directly: donations never enter NAV, so the next depositor is priced on
        // book NAV, not on the token balance.
        let s2 = shares_for_deposit(1_000, s, 1_000).unwrap();
        assert_eq!(s2, 1_000);
    }
}
