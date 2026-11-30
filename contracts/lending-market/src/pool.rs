use soroban_sdk::{token::TokenClient, Address, Env};
use zekcap_fixed_point::{checked_add_nonneg, checked_sub_nonneg};
use zekcap_protocol_types::ZekCapError;

use crate::{math, storage};

pub fn execute_deposit(
    env: &Env,
    lp: &Address,
    amount: i128,
    min_shares: i128,
) -> Result<i128, ZekCapError> {
    if storage::is_paused(env) {
        return Err(ZekCapError::Paused);
    }
    lp.require_auth();

    if amount <= 0 || min_shares < 0 {
        return Err(ZekCapError::InvalidAmount);
    }

    let avail = storage::get_available_liquidity(env);
    let out_p = storage::get_outstanding_principal(env);
    let total_shares = storage::get_total_shares(env);

    let minted = math::quote_deposit_shares(amount, total_shares, avail, out_p)?;
    if minted <= 0 {
        return Err(ZekCapError::InvalidAmount);
    }
    if minted < min_shares {
        return Err(ZekCapError::SlippageExceeded);
    }

    let new_avail = checked_add_nonneg(avail, amount)?;
    let new_total_shares = checked_add_nonneg(total_shares, minted)?;
    let cur_lp_shares = storage::get_lp_shares(env, lp);
    let new_lp_shares = checked_add_nonneg(cur_lp_shares, minted)?;

    // Effects before SAC transfer? In Soroban transactions roll back on panic,
    // and keeping accounting deterministic prevents self-transfer/reentrancy state drift.
    storage::set_available_liquidity(env, new_avail);
    storage::set_total_shares(env, new_total_shares);
    storage::set_lp_shares(env, lp, new_lp_shares);
    storage::extend_instance(env);

    let asset = storage::get_asset(env)?;
    let market = env.current_contract_address();
    TokenClient::new(env, &asset).transfer(lp, &market, &amount);

    Ok(minted)
}

pub fn execute_withdraw(
    env: &Env,
    lp: &Address,
    shares: i128,
    min_amount: i128,
) -> Result<i128, ZekCapError> {
    // Withdrawals remain open while paused so LPs are never trapped (unless liquidity is currently lent out)
    lp.require_auth();

    if shares <= 0 || min_amount < 0 {
        return Err(ZekCapError::InvalidAmount);
    }

    let cur_lp_shares = storage::get_lp_shares(env, lp);
    let new_lp_shares = checked_sub_nonneg(cur_lp_shares, shares, ZekCapError::InvalidAmount)?;

    let avail = storage::get_available_liquidity(env);
    let out_p = storage::get_outstanding_principal(env);
    let total_shares = storage::get_total_shares(env);

    let payout = math::quote_withdraw_amount(shares, total_shares, avail, out_p)?;
    if payout <= 0 {
        return Err(ZekCapError::InvalidAmount);
    }
    if payout < min_amount {
        return Err(ZekCapError::SlippageExceeded);
    }

    // Strict liquidity guard: withdrawals NEVER dip into locked_collateral_total
    let new_avail = checked_sub_nonneg(avail, payout, ZekCapError::InsufficientLiquidity)?;
    let new_total_shares = checked_sub_nonneg(total_shares, shares, ZekCapError::InvalidState)?;

    storage::set_lp_shares(env, lp, new_lp_shares);
    storage::set_total_shares(env, new_total_shares);
    storage::set_available_liquidity(env, new_avail);
    storage::extend_instance(env);

    let asset = storage::get_asset(env)?;
    let market = env.current_contract_address();
    TokenClient::new(env, &asset).transfer(&market, lp, &payout);

    Ok(payout)
}
