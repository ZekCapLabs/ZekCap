//! Integer V3 money math (ADR 0005, spec 5.3). Every helper is checked and states its rounding.

use zekcap_protocol_types::v3::{V3Error, BPS, MONTH_SECONDS, YEAR_SECONDS};

type U512 = [u64; 8];

fn prod_u128(factors: &[i128]) -> Result<Option<u128>, V3Error> {
    let mut acc: u128 = 1;
    for &f in factors {
        if f < 0 {
            return Err(V3Error::InvalidAmount);
        }
        match acc.checked_mul(f as u128) {
            Some(v) => acc = v,
            None => return Ok(None),
        }
    }
    Ok(Some(acc))
}

fn mul_u512_u128(a: &mut U512, f: u128) -> Result<(), V3Error> {
    let lo = f as u64 as u128;
    let hi = f >> 64;
    let mut tmp = [0u128; 10];
    for (i, &limb) in a.iter().enumerate() {
        let l = limb as u128;
        let p0 = l * lo;
        tmp[i] += p0 & 0xffff_ffff_ffff_ffff;
        tmp[i + 1] += p0 >> 64;
        let p1 = l * hi;
        tmp[i + 1] += p1 & 0xffff_ffff_ffff_ffff;
        tmp[i + 2] += p1 >> 64;
    }
    for i in 0..9 {
        let carry = tmp[i] >> 64;
        tmp[i] &= 0xffff_ffff_ffff_ffff;
        tmp[i + 1] += carry;
    }
    if tmp[8] != 0 || tmp[9] != 0 {
        return Err(V3Error::Overflow);
    }
    for (dst, &src) in a.iter_mut().zip(tmp.iter()) {
        *dst = src as u64;
    }
    Ok(())
}

fn prod_u512(factors: &[i128]) -> Result<U512, V3Error> {
    let mut acc = [0u64; 8];
    acc[0] = 1;
    for &f in factors {
        if f < 0 {
            return Err(V3Error::InvalidAmount);
        }
        mul_u512_u128(&mut acc, f as u128)?;
    }
    Ok(acc)
}

fn cmp_u512(a: &U512, b: &U512) -> core::cmp::Ordering {
    for i in (0..8).rev() {
        if a[i] != b[i] {
            return a[i].cmp(&b[i]);
        }
    }
    core::cmp::Ordering::Equal
}

fn muldiv_inner(num: &[i128], den: &[i128], ceil: bool) -> Result<i128, V3Error> {
    if let (Some(n), Some(d)) = (prod_u128(num)?, prod_u128(den)?) {
        if d == 0 {
            return Err(V3Error::InvalidAmount);
        }
        let q = n / d;
        let rem = n % d;
        let out = if ceil && rem != 0 {
            q.checked_add(1).ok_or(V3Error::Overflow)?
        } else {
            q
        };
        return i128::try_from(out).map_err(|_| V3Error::Overflow);
    }

    let n = prod_u512(num)?;
    let d = prod_u512(den)?;
    if d.iter().all(|&x| x == 0) {
        return Err(V3Error::InvalidAmount);
    }
    let mut q = [0u64; 8];
    let mut rem = [0u64; 8];
    for bit in (0..512).rev() {
        let mut carry = (n[bit / 64] >> (bit % 64)) & 1;
        for limb in &mut rem {
            let next = *limb >> 63;
            *limb = (*limb << 1) | carry;
            carry = next;
        }
        if cmp_u512(&rem, &d) != core::cmp::Ordering::Less {
            let mut borrow = 0u128;
            for i in 0..8 {
                let ai = rem[i] as u128;
                let bi = d[i] as u128 + borrow;
                if ai < bi {
                    rem[i] = ((ai + (1u128 << 64)) - bi) as u64;
                    borrow = 1;
                } else {
                    rem[i] = (ai - bi) as u64;
                    borrow = 0;
                }
            }
            q[bit / 64] |= 1u64 << (bit % 64);
        }
    }
    if ceil && rem.iter().any(|&x| x != 0) {
        let mut carry = 1u64;
        for limb in &mut q {
            let (s, ov) = limb.overflowing_add(carry);
            *limb = s;
            carry = u64::from(ov);
        }
        if carry != 0 {
            return Err(V3Error::Overflow);
        }
    }
    if q[2..].iter().any(|&x| x != 0) {
        return Err(V3Error::Overflow);
    }
    let val = (q[0] as u128) | ((q[1] as u128) << 64);
    i128::try_from(val).map_err(|_| V3Error::Overflow)
}

/// `floor(prod(num) / prod(den))`.
pub fn muldiv_floor(num: &[i128], den: &[i128]) -> Result<i128, V3Error> {
    muldiv_inner(num, den, false)
}

/// `ceil(prod(num) / prod(den))`.
pub fn muldiv_ceil(num: &[i128], den: &[i128]) -> Result<i128, V3Error> {
    muldiv_inner(num, den, true)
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
    let lhs_factors = [committed_usd, MONTH_SECONDS, BPS];
    let rhs_factors = [
        disposable_monthly_usd,
        duration as i128,
        haircut_bps as i128,
    ];
    if let (Some(l), Some(r)) = (prod_u128(&lhs_factors)?, prod_u128(&rhs_factors)?) {
        return Ok(l <= r);
    }
    let lhs = prod_u512(&lhs_factors)?;
    let rhs = prod_u512(&rhs_factors)?;
    Ok(cmp_u512(&lhs, &rhs) != core::cmp::Ordering::Greater)
}

/// Virtual offset kept only for the rare `supply == 0 && nav > 0` fallback; `LendingVault`
/// quarantines direct token donations so `nav` tracks only booked tranche assets.
pub const VIRTUAL: i128 = 10_000;

/// Proportional floor share pricing when `supply > 0` (preventing near-zero-NAV dilution), with
/// `1:1` initial issuance at empty state and `Insolvent` when `supply > 0 && nav == 0`.
pub fn shares_for_deposit(amount: i128, supply: i128, nav: i128) -> Result<i128, V3Error> {
    if amount < 0 || supply < 0 || nav < 0 {
        return Err(V3Error::InvalidAmount);
    }
    if supply == 0 {
        if nav == 0 {
            return Ok(amount);
        }
        return muldiv_floor(&[amount, VIRTUAL], &[nav + VIRTUAL]);
    }
    if nav == 0 {
        return Err(V3Error::Insolvent);
    }
    muldiv_floor(&[amount, supply], &[nav])
}

/// Proportional floor asset redemption (`floor(shares * nav / supply)` when `supply > 0 && nav > 0`),
/// guaranteeing `assets_for_shares(supply, supply, nav) == nav` after losses or profits without
/// triggering `WithdrawalIlliquid` on full exit or trapping dust.
pub fn assets_for_shares(shares: i128, supply: i128, nav: i128) -> Result<i128, V3Error> {
    if shares < 0 || supply < 0 || nav < 0 {
        return Err(V3Error::InvalidAmount);
    }
    if shares == 0 || supply == 0 || nav == 0 {
        return Ok(0);
    }
    muldiv_floor(&[shares, nav], &[supply])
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

    // Independent 512-bit unsigned exact rational reference for testing without sharing contract code.
    fn ref_muldiv(num: &[i128], den: &[i128], ceil: bool) -> Result<i128, V3Error> {
        // 8x64-bit limbs little-endian unsigned arithmetic
        fn mul_u64(a: &mut [u64; 8], f: u128) -> bool {
            let lo = f as u64 as u128;
            let hi = f >> 64;
            let mut tmp = [0u128; 10];
            for (i, &limb) in a.iter().enumerate() {
                let l = limb as u128;
                let p0 = l * lo;
                tmp[i] += p0 & 0xffff_ffff_ffff_ffff;
                tmp[i + 1] += p0 >> 64;
                let p1 = l * hi;
                tmp[i + 1] += p1 & 0xffff_ffff_ffff_ffff;
                tmp[i + 2] += p1 >> 64;
            }
            for i in 0..9 {
                let carry = tmp[i] >> 64;
                tmp[i] &= 0xffff_ffff_ffff_ffff;
                tmp[i + 1] += carry;
            }
            if tmp[8] != 0 || tmp[9] != 0 {
                return false;
            }
            for i in 0..8 {
                a[i] = tmp[i] as u64;
            }
            true
        }
        let mut n = [0u64; 8];
        n[0] = 1;
        for &f in num {
            if f < 0 {
                return Err(V3Error::InvalidAmount);
            }
            if !mul_u64(&mut n, f as u128) {
                return Err(V3Error::Overflow);
            }
        }
        let mut d = [0u64; 8];
        d[0] = 1;
        for &f in den {
            if f < 0 {
                return Err(V3Error::InvalidAmount);
            }
            if !mul_u64(&mut d, f as u128) {
                return Err(V3Error::Overflow);
            }
        }
        if d.iter().all(|&x| x == 0) {
            return Err(V3Error::InvalidAmount);
        }
        // Binary long division of 512-bit unsigned n by d
        let mut q = [0u64; 8];
        let mut rem = [0u64; 8];
        let ge = |a: &[u64; 8], b: &[u64; 8]| -> bool {
            for i in (0..8).rev() {
                if a[i] != b[i] {
                    return a[i] > b[i];
                }
            }
            true
        };
        let sub_in_place = |a: &mut [u64; 8], b: &[u64; 8]| {
            let mut borrow = 0i128;
            for i in 0..8 {
                let diff = a[i] as i128 - b[i] as i128 - borrow;
                if diff < 0 {
                    a[i] = (diff + (1i128 << 64)) as u64;
                    borrow = 1;
                } else {
                    a[i] = diff as u64;
                    borrow = 0;
                }
            }
        };
        for bit in (0..512).rev() {
            // rem <<= 1 | n_bit
            let mut carry = (n[bit / 64] >> (bit % 64)) & 1;
            for limb in &mut rem {
                let next = *limb >> 63;
                *limb = (*limb << 1) | carry;
                carry = next;
            }
            if ge(&rem, &d) {
                sub_in_place(&mut rem, &d);
                q[bit / 64] |= 1u64 << (bit % 64);
            }
        }
        let has_rem = rem.iter().any(|&x| x != 0);
        if ceil && has_rem {
            let mut c = 1u64;
            for limb in &mut q {
                let (sum, ov) = limb.overflowing_add(c);
                *limb = sum;
                c = if ov { 1 } else { 0 };
            }
        }
        if q[2..].iter().any(|&x| x != 0) {
            return Err(V3Error::Overflow);
        }
        let val = (q[0] as u128) | ((q[1] as u128) << 64);
        if val > i128::MAX as u128 {
            return Err(V3Error::Overflow);
        }
        Ok(val as i128)
    }

    #[test]
    fn h04_red_18_decimal_tokens_must_not_false_overflow_and_match_exact_bigint() {
        let e18 = pow10(18).unwrap();
        let e7 = pow10(7).unwrap();
        // 5,000 ETH-like 18-decimal tokens at $3,000 each -> exact XLM collateral fits in i128!
        let p = 5_000 * e18;
        let x = required_xlm(p, 3_000 * USD_, 18, 120_000, 7, 15_000);
        let expected_x =
            ref_muldiv(&[p, 3_000 * USD_, 15_000, e7], &[e18, BPS, 120_000], true).unwrap();
        assert_eq!(x, Ok(expected_x));

        // 18-decimal vault shares with 100,000 token supply must not false-overflow intermediate products.
        let supply = 100_000 * e18;
        let nav = 105_000 * e18;
        let dep = 1_000 * e18;
        assert_eq!(
            shares_for_deposit(dep, supply, nav),
            ref_muldiv(&[dep, supply], &[nav], false)
        );
        assert_eq!(
            assets_for_shares(dep, supply, nav),
            ref_muldiv(&[dep, nav], &[supply], false)
        );
        assert_eq!(assets_for_shares(100_000, 100_000, 50_000), Ok(50_000));
        assert_eq!(assets_for_shares(100_000, 100_000, 0), Ok(0));
        assert_eq!(
            shares_for_deposit(1_000, 100_000, 0),
            Err(V3Error::Insolvent)
        );

        // Liquidation bid on 18-decimal debt & 18-decimal XLM
        let bid = liquidation_bid(50_000 * e18, 120_000, 18, 3_000 * USD_, 18, 500);
        let lot_usd = ref_muldiv(&[50_000 * e18, 120_000], &[e18], false).unwrap();
        let expected_bid =
            ref_muldiv(&[lot_usd, BPS - 500, e18], &[BPS, 3_000 * USD_], true).unwrap();
        assert_eq!(bid, Ok(expected_bid));

        // Exact property sweep across decimal pairs (0, 6, 7, 8, 12, 18) with LCG seed 0xF1CED004
        let mut seed = 0xF1CE_D004_u64;
        let mut next = || {
            seed = seed
                .wrapping_mul(6364136223846793005)
                .wrapping_add(1442695040888963407);
            seed
        };
        let decs = [0u32, 6, 7, 8, 12, 18];
        for _ in 0..200 {
            let dd = decs[(next() as usize) % decs.len()];
            let xd = decs[(next() as usize) % decs.len()];
            let base_d = pow10(dd).unwrap();
            let base_x = pow10(xd).unwrap();
            let amount_whole = ((next() % 50_000) + 1) as i128;
            let principal = amount_whole * base_d;
            let price_d = ((next() % 5_000_000_000) + 10_000) as i128;
            let price_x = ((next() % 5_000_000) + 1_000) as i128;
            let cbps = [7_000u32, 9_000, 10_000, 13_000, 15_000][(next() as usize) % 5];

            let got_ceil = usd_ceil(principal, price_d, dd);
            let exp_ceil = ref_muldiv(&[principal, price_d], &[base_d], true);
            assert_eq!(got_ceil, exp_ceil);

            let got_floor = usd_floor(principal, price_d, dd);
            let exp_floor = ref_muldiv(&[principal, price_d], &[base_d], false);
            assert_eq!(got_floor, exp_floor);
            if let (Ok(c), Ok(f)) = (got_ceil, got_floor) {
                assert!(c >= f);
            }

            let got_xlm = required_xlm(principal, price_d, dd, price_x, xd, cbps);
            let exp_xlm = ref_muldiv(
                &[principal, price_d, cbps as i128, base_x],
                &[base_d, BPS, price_x],
                true,
            );
            assert_eq!(got_xlm, exp_xlm);
        }
    }
}
