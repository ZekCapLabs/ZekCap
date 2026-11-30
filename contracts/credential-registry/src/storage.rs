use soroban_sdk::{contracttype, Address, BytesN, Env};
use zekcap_protocol_types::{RootRecord, ZekCapError};

pub const INSTANCE_TTL_THRESHOLD: u32 = 120_960;
pub const INSTANCE_TTL_EXTEND_TO: u32 = 518_400;
pub const PERSISTENT_TTL_THRESHOLD: u32 = 120_960;
pub const PERSISTENT_TTL_EXTEND_TO: u32 = 2_592_000;

#[derive(Clone)]
#[contracttype]
pub enum DataKey {
    Admin,
    Paused,
    ActiveRoot,
    LatestVersion,
    Issuer(Address),
    Root(BytesN<32>),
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

pub fn get_latest_version(env: &Env) -> u32 {
    env.storage()
        .instance()
        .get(&DataKey::LatestVersion)
        .unwrap_or(0)
}

pub fn set_latest_version(env: &Env, version: u32) {
    env.storage()
        .instance()
        .set(&DataKey::LatestVersion, &version);
}

pub fn get_active_root_key(env: &Env) -> Option<BytesN<32>> {
    env.storage().instance().get(&DataKey::ActiveRoot)
}

pub fn set_active_root_key(env: &Env, root: Option<&BytesN<32>>) {
    match root {
        Some(r) => env.storage().instance().set(&DataKey::ActiveRoot, r),
        None => env.storage().instance().remove(&DataKey::ActiveRoot),
    }
}

pub fn is_issuer(env: &Env, issuer: &Address) -> bool {
    let key = DataKey::Issuer(issuer.clone());
    env.storage().persistent().get(&key).unwrap_or(false)
}

pub fn set_issuer(env: &Env, issuer: &Address, enabled: bool) {
    let key = DataKey::Issuer(issuer.clone());
    env.storage().persistent().set(&key, &enabled);
    extend_persistent_key(env, &key);
    extend_instance(env);
}

pub fn get_root_record(env: &Env, root: &BytesN<32>) -> Result<RootRecord, ZekCapError> {
    let key = DataKey::Root(root.clone());
    env.storage()
        .persistent()
        .get(&key)
        .ok_or(ZekCapError::InactiveRoot)
}

pub fn save_root_record(env: &Env, record: &RootRecord) {
    let key = DataKey::Root(record.root.clone());
    env.storage().persistent().set(&key, record);
    extend_persistent_key(env, &key);
}

pub fn is_zero_bytes32(bytes: &BytesN<32>) -> bool {
    bytes.to_array() == [0u8; 32]
}
