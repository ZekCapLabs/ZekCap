use soroban_sdk::{contracttype, Address, Env};
use zekcap_protocol_types::{Policy, ZekCapError};

pub const INSTANCE_TTL_THRESHOLD: u32 = 120_960;
pub const INSTANCE_TTL_EXTEND_TO: u32 = 518_400;
pub const PERSISTENT_TTL_THRESHOLD: u32 = 120_960;
pub const PERSISTENT_TTL_EXTEND_TO: u32 = 2_592_000;

#[derive(Clone)]
#[contracttype]
pub struct MarketPolicyKey {
    pub market: Address,
    pub version: u32,
}

#[derive(Clone)]
#[contracttype]
pub enum DataKey {
    Admin,
    MarketOwner(Address),
    Policy(MarketPolicyKey),
    ActiveVersion(Address),
    LatestVersion(Address),
}

pub fn extend_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(INSTANCE_TTL_THRESHOLD, INSTANCE_TTL_EXTEND_TO);
}

pub fn extend_persistent_key(env: &Env, key: &DataKey) {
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

pub fn get_market_owner(env: &Env, market: &Address) -> Option<Address> {
    let key = DataKey::MarketOwner(market.clone());
    env.storage().persistent().get(&key)
}

pub fn set_market_owner(env: &Env, market: &Address, owner: &Address) {
    let key = DataKey::MarketOwner(market.clone());
    env.storage().persistent().set(&key, owner);
    extend_persistent_key(env, &key);
    extend_instance(env);
}

pub fn get_latest_version(env: &Env, market: &Address) -> u32 {
    let key = DataKey::LatestVersion(market.clone());
    env.storage().persistent().get(&key).unwrap_or(0)
}

pub fn set_latest_version(env: &Env, market: &Address, version: u32) {
    let key = DataKey::LatestVersion(market.clone());
    env.storage().persistent().set(&key, &version);
    extend_persistent_key(env, &key);
}

pub fn get_active_version(env: &Env, market: &Address) -> Option<u32> {
    let key = DataKey::ActiveVersion(market.clone());
    env.storage().persistent().get(&key)
}

pub fn set_active_version(env: &Env, market: &Address, version: u32) {
    let key = DataKey::ActiveVersion(market.clone());
    env.storage().persistent().set(&key, &version);
    extend_persistent_key(env, &key);
}

pub fn get_policy(env: &Env, market: &Address, version: u32) -> Result<Policy, ZekCapError> {
    let key = DataKey::Policy(MarketPolicyKey {
        market: market.clone(),
        version,
    });
    env.storage()
        .persistent()
        .get(&key)
        .ok_or(ZekCapError::InactivePolicy)
}

pub fn save_policy(env: &Env, policy: &Policy) {
    let key = DataKey::Policy(MarketPolicyKey {
        market: policy.market.clone(),
        version: policy.version,
    });
    env.storage().persistent().set(&key, policy);
    extend_persistent_key(env, &key);
}
