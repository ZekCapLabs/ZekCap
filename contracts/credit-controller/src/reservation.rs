use soroban_sdk::{Address, BytesN, Env};
use zekcap_fixed_point::{checked_add_nonneg, checked_sub_nonneg};
use zekcap_protocol_types::{LoanStatus, PublicSignals, Reservation, ZekCapError};

use crate::storage::{self, AllowanceRecord};

pub fn commit_reservation(
    env: &Env,
    market: &Address,
    loan_id: u64,
    amount: i128,
    signals: &PublicSignals,
    root_version: u32,
    new_global_exposure: i128,
) -> Result<(), ZekCapError> {
    let cur_market_exp = storage::get_market_exposure(env, market, &signals.credit_id);
    let new_market_exp = checked_add_nonneg(cur_market_exp, amount)?;

    storage::mark_nullifier_used(env, &signals.nullifier);
    storage::set_exposure(env, &signals.credit_id, new_global_exposure);
    storage::set_market_exposure(env, market, &signals.credit_id, new_market_exp);
    storage::set_canonical_allowance(
        env,
        &signals.credit_id,
        &AllowanceRecord {
            root_version,
            allowance: signals.allowance,
        },
    );
    storage::save_reservation(
        env,
        &Reservation {
            market: market.clone(),
            loan_id,
            credit_id: signals.credit_id.clone(),
            principal: amount,
            status: LoanStatus::Active,
        },
    );
    storage::extend_persistent(env, &storage::DataKey::MarketEnabled(market.clone()));
    storage::extend_instance(env);

    Ok(())
}

pub fn release_reservation(
    env: &Env,
    market: &Address,
    loan_id: u64,
    defaulted: bool,
) -> Result<(BytesN<32>, i128), ZekCapError> {
    market.require_auth();

    // Known markets remain permitted to release exposure even after `disable_market`
    if storage::get_market_state(env, market).is_none() {
        return Err(ZekCapError::UnknownMarket);
    }

    let mut reservation = storage::get_reservation(env, market, loan_id)?;
    if reservation.market != *market || reservation.status != LoanStatus::Active {
        return Err(ZekCapError::InvalidState);
    }

    let released_principal = reservation.principal;
    let cur_global = storage::get_exposure(env, &reservation.credit_id);
    let new_global = checked_sub_nonneg(cur_global, released_principal, ZekCapError::InvalidState)?;

    let cur_market = storage::get_market_exposure(env, market, &reservation.credit_id);
    let new_market = checked_sub_nonneg(cur_market, released_principal, ZekCapError::InvalidState)?;

    reservation.status = if defaulted {
        LoanStatus::Defaulted
    } else {
        LoanStatus::Repaid
    };

    storage::set_exposure(env, &reservation.credit_id, new_global);
    storage::set_market_exposure(env, market, &reservation.credit_id, new_market);
    storage::save_reservation(env, &reservation);

    if defaulted {
        storage::set_frozen(env, &reservation.credit_id, true);
    }

    storage::extend_persistent(env, &storage::DataKey::MarketEnabled(market.clone()));
    storage::extend_instance(env);

    Ok((reservation.credit_id, released_principal))
}
