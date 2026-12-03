use soroban_sdk::{contracttype, Address, Env};

use crate::types::{MarketError, XlmLoan};

pub const INSTANCE_TTL_THRESHOLD: u32 = 120_960;
pub const INSTANCE_TTL_EXTEND_TO: u32 = 518_400;
pub const PERSISTENT_TTL_THRESHOLD: u32 = 120_960;
pub const PERSISTENT_TTL_EXTEND_TO: u32 = 2_592_000;

#[derive(Clone)]
#[contracttype]
pub enum DataKey {
    Admin,
    Controller,
    PolicyRegistry,
    DebtAsset,
    CollateralAsset,
    Oracle,
    MaintenanceBps,
    Paused,
    NextLoanId,
    AvailableLiquidity,
    OutstandingPrincipal,
    TotalShares,
    LockedXlmTotal,
    LpShares(Address),
    Loan(u64),
    ClaimableSurplus(Address),
    ClaimableSurplusTotal,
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

fn get_addr(env: &Env, key: &DataKey) -> Result<Address, MarketError> {
    env.storage()
        .instance()
        .get(key)
        .ok_or(MarketError::NotInitialized)
}

pub fn get_admin(env: &Env) -> Result<Address, MarketError> {
    get_addr(env, &DataKey::Admin)
}
pub fn get_controller(env: &Env) -> Result<Address, MarketError> {
    get_addr(env, &DataKey::Controller)
}
pub fn get_policy_registry(env: &Env) -> Result<Address, MarketError> {
    get_addr(env, &DataKey::PolicyRegistry)
}
pub fn get_debt_asset(env: &Env) -> Result<Address, MarketError> {
    get_addr(env, &DataKey::DebtAsset)
}
pub fn get_collateral_asset(env: &Env) -> Result<Address, MarketError> {
    get_addr(env, &DataKey::CollateralAsset)
}
pub fn get_oracle(env: &Env) -> Result<Address, MarketError> {
    get_addr(env, &DataKey::Oracle)
}

pub fn get_maintenance_bps(env: &Env) -> u32 {
    env.storage()
        .instance()
        .get(&DataKey::MaintenanceBps)
        .unwrap_or(0)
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

fn get_i128(env: &Env, key: &DataKey) -> i128 {
    env.storage().instance().get(key).unwrap_or(0)
}
fn set_i128(env: &Env, key: &DataKey, v: i128) {
    env.storage().instance().set(key, &v);
}

pub fn available(env: &Env) -> i128 {
    get_i128(env, &DataKey::AvailableLiquidity)
}
pub fn set_available(env: &Env, v: i128) {
    set_i128(env, &DataKey::AvailableLiquidity, v)
}
pub fn outstanding(env: &Env) -> i128 {
    get_i128(env, &DataKey::OutstandingPrincipal)
}
pub fn set_outstanding(env: &Env, v: i128) {
    set_i128(env, &DataKey::OutstandingPrincipal, v)
}
pub fn total_shares(env: &Env) -> i128 {
    get_i128(env, &DataKey::TotalShares)
}
pub fn set_total_shares(env: &Env, v: i128) {
    set_i128(env, &DataKey::TotalShares, v)
}
pub fn locked_xlm(env: &Env) -> i128 {
    get_i128(env, &DataKey::LockedXlmTotal)
}
pub fn set_locked_xlm(env: &Env, v: i128) {
    set_i128(env, &DataKey::LockedXlmTotal, v)
}
pub fn claimable_total(env: &Env) -> i128 {
    get_i128(env, &DataKey::ClaimableSurplusTotal)
}
pub fn set_claimable_total(env: &Env, v: i128) {
    set_i128(env, &DataKey::ClaimableSurplusTotal, v)
}

pub fn take_next_loan_id(env: &Env) -> Result<u64, MarketError> {
    let id: u64 = env
        .storage()
        .instance()
        .get(&DataKey::NextLoanId)
        .unwrap_or(1);
    let next = id.checked_add(1).ok_or(MarketError::Overflow)?;
    env.storage().instance().set(&DataKey::NextLoanId, &next);
    Ok(id)
}
pub fn next_loan_id(env: &Env) -> u64 {
    env.storage()
        .instance()
        .get(&DataKey::NextLoanId)
        .unwrap_or(1)
}

pub fn lp_shares(env: &Env, lp: &Address) -> i128 {
    let key = DataKey::LpShares(lp.clone());
    let v = env.storage().persistent().get(&key).unwrap_or(0);
    extend_persistent(env, &key);
    v
}
pub fn set_lp_shares(env: &Env, lp: &Address, v: i128) {
    let key = DataKey::LpShares(lp.clone());
    if v == 0 {
        env.storage().persistent().remove(&key);
    } else {
        env.storage().persistent().set(&key, &v);
        extend_persistent(env, &key);
    }
}

pub fn get_loan(env: &Env, id: u64) -> Result<XlmLoan, MarketError> {
    let key = DataKey::Loan(id);
    let loan = env
        .storage()
        .persistent()
        .get(&key)
        .ok_or(MarketError::InvalidState)?;
    extend_persistent(env, &key);
    Ok(loan)
}
pub fn save_loan(env: &Env, loan: &XlmLoan) {
    let key = DataKey::Loan(loan.id);
    env.storage().persistent().set(&key, loan);
    extend_persistent(env, &key);
}

pub fn claimable(env: &Env, who: &Address) -> i128 {
    env.storage()
        .persistent()
        .get(&DataKey::ClaimableSurplus(who.clone()))
        .unwrap_or(0)
}
pub fn set_claimable(env: &Env, who: &Address, v: i128) {
    let key = DataKey::ClaimableSurplus(who.clone());
    if v <= 0 {
        env.storage().persistent().remove(&key);
    } else {
        env.storage().persistent().set(&key, &v);
        extend_persistent(env, &key);
    }
}
