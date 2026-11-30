use soroban_sdk::{token::TokenClient, Address, Env};
use zekcap_fixed_point::{checked_add_nonneg, checked_sub_nonneg};
use zekcap_interfaces::{CreditControllerClient, PolicyRegistryClient};
use zekcap_protocol_types::{Groth16Proof, Loan, LoanStatus, PublicSignals, ZekCapError};

use crate::{math, storage};

pub fn execute_borrow(
    env: &Env,
    borrower: &Address,
    amount: i128,
    max_collateral: i128,
    max_interest: i128,
    proof: &Groth16Proof,
    signals: &PublicSignals,
) -> Result<Loan, ZekCapError> {
    if storage::is_paused(env) {
        return Err(ZekCapError::Paused);
    }

    // Top-level borrower authorization enables Soroban nested auth tree for
    // CreditController::authorize_and_reserve and SAC::transfer(collateral).
    borrower.require_auth();

    if amount <= 0 || max_collateral <= 0 || max_interest < 0 {
        return Err(ZekCapError::InvalidAmount);
    }

    let avail = storage::get_available_liquidity(env);
    let new_avail = checked_sub_nonneg(avail, amount, ZekCapError::InsufficientLiquidity)?;

    let market = env.current_contract_address();
    let pol_reg = storage::get_policy_registry(env)?;
    let policy = PolicyRegistryClient::new(env, &pol_reg)
        .try_get_active_policy(&market)
        .map_err(|_| ZekCapError::InactivePolicy)?
        .map_err(|_| ZekCapError::InactivePolicy)?;

    if !policy.active || policy.market != market || amount > policy.max_principal {
        return Err(ZekCapError::InactivePolicy);
    }

    let (interest, collateral) = math::quote_loan_terms(
        amount,
        policy.apr_bps,
        policy.duration_seconds,
        policy.collateral_bps,
    )?;
    if collateral > max_collateral || interest > max_interest {
        return Err(ZekCapError::SlippageExceeded);
    }

    let loan_id = storage::next_loan_id(env);
    let next_id = loan_id.checked_add(1).ok_or(ZekCapError::Overflow)?;
    storage::set_next_loan_id(env, next_id);

    let opened_at = env.ledger().timestamp();
    let due_at = opened_at
        .checked_add(policy.duration_seconds)
        .ok_or(ZekCapError::Overflow)?;

    let out_p = storage::get_outstanding_principal(env);
    let new_out_p = checked_add_nonneg(out_p, amount)?;
    let locked_col = storage::get_locked_collateral_total(env);
    let new_locked_col = checked_add_nonneg(locked_col, collateral)?;

    let loan = Loan {
        id: loan_id,
        borrower: borrower.clone(),
        credit_id: signals.credit_id.clone(),
        principal: amount,
        interest,
        collateral,
        opened_at,
        due_at,
        policy_version: policy.version,
        status: LoanStatus::Active,
    };

    storage::set_available_liquidity(env, new_avail);
    storage::set_outstanding_principal(env, new_out_p);
    storage::set_locked_collateral_total(env, new_locked_col);
    storage::save_loan(env, &loan);
    storage::extend_instance(env);

    // 1. Atomic credit controller authorization, ZK proof verification, and global exposure reservation
    let controller = storage::get_controller(env)?;
    CreditControllerClient::new(env, &controller)
        .authorize_and_reserve(&market, &loan_id, borrower, &amount, proof, signals);

    // 2. Direct SAC custody transfers inside borrower's auth tree (atomic revert on failure)
    let asset = storage::get_asset(env)?;
    let sac = TokenClient::new(env, &asset);
    sac.transfer(borrower, &market, &collateral);
    sac.transfer(&market, borrower, &amount);

    Ok(loan)
}

pub fn execute_repay(env: &Env, borrower: &Address, loan_id: u64) -> Result<Loan, ZekCapError> {
    // Repayments remain operational even when market is paused
    borrower.require_auth();

    let mut loan = storage::get_loan(env, loan_id)?;
    if loan.status != LoanStatus::Active {
        return Err(ZekCapError::InvalidState);
    }
    if loan.borrower != *borrower {
        return Err(ZekCapError::Unauthorized);
    }

    let total_due = checked_add_nonneg(loan.principal, loan.interest)?;
    let avail = storage::get_available_liquidity(env);
    let new_avail = checked_add_nonneg(avail, total_due)?;
    let out_p = storage::get_outstanding_principal(env);
    let new_out_p = checked_sub_nonneg(out_p, loan.principal, ZekCapError::InvalidState)?;
    let locked_col = storage::get_locked_collateral_total(env);
    let new_locked_col =
        checked_sub_nonneg(locked_col, loan.collateral, ZekCapError::InvalidState)?;

    loan.status = LoanStatus::Repaid;

    storage::set_outstanding_principal(env, new_out_p);
    storage::set_available_liquidity(env, new_avail);
    storage::set_locked_collateral_total(env, new_locked_col);
    storage::save_loan(env, &loan);
    storage::extend_instance(env);

    let asset = storage::get_asset(env)?;
    let market = env.current_contract_address();
    let sac = TokenClient::new(env, &asset);
    sac.transfer(borrower, &market, &total_due);
    sac.transfer(&market, borrower, &loan.collateral);

    let controller = storage::get_controller(env)?;
    CreditControllerClient::new(env, &controller).release(&market, &loan_id, &false);

    Ok(loan)
}

pub fn execute_settle_default(env: &Env, loan_id: u64) -> Result<Loan, ZekCapError> {
    // Permissionless liquidation once past due, operational even when paused
    let mut loan = storage::get_loan(env, loan_id)?;
    if loan.status != LoanStatus::Active {
        return Err(ZekCapError::InvalidState);
    }
    if env.ledger().timestamp() < loan.due_at {
        return Err(ZekCapError::NotDue);
    }

    let (seized, surplus) =
        math::split_default_settlement(loan.collateral, loan.principal, loan.interest)?;
    let avail = storage::get_available_liquidity(env);
    let new_avail = checked_add_nonneg(avail, seized)?;
    let out_p = storage::get_outstanding_principal(env);
    let new_out_p = checked_sub_nonneg(out_p, loan.principal, ZekCapError::InvalidState)?;
    let locked_col = storage::get_locked_collateral_total(env);
    let new_locked_col =
        checked_sub_nonneg(locked_col, loan.collateral, ZekCapError::InvalidState)?;

    loan.status = LoanStatus::Defaulted;

    storage::set_outstanding_principal(env, new_out_p);
    storage::set_available_liquidity(env, new_avail);
    storage::set_locked_collateral_total(env, new_locked_col);
    storage::save_loan(env, &loan);
    storage::extend_instance(env);

    let market = env.current_contract_address();
    if surplus > 0 {
        let asset = storage::get_asset(env)?;
        TokenClient::new(env, &asset).transfer(&market, &loan.borrower, &surplus);
    }

    let controller = storage::get_controller(env)?;
    CreditControllerClient::new(env, &controller).release(&market, &loan_id, &true);

    Ok(loan)
}
