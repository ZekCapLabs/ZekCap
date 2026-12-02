use soroban_sdk::{contracttype, Address, BytesN, Env};
use zekcap_protocol_types::{Reservation, ZekCapError};

pub const INSTANCE_TTL_THRESHOLD: u32 = 120_960;
pub const INSTANCE_TTL_EXTEND_TO: u32 = 518_400;
pub const PERSISTENT_TTL_THRESHOLD: u32 = 120_960;
pub const PERSISTENT_TTL_EXTEND_TO: u32 = 2_592_000;

#[derive(Clone)]
#[contracttype]
pub struct MarketCreditKey {
    pub market: Address,
    pub credit_id: BytesN<32>,
}

#[derive(Clone)]
#[contracttype]
pub struct MarketLoanKey {
    pub market: Address,
    pub loan_id: u64,
}

/// `owner` is the address binding of the main wallet, as it appears in the passport leaf.
#[derive(Clone)]
#[contracttype]
pub struct WalletLinkKey {
    pub owner: BytesN<32>,
    pub wallet: Address,
}

#[derive(Clone, Debug, Eq, PartialEq)]
#[contracttype]
pub struct AllowanceRecord {
    pub root_version: u32,
    pub allowance: i128,
}

#[derive(Clone)]
#[contracttype]
pub enum DataKey {
    Admin,
    CredentialRegistry,
    PolicyRegistry,
    Verifier,
    CreditDomain,
    ProofDomain,
    Paused,
    MarketEnabled(Address),
    Exposure(BytesN<32>),
    MarketExposure(MarketCreditKey),
    Reservation(MarketLoanKey),
    ConsumedNullifier(BytesN<32>),
    CanonicalAllowance(BytesN<32>),
    Frozen(BytesN<32>),
    LinkedWallet(WalletLinkKey),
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

pub fn get_credential_registry(env: &Env) -> Result<Address, ZekCapError> {
    env.storage()
        .instance()
        .get(&DataKey::CredentialRegistry)
        .ok_or(ZekCapError::NotInitialized)
}

pub fn get_policy_registry(env: &Env) -> Result<Address, ZekCapError> {
    env.storage()
        .instance()
        .get(&DataKey::PolicyRegistry)
        .ok_or(ZekCapError::NotInitialized)
}

pub fn get_verifier(env: &Env) -> Result<Address, ZekCapError> {
    env.storage()
        .instance()
        .get(&DataKey::Verifier)
        .ok_or(ZekCapError::NotInitialized)
}

pub fn get_credit_domain(env: &Env) -> Result<BytesN<32>, ZekCapError> {
    env.storage()
        .instance()
        .get(&DataKey::CreditDomain)
        .ok_or(ZekCapError::NotInitialized)
}

pub fn get_proof_domain(env: &Env) -> Result<BytesN<32>, ZekCapError> {
    env.storage()
        .instance()
        .get(&DataKey::ProofDomain)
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

pub fn get_market_state(env: &Env, market: &Address) -> Option<bool> {
    env.storage()
        .persistent()
        .get(&DataKey::MarketEnabled(market.clone()))
}

pub fn set_market_state(env: &Env, market: &Address, enabled: bool) {
    let key = DataKey::MarketEnabled(market.clone());
    env.storage().persistent().set(&key, &enabled);
    extend_persistent(env, &key);
    extend_instance(env);
}

pub fn is_frozen(env: &Env, credit_id: &BytesN<32>) -> bool {
    env.storage()
        .persistent()
        .get(&DataKey::Frozen(credit_id.clone()))
        .unwrap_or(false)
}

pub fn set_frozen(env: &Env, credit_id: &BytesN<32>, frozen: bool) {
    let key = DataKey::Frozen(credit_id.clone());
    env.storage().persistent().set(&key, &frozen);
    extend_persistent(env, &key);
    extend_instance(env);
}

pub fn is_wallet_linked(env: &Env, owner: &BytesN<32>, wallet: &Address) -> bool {
    let key = DataKey::LinkedWallet(WalletLinkKey {
        owner: owner.clone(),
        wallet: wallet.clone(),
    });
    let linked = env.storage().persistent().get(&key).unwrap_or(false);
    if linked {
        extend_persistent(env, &key);
    }
    linked
}

pub fn set_wallet_linked(env: &Env, owner: &BytesN<32>, wallet: &Address, linked: bool) {
    let key = DataKey::LinkedWallet(WalletLinkKey {
        owner: owner.clone(),
        wallet: wallet.clone(),
    });
    if linked {
        env.storage().persistent().set(&key, &true);
        extend_persistent(env, &key);
    } else {
        env.storage().persistent().remove(&key);
    }
    extend_instance(env);
}

pub fn get_exposure(env: &Env, credit_id: &BytesN<32>) -> i128 {
    env.storage()
        .persistent()
        .get(&DataKey::Exposure(credit_id.clone()))
        .unwrap_or(0)
}

pub fn set_exposure(env: &Env, credit_id: &BytesN<32>, val: i128) {
    let key = DataKey::Exposure(credit_id.clone());
    env.storage().persistent().set(&key, &val);
    extend_persistent(env, &key);
}

pub fn get_market_exposure(env: &Env, market: &Address, credit_id: &BytesN<32>) -> i128 {
    let key = DataKey::MarketExposure(MarketCreditKey {
        market: market.clone(),
        credit_id: credit_id.clone(),
    });
    env.storage().persistent().get(&key).unwrap_or(0)
}

pub fn set_market_exposure(env: &Env, market: &Address, credit_id: &BytesN<32>, val: i128) {
    let key = DataKey::MarketExposure(MarketCreditKey {
        market: market.clone(),
        credit_id: credit_id.clone(),
    });
    env.storage().persistent().set(&key, &val);
    extend_persistent(env, &key);
}

pub fn has_reservation(env: &Env, market: &Address, loan_id: u64) -> bool {
    let key = DataKey::Reservation(MarketLoanKey {
        market: market.clone(),
        loan_id,
    });
    env.storage().persistent().has(&key)
}

pub fn get_reservation(
    env: &Env,
    market: &Address,
    loan_id: u64,
) -> Result<Reservation, ZekCapError> {
    let key = DataKey::Reservation(MarketLoanKey {
        market: market.clone(),
        loan_id,
    });
    env.storage()
        .persistent()
        .get(&key)
        .ok_or(ZekCapError::InvalidState)
}

pub fn save_reservation(env: &Env, reservation: &Reservation) {
    let key = DataKey::Reservation(MarketLoanKey {
        market: reservation.market.clone(),
        loan_id: reservation.loan_id,
    });
    env.storage().persistent().set(&key, reservation);
    extend_persistent(env, &key);
}

pub fn is_nullifier_used(env: &Env, nullifier: &BytesN<32>) -> bool {
    env.storage()
        .persistent()
        .get(&DataKey::ConsumedNullifier(nullifier.clone()))
        .unwrap_or(false)
}

pub fn mark_nullifier_used(env: &Env, nullifier: &BytesN<32>) {
    let key = DataKey::ConsumedNullifier(nullifier.clone());
    env.storage().persistent().set(&key, &true);
    extend_persistent(env, &key);
}

pub fn get_canonical_allowance(env: &Env, credit_id: &BytesN<32>) -> Option<AllowanceRecord> {
    env.storage()
        .persistent()
        .get(&DataKey::CanonicalAllowance(credit_id.clone()))
}

pub fn set_canonical_allowance(env: &Env, credit_id: &BytesN<32>, rec: &AllowanceRecord) {
    let key = DataKey::CanonicalAllowance(credit_id.clone());
    env.storage().persistent().set(&key, rec);
    extend_persistent(env, &key);
}
