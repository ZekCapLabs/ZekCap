#![no_std]

pub mod auth;
pub mod storage;

#[cfg(feature = "contract")]
use soroban_sdk::{contract, contractimpl, Env};
use soroban_sdk::{contractevent, Address, BytesN};
#[cfg(feature = "contract")]
use zekcap_protocol_types::{RootRecord, RootStatus, ZekCapError};

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct IssuerUpdated {
    #[topic]
    pub issuer: Address,
    pub enabled: bool,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RootPublished {
    #[topic]
    pub issuer: Address,
    #[topic]
    pub root: BytesN<32>,
    pub version: u32,
    pub valid_from: u64,
    pub valid_until: u64,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RootRevoked {
    #[topic]
    pub caller: Address,
    #[topic]
    pub root: BytesN<32>,
    pub version: u32,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RegistryPausedUpdated {
    pub paused: bool,
}

#[cfg(feature = "contract")]
#[contract]
pub struct CredentialRegistry;

#[cfg(feature = "contract")]
#[contractimpl]
impl CredentialRegistry {
    pub fn __constructor(env: Env, admin: Address) {
        env.storage()
            .instance()
            .set(&storage::DataKey::Admin, &admin);
        env.storage()
            .instance()
            .set(&storage::DataKey::Paused, &false);
        env.storage()
            .instance()
            .set(&storage::DataKey::LatestVersion, &0u32);
        storage::extend_instance(&env);
    }

    pub fn admin(env: Env) -> Result<Address, ZekCapError> {
        storage::get_admin(&env)
    }

    pub fn is_issuer(env: Env, issuer: Address) -> bool {
        storage::is_issuer(&env, &issuer)
    }

    pub fn set_issuer(env: Env, issuer: Address, enabled: bool) -> Result<(), ZekCapError> {
        auth::require_admin(&env)?;
        storage::set_issuer(&env, &issuer, enabled);
        env.events()
            .publish_event(&IssuerUpdated { issuer, enabled });
        Ok(())
    }

    pub fn set_paused(env: Env, paused: bool) -> Result<(), ZekCapError> {
        auth::require_admin(&env)?;
        storage::set_paused(&env, paused);
        env.events()
            .publish_event(&RegistryPausedUpdated { paused });
        Ok(())
    }

    pub fn is_paused(env: Env) -> bool {
        storage::is_paused(&env)
    }

    pub fn publish_root(
        env: Env,
        issuer: Address,
        root: BytesN<32>,
        version: u32,
        valid_from: u64,
        valid_until: u64,
    ) -> Result<(), ZekCapError> {
        if storage::is_paused(&env) {
            return Err(ZekCapError::Paused);
        }
        auth::require_authorized_issuer(&env, &issuer)?;
        auth::validate_root_candidate(&root, valid_from, valid_until)?;

        let latest = storage::get_latest_version(&env);
        if version <= latest {
            return Err(ZekCapError::InvalidState);
        }

        // Forbid reactivating or reusing any previously published root (retired or revoked)
        if env
            .storage()
            .persistent()
            .has(&storage::DataKey::Root(root.clone()))
        {
            return Err(ZekCapError::InvalidState);
        }

        // Immediately retire any prior active root
        if let Some(prev_root) = storage::get_active_root_key(&env) {
            if let Ok(mut prev_record) = storage::get_root_record(&env, &prev_root) {
                if prev_record.status == RootStatus::Active {
                    prev_record.status = RootStatus::Retired;
                    storage::save_root_record(&env, &prev_record);
                }
            }
        }

        let record = RootRecord {
            issuer: issuer.clone(),
            root: root.clone(),
            version,
            valid_from,
            valid_until,
            status: RootStatus::Active,
        };
        storage::save_root_record(&env, &record);
        storage::set_active_root_key(&env, Some(&root));
        storage::set_latest_version(&env, version);
        storage::extend_instance(&env);

        env.events().publish_event(&RootPublished {
            issuer,
            root,
            version,
            valid_from,
            valid_until,
        });
        Ok(())
    }

    pub fn rotate_root(
        env: Env,
        issuer: Address,
        new_root: BytesN<32>,
        version: u32,
        valid_from: u64,
        valid_until: u64,
    ) -> Result<(), ZekCapError> {
        Self::publish_root(env, issuer, new_root, version, valid_from, valid_until)
    }

    pub fn revoke_root(env: Env, caller: Address, root: BytesN<32>) -> Result<(), ZekCapError> {
        let mut record = storage::get_root_record(&env, &root)?;
        auth::require_admin_or_issuer(&env, &caller, &record.issuer)?;

        if record.status == RootStatus::Revoked {
            return Err(ZekCapError::InvalidState);
        }
        record.status = RootStatus::Revoked;
        storage::save_root_record(&env, &record);

        if storage::get_active_root_key(&env).as_ref() == Some(&root) {
            storage::set_active_root_key(&env, None);
        }
        storage::extend_instance(&env);

        env.events().publish_event(&RootRevoked {
            caller,
            root,
            version: record.version,
        });
        Ok(())
    }

    /// Fails closed on paused, revoked, retired, disabled issuer, missing/archived state, or expired epoch.
    pub fn is_active(env: Env, root: BytesN<32>, epoch: u64) -> bool {
        if storage::is_paused(&env) {
            return false;
        }
        let Some(active) = storage::get_active_root_key(&env) else {
            return false;
        };
        if active != root {
            return false;
        }
        let Ok(record) = storage::get_root_record(&env, &root) else {
            return false;
        };
        if record.status != RootStatus::Active {
            return false;
        }
        if !storage::is_issuer(&env, &record.issuer) {
            return false;
        }
        epoch >= record.valid_from && epoch <= record.valid_until
    }

    pub fn get_root(env: Env, root: BytesN<32>) -> Result<RootRecord, ZekCapError> {
        storage::get_root_record(&env, &root)
    }

    pub fn active_root(env: Env) -> Result<RootRecord, ZekCapError> {
        let active = storage::get_active_root_key(&env).ok_or(ZekCapError::InactiveRoot)?;
        storage::get_root_record(&env, &active)
    }

    pub fn extend_ttl(env: Env) {
        storage::extend_instance(&env);
        if let Some(active) = storage::get_active_root_key(&env) {
            storage::extend_persistent_key(&env, &storage::DataKey::Root(active));
        }
    }

    pub fn extend_root_ttl(env: Env, issuer: Address, root: BytesN<32>) {
        storage::extend_instance(&env);
        storage::extend_persistent_key(&env, &storage::DataKey::Issuer(issuer));
        storage::extend_persistent_key(&env, &storage::DataKey::Root(root));
    }
}

#[cfg(test)]
mod tests;
