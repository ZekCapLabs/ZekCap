#![no_std]
//! Allowlist of V3 debt assets keyed by token contract address, never by ticker (spec 5.1).

#[cfg(feature = "contract")]
use soroban_sdk::{contract, contractimpl};
use soroban_sdk::{contractevent, contracttype, Address, Env, Vec};
use zekcap_protocol_types::v3::{AssetConfig, V3Error};

const TTL_THRESHOLD: u32 = 120_960;
const TTL_EXTEND_TO: u32 = 2_592_000;
const MAX_PRICE_AGE_CAP: u64 = 3_600;

#[derive(Clone)]
#[contracttype]
enum Key {
    Admin,
    Assets,
    Asset(Address),
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AssetConfigured {
    #[topic]
    pub token: Address,
    pub borrow_enabled: bool,
    pub deposit_enabled: bool,
    pub synthetic: bool,
}

fn admin(env: &Env) -> Result<Address, V3Error> {
    env.storage()
        .instance()
        .get(&Key::Admin)
        .ok_or(V3Error::NotInitialized)
}

fn bump(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
}

pub fn validate(cfg: &AssetConfig) -> Result<(), V3Error> {
    if cfg.decimals > 18
        || cfg.max_price_age == 0
        || cfg.max_price_age > MAX_PRICE_AGE_CAP
        || cfg.min_loan <= 0
        || cfg.max_loan < cfg.min_loan
        || cfg.max_loan > u64::MAX as i128
    {
        return Err(V3Error::InvalidTerms);
    }
    Ok(())
}

#[cfg(feature = "contract")]
#[contract]
pub struct AssetRegistry;

#[cfg(feature = "contract")]
#[contractimpl]
impl AssetRegistry {
    pub fn __constructor(env: Env, admin: Address) {
        env.storage().instance().set(&Key::Admin, &admin);
        env.storage()
            .instance()
            .set(&Key::Assets, &Vec::<Address>::new(&env));
        bump(&env);
    }

    pub fn admin(env: Env) -> Result<Address, V3Error> {
        admin(&env)
    }

    /// Adds or updates an asset. `ctg wire` repeats it on every deploy, so writing the same config
    /// again is a no-op.
    pub fn set_asset(env: Env, cfg: AssetConfig) -> Result<(), V3Error> {
        admin(&env)?.require_auth();
        validate(&cfg)?;
        let key = Key::Asset(cfg.token.clone());
        let store = env.storage().persistent();
        if store.get::<_, AssetConfig>(&key) == Some(cfg.clone()) {
            store.extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
            return Ok(());
        }
        if !store.has(&key) {
            let mut list: Vec<Address> = env
                .storage()
                .instance()
                .get(&Key::Assets)
                .unwrap_or(Vec::new(&env));
            list.push_back(cfg.token.clone());
            env.storage().instance().set(&Key::Assets, &list);
        }
        store.set(&key, &cfg);
        store.extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
        bump(&env);
        env.events().publish_event(&AssetConfigured {
            token: cfg.token,
            borrow_enabled: cfg.borrow_enabled,
            deposit_enabled: cfg.deposit_enabled,
            synthetic: cfg.synthetic,
        });
        Ok(())
    }

    pub fn set_enabled(
        env: Env,
        token: Address,
        borrow: bool,
        deposit: bool,
    ) -> Result<(), V3Error> {
        admin(&env)?.require_auth();
        let mut cfg = Self::get_asset(env.clone(), token)?;
        cfg.borrow_enabled = borrow;
        cfg.deposit_enabled = deposit;
        let key = Key::Asset(cfg.token.clone());
        env.storage().persistent().set(&key, &cfg);
        env.storage()
            .persistent()
            .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
        bump(&env);
        env.events().publish_event(&AssetConfigured {
            token: cfg.token,
            borrow_enabled: borrow,
            deposit_enabled: deposit,
            synthetic: cfg.synthetic,
        });
        Ok(())
    }

    /// Fails closed: an unknown or archived token is `UnknownAsset`, never a default config.
    pub fn get_asset(env: Env, token: Address) -> Result<AssetConfig, V3Error> {
        let key = Key::Asset(token);
        let cfg: AssetConfig = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(V3Error::UnknownAsset)?;
        env.storage()
            .persistent()
            .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
        Ok(cfg)
    }

    pub fn assets(env: Env) -> Vec<Address> {
        env.storage()
            .instance()
            .get(&Key::Assets)
            .unwrap_or(Vec::new(&env))
    }

    pub fn extend_ttl(env: Env) {
        bump(&env);
    }

    pub fn extend_asset_ttl(env: Env, token: Address) -> Result<(), V3Error> {
        let key = Key::Asset(token);
        if !env.storage().persistent().has(&key) {
            return Err(V3Error::UnknownAsset);
        }
        env.storage()
            .persistent()
            .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
        bump(&env);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use soroban_sdk::{testutils::Address as _, String, Symbol};

    fn cfg(env: &Env, token: &Address) -> AssetConfig {
        AssetConfig {
            token: token.clone(),
            symbol: String::from_str(env, "tUSDC"),
            decimals: 7,
            oracle_symbol: Symbol::new(env, "USDC"),
            max_price_age: 900,
            min_loan: 10_000_000,
            max_loan: 100_000 * 10_000_000,
            borrow_enabled: true,
            deposit_enabled: true,
            synthetic: true,
        }
    }

    #[test]
    fn admin_sets_and_reads_by_address() {
        let env = Env::default();
        env.mock_all_auths();
        let admin = Address::generate(&env);
        let id = env.register(AssetRegistry, (admin.clone(),));
        let c = AssetRegistryClient::new(&env, &id);
        let token = Address::generate(&env);
        c.set_asset(&cfg(&env, &token));
        c.set_asset(&cfg(&env, &token));
        assert_eq!(c.assets().len(), 1);
        assert_eq!(c.get_asset(&token).decimals, 7);
        assert_eq!(
            c.try_get_asset(&Address::generate(&env)),
            Err(Ok(V3Error::UnknownAsset))
        );
    }

    #[test]
    fn rejects_bad_bounds_and_non_admin() {
        let env = Env::default();
        let admin = Address::generate(&env);
        let id = env.register(AssetRegistry, (admin.clone(),));
        let c = AssetRegistryClient::new(&env, &id);
        let token = Address::generate(&env);
        // No auth mocked: the admin signature is missing.
        assert!(c.try_set_asset(&cfg(&env, &token)).is_err());
        env.mock_all_auths();
        let mut bad = cfg(&env, &token);
        bad.max_loan = 1;
        assert_eq!(c.try_set_asset(&bad), Err(Ok(V3Error::InvalidTerms)));
        let mut stale = cfg(&env, &token);
        stale.max_price_age = 0;
        assert_eq!(c.try_set_asset(&stale), Err(Ok(V3Error::InvalidTerms)));
    }

    #[test]
    fn h11_persistent_asset_and_instance_ttls_extend_properly() {
        use soroban_sdk::testutils::{
            storage::{Instance as _, Persistent as _},
            Ledger,
        };
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().set_sequence_number(100);
        let id = env.register(AssetRegistry, (Address::generate(&env),));
        let c = AssetRegistryClient::new(&env, &id);
        let token = Address::generate(&env);
        c.set_asset(&cfg(&env, &token));

        env.ledger().set_sequence_number(2_550_000);
        c.extend_asset_ttl(&token);
        env.as_contract(&id, || {
            assert!(env.storage().persistent().get_ttl(&Key::Asset(token)) >= TTL_EXTEND_TO);
            assert!(env.storage().instance().get_ttl() >= TTL_EXTEND_TO);
        });
    }
}
