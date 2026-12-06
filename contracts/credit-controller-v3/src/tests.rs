extern crate std;

use super::*;
use asset_registry::{AssetRegistry, AssetRegistryClient as RegClient};
use credential_registry::{CredentialRegistry, CredentialRegistryClient as CredClient};
use oracle_router::OracleRouter;
use soroban_sdk::testutils::{Address as _, AuthorizedFunction, Ledger};
use soroban_sdk::{contract, contractimpl, Bytes, Symbol};
use tier_policy_registry::{TierPolicyRegistry, TierPolicyRegistryClient as TierClient};
use zekcap_interfaces::v3::{ReflectorAsset, ReflectorPriceData};
use zekcap_protocol_types::v3::{AssetConfig, TierTerms};

const PASSPHRASE: &str = "Test SDF Network ; September 2015";
const DAY: u64 = 86_400;
const UNIT: i128 = 10_000_000; // 7-decimal token

#[contract]
pub struct MockReflector;

#[contractimpl]
impl MockReflector {
    pub fn set(env: Env, feed: Symbol, price: i128, timestamp: u64) {
        let mut m: Map<Symbol, ReflectorPriceData> = env
            .storage()
            .instance()
            .get(&0u32)
            .unwrap_or(Map::new(&env));
        m.set(feed, ReflectorPriceData { price, timestamp });
        env.storage().instance().set(&0u32, &m);
    }
    pub fn lastprice(env: Env, asset: ReflectorAsset) -> Option<ReflectorPriceData> {
        let m: Map<Symbol, ReflectorPriceData> = env.storage().instance().get(&0u32)?;
        match asset {
            ReflectorAsset::Other(s) => m.get(s),
            ReflectorAsset::Stellar(_) => None,
        }
    }
}

/// Unit-test stand-in only: the real verifier is exercised with real proofs in tests/protocol-suite.
#[contract]
pub struct MockVerifier;

#[contractimpl]
impl MockVerifier {
    pub fn set(env: Env, ok: bool) {
        env.storage().instance().set(&0u32, &ok);
    }
    pub fn verify(
        env: Env,
        _proof: Groth16Proof,
        signals: Vec<BytesN<32>>,
    ) -> Result<bool, V3Error> {
        if signals.len() != 18 {
            return Err(V3Error::InvalidEncoding);
        }
        Ok(env.storage().instance().get(&0u32).unwrap_or(true))
    }
    pub fn vk_metadata(env: Env) -> (BytesN<32>, BytesN<32>, u32) {
        (
            BytesN::from_array(&env, &[0; 32]),
            BytesN::from_array(&env, &[0; 32]),
            18,
        )
    }
}

#[contract]
pub struct MockLegacy;

#[contractimpl]
impl MockLegacy {
    pub fn set_exposure(env: Env, credit_id: BytesN<32>, units: i128) {
        env.storage().instance().set(&credit_id, &units);
    }
    pub fn get_credit_domain(env: Env) -> BytesN<32> {
        let mut b = [7u8; 32];
        b[0] = 0;
        BytesN::from_array(&env, &b)
    }
    pub fn get_exposure(env: Env, credit_id: BytesN<32>) -> i128 {
        env.storage().instance().get(&credit_id).unwrap_or(0)
    }
    pub fn is_wallet_linked(_env: Env, _owner: Address, _wallet: Address) -> bool {
        false
    }
}

pub fn terms(tier: u32) -> TierTerms {
    let (c, r, m, apr, g, vol, count) = match tier {
        0 => (15_000, 0, 12_000, 800, 0, 0, 0),
        1 => (13_000, 0, 10_400, 900, 0, 0, 0),
        2 => (10_000, 0, 8_000, 1_000, 0, 1_000, 10),
        3 => (9_000, 1_000, 7_200, 1_100, 1_200, 5_000, 50),
        _ => (7_000, 3_000, 5_600, 1_200, 1_800, 10_000, 100),
    };
    TierTerms {
        collateral_bps: c,
        reserve_bps: r,
        maintenance_bps: m,
        apr_bps: apr,
        guarantee_apr_bps: g,
        min_income: 1,
        max_dti_bps: 10_000,
        min_liquid: 0,
        min_net_assets: 0,
        min_relationship_days: 0,
        required_flags: 1,
        max_risk_ratio_bps: 20_000,
        haircut_bps: 0,
        max_loan_usd: 10_000 * USD,
        min_duration: 7 * DAY,
        max_duration: 180 * DAY,
        min_volume_usd: vol * USD,
        min_count: count,
        history_rule_version: 1,
    }
}

struct T {
    env: Env,
    c: CreditControllerV3Client<'static>,
    reg: RegClient<'static>,
    tiers: TierClient<'static>,
    reflector: MockReflectorClient<'static>,
    verifier: MockVerifierClient<'static>,
    legacy: MockLegacyClient<'static>,
    usdc: Address,
    market_a: Address,
    market_b: Address,
    borrower: Address,
    root: BytesN<32>,
    credit_id: BytesN<32>,
    nonce_seq: core::cell::Cell<u8>,
}

fn fr(env: &Env, seed: u8, salt: u8) -> BytesN<32> {
    let mut b = [seed; 32];
    b[0] = 0;
    b[1] = salt;
    BytesN::from_array(env, &b)
}

fn setup() -> T {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(1_800_000_000);
    let passphrase = String::from_str(&env, PASSPHRASE);
    let nid = env.crypto().sha256(&passphrase.to_bytes()).to_array();
    env.ledger().set_network_id(nid);
    env.cost_estimate().budget().reset_unlimited();

    let admin = Address::generate(&env);
    let cred_id = env.register(CredentialRegistry, (admin.clone(),));
    let cred = CredClient::new(&env, &cred_id);
    cred.set_issuer(&admin, &true);
    let root = fr(&env, 9, 1);
    cred.publish_root(&admin, &root, &1, &0, &u64::MAX);

    let reg_id = env.register(AssetRegistry, (admin.clone(),));
    let reg = RegClient::new(&env, &reg_id);
    let usdc = Address::generate(&env);
    let eurc = Address::generate(&env);
    for (tok, sym, feed) in [(&usdc, "tUSDC", "USDC"), (&eurc, "tEURC", "EURC")] {
        reg.set_asset(&AssetConfig {
            token: tok.clone(),
            symbol: String::from_str(&env, sym),
            decimals: 7,
            oracle_symbol: Symbol::new(&env, feed),
            max_price_age: 900,
            min_loan: 1,
            max_loan: 1_000_000 * UNIT,
            borrow_enabled: true,
            deposit_enabled: true,
            synthetic: true,
        });
    }
    let refl_id = env.register(MockReflector, ());
    let xlm = Address::generate(&env);
    let router_id = env.register(
        OracleRouter,
        (
            admin.clone(),
            refl_id.clone(),
            14u32,
            reg_id.clone(),
            xlm,
            900u64,
            300u64,
        ),
    );
    let tier_id = env.register(TierPolicyRegistry, (admin.clone(),));
    let tiers = TierClient::new(&env, &tier_id);
    let ver_id = env.register(MockVerifier, ());
    let legacy_id = env.register(MockLegacy, ());
    let c_id = env.register(
        CreditControllerV3,
        (
            admin,
            cred_id,
            tier_id,
            ver_id.clone(),
            router_id,
            reg_id,
            legacy_id.clone(),
        ),
    );
    let c = CreditControllerV3Client::new(&env, &c_id);
    c.init_domains(&passphrase);

    let market_a = Address::generate(&env);
    let market_b = Address::generate(&env);
    c.register_market(&market_a, &usdc);
    c.register_market(&market_b, &eurc);
    for m in [&market_a, &market_b] {
        for tier in 0..5u32 {
            let p = tiers.publish(m, &tier, &terms(tier));
            tiers.activate(m, &tier, &p.version);
        }
    }
    let t = T {
        reflector: MockReflectorClient::new(&env, &refl_id),
        verifier: MockVerifierClient::new(&env, &ver_id),
        legacy: MockLegacyClient::new(&env, &legacy_id),
        borrower: Address::generate(&env),
        credit_id: fr(&env, 5, 2),
        root,
        c,
        reg,
        tiers,
        usdc,
        market_a,
        market_b,
        env,
        nonce_seq: core::cell::Cell::new(1),
    };
    t.prices(1.0, 1.0);
    t
}

impl T {
    /// USD price per token for USDC and EURC feeds, stamped now.
    fn prices(&self, usdc: f64, eurc: f64) {
        let now = self.env.ledger().timestamp();
        let p = |x: f64| (x * 1e14) as i128;
        self.reflector
            .set(&Symbol::new(&self.env, "USDC"), &p(usdc), &now);
        self.reflector
            .set(&Symbol::new(&self.env, "EURC"), &p(eurc), &now);
    }

    fn advance(&self, secs: u64) {
        let now = self.env.ledger().timestamp();
        self.env.ledger().set_timestamp(now + secs);
        self.prices(1.0, 1.0);
    }

    fn next_nonce(&self) -> BytesN<32> {
        let n = self.nonce_seq.get();
        self.nonce_seq.set(n.wrapping_add(1));
        fr(&self.env, 3, n)
    }

    fn signals(
        &self,
        market: &Address,
        tier: u32,
        principal: i128,
        duration: u64,
    ) -> (BorrowRequest, PublicSignalsV3) {
        let env = &self.env;
        let now = env.ledger().timestamp();
        let policy = self.tiers.get_active(market, &tier);
        let nonce = self.next_nonce();
        let mut nul = nonce.to_array();
        nul[2] = 0xAA;
        let req = BorrowRequest {
            tier_id: tier,
            principal,
            duration,
            max_xlm: i128::MAX,
            max_interest: i128::MAX,
            max_premium: i128::MAX,
            min_net: 0,
            quote_expiry: now + 600,
        };
        let s = PublicSignalsV3 {
            root: self.root.clone(),
            credit_id: self.credit_id.clone(),
            owner: address_binding(env, &self.borrower),
            allowance_usd: 10_000 * USD,
            policy_hash: policy.hash,
            tier_id: tier,
            market_binding: address_binding(env, market),
            borrower_binding: address_binding(env, &self.borrower),
            principal,
            request_usd: 20_000 * USD,
            prior_risk_usd: 20_000 * USD,
            duration,
            quote_expiry: now + 600,
            nonce,
            nullifier: BytesN::from_array(env, &nul),
            epoch: epoch_from_timestamp(now),
            domain: self.c.get_proof_domain(),
            history_version: self.c.get_history(&self.credit_id).version,
        };
        (req, s)
    }

    fn proof(&self) -> Groth16Proof {
        Groth16Proof {
            a: BytesN::from_array(&self.env, &[1; 64]),
            b: BytesN::from_array(&self.env, &[1; 128]),
            c: BytesN::from_array(&self.env, &[1; 64]),
        }
    }

    fn borrow(
        &self,
        market: &Address,
        loan_id: u64,
        tier: u32,
        usd: i128,
        duration: u64,
    ) -> Result<ReservationV3, V3Error> {
        let (req, s) = self.signals(market, tier, usd * UNIT, duration);
        self.c
            .try_authorize_and_reserve(market, &loan_id, &self.borrower, &req, &self.proof(), &s)
            .map(|r| r.unwrap())
            .map_err(|e| e.unwrap())
    }
}

#[test]
fn reserves_and_requires_market_and_bound_borrower_auth() {
    let t = setup();
    let (req, s) = t.signals(&t.market_a, 0, 3_000 * UNIT, 90 * DAY);
    let r =
        t.c.authorize_and_reserve(&t.market_a, &1, &t.borrower, &req, &t.proof(), &s);
    let auths = t.env.auths();
    let callers: std::vec::Vec<Address> = auths.iter().map(|(a, _)| a.clone()).collect();
    assert!(callers.contains(&t.market_a));
    assert!(callers.contains(&t.borrower));
    let borrower_auth = auths.iter().find(|(a, _)| *a == t.borrower).unwrap();
    match &borrower_auth.1.function {
        AuthorizedFunction::Contract((_, name, args)) => {
            assert_eq!(*name, Symbol::new(&t.env, "authorize_and_reserve"));
            let expected: Vec<soroban_sdk::Val> = (
                t.market_a.clone(),
                t.borrower.clone(),
                req.clone(),
                s.clone(),
            )
                .into_val(&t.env);
            assert_eq!(args.len(), expected.len());
        }
        _ => panic!("borrower auth must be a contract call"),
    }
    assert_eq!(r.principal, 3_000 * UNIT);
    // 3000 at 8% for 90 days, ceil: 59.1780822 tUSDC
    assert_eq!(r.interest, 591_780_822);
    assert_eq!(r.booked_usd, 3_059_178_083);
    assert!(r.count_eligible);
    let h = t.c.get_history(&t.credit_id);
    assert_eq!((h.active_count, h.version), (1, 1));
    assert!(t.c.is_nullifier_used(&s.nullifier));
    assert_eq!(t.c.get_risk_usd(&t.credit_id), 3_059_178_083);
}

#[test]
fn shared_usd_limit_across_assets() {
    let t = setup();
    t.borrow(&t.market_a, 1, 0, 3_000, 90 * DAY).unwrap();
    t.borrow(&t.market_b, 1, 0, 2_500, 180 * DAY).unwrap();
    let risk = t.c.get_risk_usd(&t.credit_id);
    assert!(risk > 5_500 * USD && risk < 5_700 * USD);
    assert_eq!(
        t.borrow(&t.market_b, 2, 0, 5_000, 90 * DAY),
        Err(V3Error::AllowanceExceeded)
    );
    t.c.record_repayment(&t.market_a, &1);
    t.borrow(&t.market_b, 3, 0, 5_000, 90 * DAY).unwrap();
}

#[test]
fn replay_and_stale_history_rejected() {
    let t = setup();
    let (req, s) = t.signals(&t.market_a, 0, 100 * UNIT, 30 * DAY);
    t.c.authorize_and_reserve(&t.market_a, &1, &t.borrower, &req, &t.proof(), &s);
    // Same proof again on another loan id: history moved on, nullifier consumed.
    assert_eq!(
        t.c.try_authorize_and_reserve(&t.market_a, &2, &t.borrower, &req, &t.proof(), &s),
        Err(Ok(V3Error::Replay))
    );
    let (req2, mut s2) = t.signals(&t.market_a, 0, 100 * UNIT, 30 * DAY);
    s2.history_version = 0;
    assert_eq!(
        t.c.try_authorize_and_reserve(&t.market_a, &2, &t.borrower, &req2, &t.proof(), &s2),
        Err(Ok(V3Error::StaleHistory))
    );
    assert_eq!(
        t.c.try_authorize_and_reserve(
            &t.market_a,
            &1,
            &t.borrower,
            &req2,
            &t.proof(),
            &t.signals(&t.market_a, 0, 100 * UNIT, 30 * DAY).1
        ),
        Err(Ok(V3Error::DuplicateLoan))
    );
}

#[test]
fn bindings_request_and_proof_must_match() {
    let t = setup();
    let (req, mut s) = t.signals(&t.market_a, 0, 100 * UNIT, 30 * DAY);
    s.market_binding = address_binding(&t.env, &t.market_b);
    assert_eq!(
        t.c.try_authorize_and_reserve(&t.market_a, &1, &t.borrower, &req, &t.proof(), &s),
        Err(Ok(V3Error::InvalidProof))
    );
    let (mut req, s) = t.signals(&t.market_a, 0, 100 * UNIT, 30 * DAY);
    req.principal += 1;
    assert_eq!(
        t.c.try_authorize_and_reserve(&t.market_a, &1, &t.borrower, &req, &t.proof(), &s),
        Err(Ok(V3Error::InvalidProof))
    );
    let (req, mut s) = t.signals(&t.market_a, 0, 100 * UNIT, 30 * DAY);
    s.policy_hash = t.tiers.get_active(&t.market_a, &1).hash;
    assert_eq!(
        t.c.try_authorize_and_reserve(&t.market_a, &1, &t.borrower, &req, &t.proof(), &s),
        Err(Ok(V3Error::InactivePolicy))
    );
    let (req, mut s) = t.signals(&t.market_a, 0, 100 * UNIT, 30 * DAY);
    s.request_usd = 100 * USD; // smaller than principal plus interest
    assert_eq!(
        t.c.try_authorize_and_reserve(&t.market_a, &1, &t.borrower, &req, &t.proof(), &s),
        Err(Ok(V3Error::RiskBoundExceeded))
    );
    let (req, mut s) = t.signals(&t.market_a, 0, 100 * UNIT, 30 * DAY);
    s.nullifier = BytesN::from_array(&t.env, &[0xff; 32]);
    assert_eq!(
        t.c.try_authorize_and_reserve(&t.market_a, &1, &t.borrower, &req, &t.proof(), &s),
        Err(Ok(V3Error::InvalidEncoding))
    );
    let (req, s) = t.signals(&t.market_a, 0, 100 * UNIT, 3 * DAY);
    assert_eq!(
        t.c.try_authorize_and_reserve(&t.market_a, &1, &t.borrower, &req, &t.proof(), &s),
        Err(Ok(V3Error::InvalidTerms))
    );
    t.verifier.set(&false);
    let (req, s) = t.signals(&t.market_a, 0, 100 * UNIT, 30 * DAY);
    assert_eq!(
        t.c.try_authorize_and_reserve(&t.market_a, &1, &t.borrower, &req, &t.proof(), &s),
        Err(Ok(V3Error::InvalidProof))
    );
    assert!(!t.c.is_nullifier_used(&s.nullifier));
    assert_eq!(t.c.get_history(&t.credit_id).version, 0);
}

#[test]
fn quote_expiry_and_epoch_enforced() {
    let t = setup();
    let (req, s) = t.signals(&t.market_a, 0, 100 * UNIT, 30 * DAY);
    t.env
        .ledger()
        .set_timestamp(t.env.ledger().timestamp() + 601);
    t.prices(1.0, 1.0);
    assert_eq!(
        t.c.try_authorize_and_reserve(&t.market_a, &1, &t.borrower, &req, &t.proof(), &s),
        Err(Ok(V3Error::QuoteExpired))
    );
    let (req, mut s) = t.signals(&t.market_a, 0, 100 * UNIT, 30 * DAY);
    s.epoch -= 1;
    assert_eq!(
        t.c.try_authorize_and_reserve(&t.market_a, &1, &t.borrower, &req, &t.proof(), &s),
        Err(Ok(V3Error::StaleEpoch))
    );
}

#[test]
fn second_wallet_needs_link() {
    let t = setup();
    let wallet = Address::generate(&t.env);
    let (mut req, mut s) = t.signals(&t.market_a, 0, 100 * UNIT, 30 * DAY);
    s.borrower_binding = address_binding(&t.env, &wallet);
    req.min_net = 0;
    assert_eq!(
        t.c.try_authorize_and_reserve(&t.market_a, &1, &wallet, &req, &t.proof(), &s),
        Err(Ok(V3Error::WalletNotLinked))
    );
    t.c.link_wallet(&t.borrower, &wallet);
    assert!(t.c.is_wallet_linked(&t.borrower, &wallet));
    t.c.authorize_and_reserve(&t.market_a, &1, &wallet, &req, &t.proof(), &s);
    t.c.unlink_wallet(&wallet, &t.borrower, &wallet);
    assert!(!t.c.is_wallet_linked(&t.borrower, &wallet));
}

#[test]
fn higher_tiers_unlock_only_through_qualifying_history() {
    let t = setup();
    assert_eq!(
        t.borrow(&t.market_a, 100, 2, 200, 30 * DAY),
        Err(V3Error::TierLocked)
    );
    // 10 qualifying loans of $101: volume 1010 > 1000, count 10.
    for i in 0..10u64 {
        t.borrow(&t.market_a, i, 0, 101, 7 * DAY).unwrap();
        t.advance(7 * DAY);
        t.c.record_repayment(&t.market_a, &i);
    }
    let h = t.c.get_history(&t.credit_id);
    assert_eq!(h.qualifying_count, 10);
    assert_eq!(h.qualified_principal_usd, 1_010 * USD);
    assert_eq!(t.c.max_history_tier(&t.credit_id, &t.market_a), 2);
    t.borrow(&t.market_a, 100, 2, 200, 30 * DAY).unwrap();
    assert_eq!(
        t.borrow(&t.market_a, 101, 3, 200, 30 * DAY),
        Err(V3Error::TierLocked)
    );
}

#[test]
fn anti_farming_rules() {
    let t = setup();
    // Below $100: closes on time but does not qualify.
    t.borrow(&t.market_a, 1, 0, 99, 7 * DAY).unwrap();
    // Second open loan in the same asset is not count-eligible.
    let r2 = t.borrow(&t.market_a, 2, 0, 500, 7 * DAY).unwrap();
    assert!(r2.count_eligible);
    let r3 = t.borrow(&t.market_a, 3, 0, 500, 7 * DAY).unwrap();
    assert!(!r3.count_eligible);
    // Repaid early (held under 7 days): on time, no credit.
    t.advance(DAY);
    t.c.record_repayment(&t.market_a, &2);
    t.advance(6 * DAY);
    t.c.record_repayment(&t.market_a, &1);
    t.c.record_repayment(&t.market_a, &3);
    let h = t.c.get_history(&t.credit_id);
    assert_eq!(h.qualifying_count, 0);
    assert_eq!(h.total_closed, 3);
    assert_eq!(h.late_count, 0);
}

#[test]
fn late_repayment_blocks_clean_record_tiers() {
    let t = setup();
    for i in 0..10u64 {
        t.borrow(&t.market_a, i, 0, 150, 7 * DAY).unwrap();
        t.advance(7 * DAY);
        t.c.record_repayment(&t.market_a, &i);
    }
    t.borrow(&t.market_a, 50, 0, 150, 7 * DAY).unwrap();
    t.advance(8 * DAY);
    // Overdue blocks every new loan.
    assert_eq!(
        t.borrow(&t.market_b, 1, 0, 150, 7 * DAY),
        Err(V3Error::OverdueExposure)
    );
    let r = t.c.record_repayment(&t.market_a, &50);
    assert_eq!(r.status, ReservationStatus::RepaidLate);
    assert_eq!(
        t.borrow(&t.market_a, 51, 2, 150, 7 * DAY),
        Err(V3Error::PastDelinquency)
    );
    t.borrow(&t.market_a, 52, 1, 150, 7 * DAY).unwrap();
}

#[test]
fn shortfall_blocks_until_recovered() {
    let t = setup();
    t.borrow(&t.market_a, 1, 0, 1_000, 30 * DAY).unwrap();
    assert_eq!(
        t.c.try_record_sale(&t.market_a, &1, &false, &(1_001 * UNIT)),
        Err(Ok(V3Error::InvalidState))
    );
    let r = t.c.record_sale(&t.market_a, &1, &false, &(100 * UNIT));
    assert_eq!(r.status, ReservationStatus::Liquidated);
    assert_eq!(
        t.c.try_record_sale(&t.market_a, &1, &false, &0),
        Err(Ok(V3Error::InvalidState))
    );
    assert_eq!(
        t.borrow(&t.market_a, 2, 0, 100, 30 * DAY),
        Err(V3Error::UnresolvedDefault)
    );
    t.c.record_recovery(&t.market_a, &1, &(60 * UNIT));
    assert_eq!(
        t.borrow(&t.market_a, 2, 0, 100, 30 * DAY),
        Err(V3Error::UnresolvedDefault)
    );
    t.c.record_recovery(&t.market_a, &1, &(40 * UNIT));
    t.borrow(&t.market_a, 2, 0, 100, 30 * DAY).unwrap();
    let h = t.c.get_history(&t.credit_id);
    assert_eq!((h.liquidation_count, h.unresolved_defaults), (1, 0));
    assert_eq!(
        t.borrow(&t.market_a, 3, 2, 100, 30 * DAY),
        Err(V3Error::PastDelinquency)
    );
}

#[test]
fn overdue_sale_counts_as_default() {
    let t = setup();
    t.borrow(&t.market_a, 1, 0, 1_000, 7 * DAY).unwrap();
    t.advance(8 * DAY);
    let r = t.c.record_sale(&t.market_a, &1, &true, &0);
    assert_eq!(r.status, ReservationStatus::Defaulted);
    assert_eq!(t.c.get_history(&t.credit_id).default_count, 1);
    assert_eq!(t.c.get_risk_usd(&t.credit_id), 0);
}

#[test]
fn legacy_exposure_counts_in_usd() {
    let t = setup();
    // 9,000 legacy USD test units at 7 decimals.
    t.legacy.set_exposure(&t.credit_id, &(9_000 * UNIT));
    assert_eq!(t.c.get_risk_usd(&t.credit_id), 9_000 * USD);
    assert_eq!(
        t.borrow(&t.market_a, 1, 0, 1_000, 30 * DAY),
        Err(V3Error::AllowanceExceeded)
    );
    t.borrow(&t.market_a, 1, 0, 900, 30 * DAY).unwrap();
}

#[test]
fn price_drop_never_lowers_booked_risk() {
    let t = setup();
    t.borrow(&t.market_b, 1, 0, 1_000, 30 * DAY).unwrap();
    let booked = t.c.get_risk_usd(&t.credit_id);
    t.prices(1.0, 0.5);
    assert_eq!(t.c.get_risk_usd(&t.credit_id), booked);
    t.prices(1.0, 1.2);
    assert!(t.c.get_risk_usd(&t.credit_id) > booked);
}

#[test]
fn eight_loan_cap() {
    let t = setup();
    for i in 0..8u64 {
        t.borrow(&t.market_a, i, 0, 100, 30 * DAY).unwrap();
    }
    assert_eq!(
        t.borrow(&t.market_b, 9, 0, 100, 30 * DAY),
        Err(V3Error::TooManyLoans)
    );
}

#[test]
fn disabled_market_still_settles() {
    let t = setup();
    t.borrow(&t.market_a, 1, 0, 100, 30 * DAY).unwrap();
    t.c.set_market_enabled(&t.market_a, &false);
    assert_eq!(
        t.borrow(&t.market_a, 2, 0, 100, 30 * DAY),
        Err(V3Error::UnknownMarket)
    );
    t.c.record_repayment(&t.market_a, &1);
    assert_eq!(
        t.c.try_record_repayment(&t.market_a, &1),
        Err(Ok(V3Error::InvalidState))
    );
}

#[test]
fn settlement_requires_the_market() {
    let t = setup();
    t.borrow(&t.market_a, 1, 0, 100, 30 * DAY).unwrap();
    t.env.set_auths(&[]);
    assert!(t.c.try_record_repayment(&t.market_a, &1).is_err());
    assert!(t.c.try_record_sale(&t.market_a, &1, &false, &0).is_err());
    t.env.mock_all_auths();
    // Another market cannot close it either: the key is (market, loan_id).
    assert_eq!(
        t.c.try_record_repayment(&t.market_b, &1),
        Err(Ok(V3Error::InvalidState))
    );
}

#[test]
fn init_domains_checks_network_and_reuses_credit_domain() {
    let t = setup();
    assert_eq!(t.c.get_credit_domain(), t.legacy.get_credit_domain());
    let again = t.c.init_domains(&String::from_str(&t.env, PASSPHRASE));
    assert_eq!(again, t.c.get_proof_domain());
    assert_eq!(
        t.c.try_init_domains(&String::from_str(
            &t.env,
            "Public Global Stellar Network ; September 2015"
        )),
        Err(Ok(V3Error::InvalidEncoding))
    );
    let _ = Bytes::new(&t.env);
}

#[test]
fn asset_registry_disabled_and_loan_bounds_enforced() {
    let t = setup();
    // Set min_loan = 10 * UNIT and max_loan = 1_000 * UNIT
    t.reg.set_asset(&AssetConfig {
        token: t.usdc.clone(),
        symbol: String::from_str(&t.env, "tUSDC"),
        decimals: 7,
        oracle_symbol: Symbol::new(&t.env, "USDC"),
        max_price_age: 900,
        min_loan: 10 * UNIT,
        max_loan: 1_000 * UNIT,
        borrow_enabled: true,
        deposit_enabled: true,
        synthetic: true,
    });
    assert_eq!(
        t.borrow(&t.market_a, 1, 0, 1, 30 * DAY),
        Err(V3Error::InvalidAmount)
    );
    assert_eq!(
        t.borrow(&t.market_a, 2, 0, 1_500, 30 * DAY),
        Err(V3Error::InvalidAmount)
    );
    t.reg.set_enabled(&t.usdc, &false, &true);
    assert_eq!(
        t.borrow(&t.market_a, 3, 0, 100, 30 * DAY),
        Err(V3Error::AssetDisabled)
    );
}
