#![no_std]

pub mod storage;
pub mod validation;

#[cfg(feature = "contract")]
use soroban_sdk::{contract, contractimpl, Env};
use soroban_sdk::{contractevent, Address, BytesN};
#[cfg(feature = "contract")]
use zekcap_protocol_types::{Policy, PolicyTerms, ZekCapError};

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MarketOwnerUpdated {
    #[topic]
    pub market: Address,
    #[topic]
    pub owner: Address,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PolicyPublished {
    #[topic]
    pub market: Address,
    pub version: u32,
    pub hash: BytesN<32>,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PolicyActivated {
    #[topic]
    pub market: Address,
    pub version: u32,
    pub hash: BytesN<32>,
}

#[cfg(feature = "contract")]
#[contract]
pub struct PolicyRegistry;

#[cfg(feature = "contract")]
#[contractimpl]
impl PolicyRegistry {
    pub fn __constructor(env: Env, admin: Address) {
        env.storage()
            .instance()
            .set(&storage::DataKey::Admin, &admin);
        storage::extend_instance(&env);
    }

    pub fn admin(env: Env) -> Result<Address, ZekCapError> {
        storage::get_admin(&env)
    }

    pub fn get_market_owner(env: Env, market: Address) -> Result<Address, ZekCapError> {
        storage::get_market_owner(&env, &market).ok_or(ZekCapError::UnknownMarket)
    }

    pub fn register_market_owner(
        env: Env,
        market: Address,
        owner: Address,
    ) -> Result<(), ZekCapError> {
        validation::require_admin(&env)?;
        storage::set_market_owner(&env, &market, &owner);
        env.events()
            .publish_event(&MarketOwnerUpdated { market, owner });
        Ok(())
    }

    pub fn publish_policy(
        env: Env,
        market: Address,
        terms: PolicyTerms,
    ) -> Result<Policy, ZekCapError> {
        validation::require_market_authority(&env, &market)?;

        let prev_latest = storage::get_latest_version(&env, &market);
        let version = prev_latest.checked_add(1).ok_or(ZekCapError::Overflow)?;

        // Never overwrite an existing policy version
        if storage::get_policy(&env, &market, version).is_ok() {
            return Err(ZekCapError::InvalidState);
        }

        let hash = validation::validate_and_hash_terms(&env, &market, version, &terms)?;
        let policy = Policy {
            market: market.clone(),
            version,
            min_income: terms.min_income,
            max_dti_bps: terms.max_dti_bps,
            min_assets: terms.min_assets,
            collateral_bps: terms.collateral_bps,
            apr_bps: terms.apr_bps,
            duration_seconds: terms.duration_seconds,
            max_principal: terms.max_principal,
            hash: hash.clone(),
            active: false,
        };

        storage::save_policy(&env, &policy);
        storage::set_latest_version(&env, &market, version);
        storage::extend_instance(&env);

        env.events().publish_event(&PolicyPublished {
            market,
            version,
            hash,
        });
        Ok(policy)
    }

    pub fn activate_policy(env: Env, market: Address, version: u32) -> Result<Policy, ZekCapError> {
        validation::require_market_authority(&env, &market)?;

        if let Some(prev_active) = storage::get_active_version(&env, &market) {
            if prev_active != version {
                if let Ok(mut prev) = storage::get_policy(&env, &market, prev_active) {
                    prev.active = false;
                    storage::save_policy(&env, &prev);
                }
            }
        }

        let mut target = storage::get_policy(&env, &market, version)?;
        if target.market != market {
            return Err(ZekCapError::InvalidState);
        }
        target.active = true;
        storage::save_policy(&env, &target);
        storage::set_active_version(&env, &market, version);
        storage::extend_instance(&env);

        env.events().publish_event(&PolicyActivated {
            market,
            version,
            hash: target.hash.clone(),
        });
        Ok(target)
    }

    pub fn get_active_policy(env: Env, market: Address) -> Result<Policy, ZekCapError> {
        let ver = storage::get_active_version(&env, &market).ok_or(ZekCapError::InactivePolicy)?;
        let policy = storage::get_policy(&env, &market, ver)?;
        if !policy.active || policy.market != market {
            return Err(ZekCapError::InactivePolicy);
        }
        Ok(policy)
    }

    pub fn get_policy(env: Env, market: Address, version: u32) -> Result<Policy, ZekCapError> {
        storage::get_policy(&env, &market, version)
    }

    pub fn extend_ttl(env: Env) {
        storage::extend_instance(&env);
    }

    pub fn extend_market_policy_ttl(env: Env, market: Address, version: u32) {
        storage::extend_instance(&env);
        storage::extend_persistent_key(&env, &storage::DataKey::MarketOwner(market.clone()));
        storage::extend_persistent_key(&env, &storage::DataKey::LatestVersion(market.clone()));
        storage::extend_persistent_key(&env, &storage::DataKey::ActiveVersion(market.clone()));
        storage::extend_persistent_key(
            &env,
            &storage::DataKey::Policy(storage::MarketPolicyKey { market, version }),
        );
    }
}

#[cfg(test)]
mod tests;
