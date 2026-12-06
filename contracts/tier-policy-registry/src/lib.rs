#![no_std]
//! Immutable, versioned tier policies per (market, tier). The policy hash is computed here, on-chain,
//! from every term, so a market or admin cannot publish a hash that does not match its terms.

#[cfg(feature = "contract")]
use soroban_sdk::{contract, contractimpl};
use soroban_sdk::{contractevent, contracttype, Address, BytesN, Env};
use zekcap_protocol_types::v3::{TierPolicy, TierTerms, V3Error, BPS, TIER_COUNT};
use zekcap_sdk::{address_binding, compute_tier_policy_hash};

const TTL_THRESHOLD: u32 = 120_960;
const TTL_EXTEND_TO: u32 = 2_592_000;
const MAX_DURATION: u64 = 365 * 86_400;

#[derive(Clone)]
#[contracttype]
pub struct TierKey {
    pub market: Address,
    pub tier_id: u32,
}

#[derive(Clone)]
#[contracttype]
pub struct VersionKey {
    pub market: Address,
    pub tier_id: u32,
    pub version: u32,
}

#[derive(Clone)]
#[contracttype]
enum Key {
    Admin,
    Latest(TierKey),
    Active(TierKey),
    Policy(VersionKey),
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PolicyActivated {
    #[topic]
    pub market: Address,
    #[topic]
    pub tier_id: u32,
    pub version: u32,
    pub hash: BytesN<32>,
}

fn admin(env: &Env) -> Result<Address, V3Error> {
    env.storage()
        .instance()
        .get(&Key::Admin)
        .ok_or(V3Error::NotInitialized)
}

fn money(v: i128) -> bool {
    (0..=u64::MAX as i128).contains(&v)
}

/// Bounds every term so the circuit's fixed bit widths always hold.
pub fn validate(t: &TierTerms) -> Result<(), V3Error> {
    let expected_reserve = 10_000u32.saturating_sub(t.collateral_bps);
    let ok = t.collateral_bps >= 1_000
        && t.collateral_bps <= 30_000
        && t.reserve_bps == expected_reserve
        && t.maintenance_bps > 0
        && t.maintenance_bps < t.collateral_bps
        && t.apr_bps as i128 <= BPS
        && t.guarantee_apr_bps as i128 <= BPS
        && (t.reserve_bps == 0) == (t.guarantee_apr_bps == 0)
        && t.max_dti_bps as i128 <= BPS
        && t.max_risk_ratio_bps <= 30_000
        && t.max_risk_ratio_bps > 0
        && t.haircut_bps as i128 <= BPS
        && t.required_flags < 256
        && money(t.min_income)
        && t.min_income > 0
        && money(t.min_liquid)
        && money(t.min_net_assets)
        && money(t.min_volume_usd)
        && money(t.max_loan_usd)
        && t.max_loan_usd > 0
        && t.min_duration > 0
        && t.min_duration <= t.max_duration
        && t.max_duration <= MAX_DURATION
        && t.min_relationship_days <= 36_500
        && t.history_rule_version > 0;
    if ok {
        Ok(())
    } else {
        Err(V3Error::InvalidTerms)
    }
}

#[cfg(feature = "contract")]
#[contract]
pub struct TierPolicyRegistry;

#[cfg(feature = "contract")]
#[contractimpl]
impl TierPolicyRegistry {
    pub fn __constructor(env: Env, admin: Address) {
        env.storage().instance().set(&Key::Admin, &admin);
        env.storage()
            .instance()
            .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
    }

    pub fn admin(env: Env) -> Result<Address, V3Error> {
        admin(&env)
    }

    /// Publishes the next version of a tier policy and makes it active. Historical versions are
    /// never overwritten. Publishing terms equal to the active version is a no-op, so `ctg wire`
    /// can repeat it.
    pub fn publish(
        env: Env,
        market: Address,
        tier_id: u32,
        terms: TierTerms,
    ) -> Result<TierPolicy, V3Error> {
        admin(&env)?.require_auth();
        if tier_id >= TIER_COUNT {
            return Err(V3Error::InvalidTerms);
        }
        validate(&terms)?;
        let tk = TierKey {
            market: market.clone(),
            tier_id,
        };
        let store = env.storage().persistent();
        if let Ok(active) = Self::get_active(env.clone(), market.clone(), tier_id) {
            if active.terms == terms {
                return Ok(active);
            }
        }
        let version: u32 = store.get::<_, u32>(&Key::Latest(tk.clone())).unwrap_or(0) + 1;
        let hash = compute_tier_policy_hash(
            &env,
            &address_binding(&env, &market),
            tier_id,
            version,
            &terms,
        )
        .map_err(|_| V3Error::InvalidTerms)?;
        let policy = TierPolicy {
            market: market.clone(),
            tier_id,
            version,
            terms,
            hash: hash.clone(),
            active: true,
        };
        let vk = Key::Policy(VersionKey {
            market: market.clone(),
            tier_id,
            version,
        });
        store.set(&vk, &policy);
        store.set(&Key::Latest(tk.clone()), &version);
        store.set(&Key::Active(tk.clone()), &version);
        for k in [vk, Key::Latest(tk.clone()), Key::Active(tk)] {
            store.extend_ttl(&k, TTL_THRESHOLD, TTL_EXTEND_TO);
        }
        env.storage()
            .instance()
            .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
        env.events().publish_event(&PolicyActivated {
            market,
            tier_id,
            version,
            hash,
        });
        Ok(policy)
    }

    /// Switches the active version back or forth among published ones.
    pub fn activate(
        env: Env,
        market: Address,
        tier_id: u32,
        version: u32,
    ) -> Result<TierPolicy, V3Error> {
        admin(&env)?.require_auth();
        let p = Self::get_policy(env.clone(), market.clone(), tier_id, version)?;
        let tk = TierKey {
            market: market.clone(),
            tier_id,
        };
        let ak = Key::Active(tk);
        env.storage().persistent().set(&ak, &version);
        env.storage()
            .persistent()
            .extend_ttl(&ak, TTL_THRESHOLD, TTL_EXTEND_TO);
        env.storage()
            .instance()
            .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
        env.events().publish_event(&PolicyActivated {
            market,
            tier_id,
            version,
            hash: p.hash.clone(),
        });
        Ok(TierPolicy { active: true, ..p })
    }

    pub fn get_active(env: Env, market: Address, tier_id: u32) -> Result<TierPolicy, V3Error> {
        let tk = TierKey {
            market: market.clone(),
            tier_id,
        };
        let key = Key::Active(tk);
        let version: u32 = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(V3Error::InactivePolicy)?;
        env.storage()
            .persistent()
            .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
        let p = Self::get_policy(env, market, tier_id, version)?;
        Ok(TierPolicy { active: true, ..p })
    }

    pub fn get_policy(
        env: Env,
        market: Address,
        tier_id: u32,
        version: u32,
    ) -> Result<TierPolicy, V3Error> {
        let key = Key::Policy(VersionKey {
            market: market.clone(),
            tier_id,
            version,
        });
        let mut p: TierPolicy = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(V3Error::InactivePolicy)?;
        env.storage()
            .persistent()
            .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
        let active: Option<u32> = env
            .storage()
            .persistent()
            .get(&Key::Active(TierKey { market, tier_id }));
        p.active = active == Some(version);
        Ok(p)
    }

    pub fn extend_ttl(env: Env) {
        env.storage()
            .instance()
            .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
    }

    pub fn extend_policy_ttl(
        env: Env,
        market: Address,
        tier_id: u32,
        version: u32,
    ) -> Result<(), V3Error> {
        let vk = Key::Policy(VersionKey {
            market: market.clone(),
            tier_id,
            version,
        });
        if !env.storage().persistent().has(&vk) {
            return Err(V3Error::InactivePolicy);
        }
        let tk = TierKey { market, tier_id };
        let store = env.storage().persistent();
        store.extend_ttl(&vk, TTL_THRESHOLD, TTL_EXTEND_TO);
        for k in [Key::Latest(tk.clone()), Key::Active(tk)] {
            if store.has(&k) {
                store.extend_ttl(&k, TTL_THRESHOLD, TTL_EXTEND_TO);
            }
        }
        env.storage()
            .instance()
            .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use soroban_sdk::testutils::Address as _;

    pub fn quartz() -> TierTerms {
        TierTerms {
            collateral_bps: 15_000,
            reserve_bps: 0,
            maintenance_bps: 12_000,
            apr_bps: 800,
            guarantee_apr_bps: 0,
            min_income: 500_000_000,
            max_dti_bps: 5_000,
            min_liquid: 500_000_000,
            min_net_assets: 0,
            min_relationship_days: 0,
            required_flags: 1,
            max_risk_ratio_bps: 20_000,
            haircut_bps: 0,
            max_loan_usd: 10_000_000_000,
            min_duration: 7 * 86_400,
            max_duration: 180 * 86_400,
            min_volume_usd: 0,
            min_count: 0,
            history_rule_version: 1,
        }
    }

    #[test]
    fn versions_are_immutable_and_hash_is_onchain() {
        let env = Env::default();
        env.mock_all_auths();
        let admin = Address::generate(&env);
        let id = env.register(TierPolicyRegistry, (admin,));
        let c = TierPolicyRegistryClient::new(&env, &id);
        let m = Address::generate(&env);
        let v1 = c.publish(&m, &0, &quartz());
        assert_eq!(v1.version, 1);
        assert_eq!(c.publish(&m, &0, &quartz()).version, 1);
        let mut t2 = quartz();
        t2.apr_bps = 900;
        let v2 = c.publish(&m, &0, &t2);
        assert_eq!(v2.version, 2);
        assert_ne!(v1.hash, v2.hash);
        assert_eq!(c.get_policy(&m, &0, &1).terms, quartz());
        assert!(!c.get_policy(&m, &0, &1).active);
        c.activate(&m, &0, &1);
        assert_eq!(c.get_active(&m, &0).version, 1);
        assert_eq!(c.try_get_active(&m, &3), Err(Ok(V3Error::InactivePolicy)));
    }

    #[test]
    fn rejects_inconsistent_terms() {
        let env = Env::default();
        env.mock_all_auths();
        let id = env.register(TierPolicyRegistry, (Address::generate(&env),));
        let c = TierPolicyRegistryClient::new(&env, &id);
        let m = Address::generate(&env);
        let mut t = quartz();
        t.collateral_bps = 9_000; // reserve must then be 1000 and guarantee APR non-zero
        assert_eq!(c.try_publish(&m, &3, &t), Err(Ok(V3Error::InvalidTerms)));
        t.reserve_bps = 1_000;
        t.guarantee_apr_bps = 1_200;
        t.maintenance_bps = 7_200;
        assert_eq!(c.publish(&m, &3, &t).version, 1);
        assert_eq!(
            c.try_publish(&m, &5, &quartz()),
            Err(Ok(V3Error::InvalidTerms))
        );
    }

    #[test]
    fn h11_activate_and_extend_policy_ttl_restore_persistent_and_instance() {
        use soroban_sdk::testutils::{
            storage::{Instance as _, Persistent as _},
            Ledger,
        };
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().set_sequence_number(100);
        let id = env.register(TierPolicyRegistry, (Address::generate(&env),));
        let c = TierPolicyRegistryClient::new(&env, &id);
        let m = Address::generate(&env);
        c.publish(&m, &0, &quartz());
        let mut t2 = quartz();
        t2.apr_bps = 900;
        c.publish(&m, &0, &t2);

        env.ledger().set_sequence_number(2_550_000);
        c.activate(&m, &0, &1);
        c.extend_policy_ttl(&m, &0, &1);
        env.as_contract(&id, || {
            let store = env.storage().persistent();
            let tk = TierKey {
                market: m.clone(),
                tier_id: 0,
            };
            assert!(store.get_ttl(&Key::Active(tk.clone())) >= TTL_EXTEND_TO);
            assert!(store.get_ttl(&Key::Latest(tk)) >= TTL_EXTEND_TO);
            assert!(
                store.get_ttl(&Key::Policy(VersionKey {
                    market: m,
                    tier_id: 0,
                    version: 1,
                })) >= TTL_EXTEND_TO
            );
            assert!(env.storage().instance().get_ttl() >= TTL_EXTEND_TO);
        });
    }
}
