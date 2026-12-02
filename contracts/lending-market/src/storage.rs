use soroban_sdk::{contracttype, Address, Env};
use zekcap_protocol_types::{Loan, ZekCapError};

pub const INSTANCE_TTL_THRESHOLD: u32 = 120_960;
pub const INSTANCE_TTL_EXTEND_TO: u32 = 518_400;
pub const PERSISTENT_TTL_THRESHOLD: u32 = 120_960;
pub const PERSISTENT_TTL_EXTEND_TO: u32 = 2_592_000;

#[derive(Clone)]
#[contracttype]
pub enum DataKey {
    Admin,
    Controller,
    Asset,
    PolicyRegistry,
    Paused,
    NextLoanId,
    AvailableLiquidity,
    OutstandingPrincipal,
    TotalShares,
    LockedCollateralTotal,
    LpShares(Address),
    Loan(u64),
    ClaimableSurplus(Address),
    ClaimableSurplusTotal,
}

pub fn get_claimable_surplus(env: &Env, borrower: &Address) -> i128 {
    let key = DataKey::ClaimableSurplus(borrower.clone());
    env.storage().persistent().get(&key).unwrap_or(0)
}

pub fn set_claimable_surplus(env: &Env, borrower: &Address, amount: i128) {
    let key = DataKey::ClaimableSurplus(borrower.clone());
    if amount <= 0 {
        env.storage().persistent().remove(&key);
    } else {
        env.storage().persistent().set(&key, &amount);
        extend_persistent(env, &key);
    }
}

pub fn extend_claimable_surplus_ttl(env: &Env, borrower: &Address) {
    extend_persistent(env, &DataKey::ClaimableSurplus(borrower.clone()));
}

pub fn get_claimable_surplus_total(env: &Env) -> i128 {
    env.storage()
        .instance()
        .get(&DataKey::ClaimableSurplusTotal)
        .unwrap_or(0)
}

pub fn set_claimable_surplus_total(env: &Env, amount: i128) {
    env.storage()
        .instance()
        .set(&DataKey::ClaimableSurplusTotal, &amount);
}

pub fn extend_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(INSTANCE_TTL_THRESHOLD, INSTANCE_TTL_EXTEND_TO);
}

pub fn extend_persistent(env: &Env, key: &DataKey) {
    if env.storage().persistent().has(key) {
        env.storage().persistent().extend_ttl(
            key,
            PERSISTENT_TTL_THRESHOLD,
            PERSISTENT_TTL_EXTEND_TO,
        );
    }
}

pub fn get_admin(env: &Env) -> Result<Address, ZekCapError> {
    env.storage()
        .instance()
        .get(&DataKey::Admin)
        .ok_or(ZekCapError::NotInitialized)
}

pub fn get_controller(env: &Env) -> Result<Address, ZekCapError> {
    env.storage()
        .instance()
        .get(&DataKey::Controller)
        .ok_or(ZekCapError::NotInitialized)
}

pub fn set_controller(env: &Env, controller: &Address) {
    env.storage()
        .instance()
        .set(&DataKey::Controller, controller);
    extend_instance(env);
}

pub fn get_asset(env: &Env) -> Result<Address, ZekCapError> {
    env.storage()
        .instance()
        .get(&DataKey::Asset)
        .ok_or(ZekCapError::NotInitialized)
}

pub fn get_policy_registry(env: &Env) -> Result<Address, ZekCapError> {
    env.storage()
        .instance()
        .get(&DataKey::PolicyRegistry)
        .ok_or(ZekCapError::NotInitialized)
}

pub fn is_paused(env: &Env) -> bool {
    env.storage()
        .instance()
        .get(&DataKey::Paused)
        .unwrap_or(false)
}

pub fn set_paused(env: &Env, paused: bool) {
    env.storage().instance().set(&DataKey::Paused, &paused);
    extend_instance(env);
}

pub fn next_loan_id(env: &Env) -> u64 {
    env.storage()
        .instance()
        .get(&DataKey::NextLoanId)
        .unwrap_or(1)
}

pub fn set_next_loan_id(env: &Env, id: u64) {
    env.storage().instance().set(&DataKey::NextLoanId, &id);
}

pub fn get_available_liquidity(env: &Env) -> i128 {
    env.storage()
        .instance()
        .get(&DataKey::AvailableLiquidity)
        .unwrap_or(0)
}

pub fn set_available_liquidity(env: &Env, v: i128) {
    env.storage()
        .instance()
        .set(&DataKey::AvailableLiquidity, &v);
}

pub fn get_outstanding_principal(env: &Env) -> i128 {
    env.storage()
        .instance()
        .get(&DataKey::OutstandingPrincipal)
        .unwrap_or(0)
}

pub fn set_outstanding_principal(env: &Env, v: i128) {
    env.storage()
        .instance()
        .set(&DataKey::OutstandingPrincipal, &v);
}

pub fn get_total_shares(env: &Env) -> i128 {
    env.storage()
        .instance()
        .get(&DataKey::TotalShares)
        .unwrap_or(0)
}

pub fn set_total_shares(env: &Env, v: i128) {
    env.storage().instance().set(&DataKey::TotalShares, &v);
}

pub fn get_locked_collateral_total(env: &Env) -> i128 {
    env.storage()
        .instance()
        .get(&DataKey::LockedCollateralTotal)
        .unwrap_or(0)
}

pub fn set_locked_collateral_total(env: &Env, v: i128) {
    env.storage()
        .instance()
        .set(&DataKey::LockedCollateralTotal, &v);
}

pub fn get_lp_shares(env: &Env, lp: &Address) -> i128 {
    env.storage()
        .persistent()
        .get(&DataKey::LpShares(lp.clone()))
        .unwrap_or(0)
}

pub fn set_lp_shares(env: &Env, lp: &Address, shares: i128) {
    let key = DataKey::LpShares(lp.clone());
    env.storage().persistent().set(&key, &shares);
    extend_persistent(env, &key);
}

pub fn get_loan(env: &Env, loan_id: u64) -> Result<Loan, ZekCapError> {
    env.storage()
        .persistent()
        .get(&DataKey::Loan(loan_id))
        .ok_or(ZekCapError::InvalidState)
}

pub fn save_loan(env: &Env, loan: &Loan) {
    let key = DataKey::Loan(loan.id);
    env.storage().persistent().set(&key, loan);
    extend_persistent(env, &key);
}
