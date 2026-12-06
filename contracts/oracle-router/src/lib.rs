#![no_std]
//! Reads Reflector (SEP-40) inside the contract and normalizes every feed to USD micros per whole
//! token (spec 5.2). Fails closed on missing, zero, future, stale or skewed prices. There is no
//! price setter: an admin can repoint the oracle but cannot type a price.

#[cfg(feature = "contract")]
use soroban_sdk::{contract, contractimpl};
use soroban_sdk::{contracttype, symbol_short, Address, Env, Symbol};
use zekcap_interfaces::v3::{AssetRegistryClient, ReflectorAsset, ReflectorClient};
use zekcap_protocol_types::v3::{UsdPrice, V3Error};

const TTL_THRESHOLD: u32 = 120_960;
const TTL_EXTEND_TO: u32 = 518_400;
const MAX_REFLECTOR_DECIMALS: u32 = 38;

#[derive(Clone)]
#[contracttype]
enum Key {
    Admin,
    Reflector,
    ReflectorDecimals,
    AssetRegistry,
    XlmToken,
    XlmMaxAge,
    MaxSkew,
}

fn get<T: soroban_sdk::TryFromVal<Env, soroban_sdk::Val>>(env: &Env, k: Key) -> Result<T, V3Error> {
    env.storage()
        .instance()
        .get(&k)
        .ok_or(V3Error::NotInitialized)
}

fn read(env: &Env, feed: Symbol, max_age: u64) -> Result<UsdPrice, V3Error> {
    let oracle: Address = get(env, Key::Reflector)?;
    let decimals: u32 = get(env, Key::ReflectorDecimals)?;
    let q = ReflectorClient::new(env, &oracle)
        .try_lastprice(&ReflectorAsset::Other(feed))
        .map_err(|_| V3Error::OracleUnavailable)?
        .map_err(|_| V3Error::OracleUnavailable)?
        .ok_or(V3Error::OracleUnavailable)?;
    if q.price <= 0 {
        return Err(V3Error::OracleUnavailable);
    }
    let now = env.ledger().timestamp();
    if q.timestamp > now || now - q.timestamp > max_age {
        return Err(V3Error::OracleStale);
    }
    let micros = if decimals >= 6 {
        let scale = 10i128
            .checked_pow(decimals - 6)
            .ok_or(V3Error::InvalidEncoding)?;
        q.price / scale
    } else {
        let scale = 10i128
            .checked_pow(6 - decimals)
            .ok_or(V3Error::InvalidEncoding)?;
        q.price.checked_mul(scale).ok_or(V3Error::Overflow)?
    };
    if micros <= 0 {
        return Err(V3Error::OracleUnavailable);
    }
    Ok(UsdPrice {
        micros,
        timestamp: q.timestamp,
    })
}

fn price_of(env: &Env, token: &Address) -> Result<UsdPrice, V3Error> {
    let xlm: Address = get(env, Key::XlmToken)?;
    if *token == xlm {
        let age: u64 = get(env, Key::XlmMaxAge)?;
        return read(env, symbol_short!("XLM"), age);
    }
    let registry: Address = get(env, Key::AssetRegistry)?;
    let cfg = AssetRegistryClient::new(env, &registry)
        .try_get_asset(token)
        .map_err(|_| V3Error::UnknownAsset)?
        .map_err(|_| V3Error::UnknownAsset)?;
    read(env, cfg.oracle_symbol, cfg.max_price_age)
}

#[cfg(feature = "contract")]
#[contract]
pub struct OracleRouter;

#[cfg(feature = "contract")]
#[contractimpl]
impl OracleRouter {
    #[allow(clippy::too_many_arguments)]
    pub fn __constructor(
        env: Env,
        admin: Address,
        reflector: Address,
        reflector_decimals: u32,
        asset_registry: Address,
        xlm_token: Address,
        xlm_max_age: u64,
        max_skew: u64,
    ) {
        if reflector_decimals > MAX_REFLECTOR_DECIMALS {
            panic!("reflector_decimals exceeds maximum");
        }
        let s = env.storage().instance();
        s.set(&Key::Admin, &admin);
        s.set(&Key::Reflector, &reflector);
        s.set(&Key::ReflectorDecimals, &reflector_decimals);
        s.set(&Key::AssetRegistry, &asset_registry);
        s.set(&Key::XlmToken, &xlm_token);
        s.set(&Key::XlmMaxAge, &xlm_max_age);
        s.set(&Key::MaxSkew, &max_skew);
        s.extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
    }

    pub fn price(env: Env, token: Address) -> Result<UsdPrice, V3Error> {
        env.storage()
            .instance()
            .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
        price_of(&env, &token)
    }

    /// Collateral and debt prices from the same or neighbouring oracle updates.
    pub fn pair(
        env: Env,
        collateral: Address,
        debt: Address,
    ) -> Result<(UsdPrice, UsdPrice), V3Error> {
        env.storage()
            .instance()
            .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
        let c = price_of(&env, &collateral)?;
        let d = price_of(&env, &debt)?;
        let skew: u64 = get(&env, Key::MaxSkew)?;
        if c.timestamp.abs_diff(d.timestamp) > skew {
            return Err(V3Error::OracleSkew);
        }
        Ok((c, d))
    }

    pub fn reflector(env: Env) -> Result<Address, V3Error> {
        get(&env, Key::Reflector)
    }

    pub fn xlm_token(env: Env) -> Result<Address, V3Error> {
        get(&env, Key::XlmToken)
    }

    pub fn asset_registry(env: Env) -> Result<Address, V3Error> {
        get(&env, Key::AssetRegistry)
    }

    pub fn set_reflector(env: Env, reflector: Address, decimals: u32) -> Result<(), V3Error> {
        let admin: Address = get(&env, Key::Admin)?;
        admin.require_auth();
        if decimals > MAX_REFLECTOR_DECIMALS {
            return Err(V3Error::InvalidEncoding);
        }
        env.storage().instance().set(&Key::Reflector, &reflector);
        env.storage()
            .instance()
            .set(&Key::ReflectorDecimals, &decimals);
        env.storage()
            .instance()
            .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
        Ok(())
    }

    pub fn extend_ttl(env: Env) {
        env.storage()
            .instance()
            .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
    }
}

#[cfg(test)]
mod tests;
