//! Market V3 against real registries, the real V3 verifier, real vaults and real CreditAuthorizationV3
//! proofs (crates/test-utils/src/v3.rs). Only Reflector and the V1 controller are stand-ins.
extern crate std;

use super::*;
use asset_registry::{AssetRegistry, AssetRegistryClient as RegClient};
use credential_registry::{CredentialRegistry, CredentialRegistryClient as CredClient};
use credit_controller_v3::{CreditControllerV3, CreditControllerV3Client as CtlClient};
use lending_vault::{LendingVault, LendingVaultClient as VaultClient};
use oracle_router::OracleRouter;
use soroban_sdk::testutils::{Address as _, AuthorizedFunction, Ledger};
use soroban_sdk::token::{StellarAssetClient, TokenClient};
use soroban_sdk::{contract, contractimpl, BytesN, Map, String, Symbol};
use tier_policy_registry::{TierPolicyRegistry, TierPolicyRegistryClient as TierClient};
use zekcap_interfaces::v3::{ReflectorAsset, ReflectorPriceData};
use zekcap_protocol_types::v3::{AssetConfig, Tranche};
use zekcap_test_utils::v3::*;
use zk_verifier_v3::ZkVerifierV3;

const U: i128 = 10_000_000;
const DAY: u64 = 86_400;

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

/// Stand-in for the deployed V1 controller: its credit domain and legacy exposure.
#[contract]
pub struct MockLegacy;

#[contractimpl]
impl MockLegacy {
    pub fn get_credit_domain(env: Env) -> BytesN<32> {
        bytes32(&env, V3_CREDIT_DOMAIN_HEX)
    }
    pub fn get_exposure(_env: Env, _credit_id: BytesN<32>) -> i128 {
        0
    }
    pub fn is_wallet_linked(_env: Env, _owner: Address, _wallet: Address) -> bool {
        false
    }
}

struct F {
    env: Env,
    ctl: CtlClient<'static>,
    usdc_m: LendingMarketV3Client<'static>,
    eurc_m: LendingMarketV3Client<'static>,
    usdc_v: VaultClient<'static>,
    refl: MockReflectorClient<'static>,
    xlm: Address,
    usdc: Address,
    eurc: Address,
    borrower: Address,
    tiers: TierClient<'static>,
}

impl F {
    fn price(&self, xlm: f64) {
        let now = self.env.ledger().timestamp();
        let p = |x: f64| (x * 1e14) as i128;
        self.refl.set(&Symbol::new(&self.env, "XLM"), &p(xlm), &now);
        self.refl
            .set(&Symbol::new(&self.env, "USDC"), &p(1.0), &now);
        self.refl
            .set(&Symbol::new(&self.env, "EURC"), &p(1.0), &now);
    }
    fn advance(&self, secs: u64, xlm: f64) {
        let now = self.env.ledger().timestamp();
        self.env.ledger().set_timestamp(now + secs);
        self.price(xlm);
    }
    fn tok(&self, a: &Address) -> TokenClient<'static> {
        TokenClient::new(&self.env, a)
    }
    fn borrow_a(&self) -> LoanV3 {
        self.usdc_m.borrow(
            &self.borrower,
            &request_a(),
            &proof_a(&self.env),
            &signals_a(&self.env),
        )
    }
}

fn setup() -> F {
    let env = Env::default();
    env.mock_all_auths();
    env.cost_estimate().budget().reset_unlimited();
    env.ledger().set_timestamp(V3_LEDGER_TS);
    let nid = env
        .crypto()
        .sha256(&soroban_sdk::Bytes::from_slice(
            &env,
            b"Test SDF Network ; September 2015",
        ))
        .to_array();
    env.ledger().set_network_id(nid);

    let admin = Address::generate(&env);
    let xlm = env
        .register_stellar_asset_contract_v2(Address::generate(&env))
        .address();
    let usdc = env
        .register_stellar_asset_contract_v2(admin.clone())
        .address();
    let eurc = env
        .register_stellar_asset_contract_v2(admin.clone())
        .address();

    let cred_id = env.register(CredentialRegistry, (admin.clone(),));
    let cred = CredClient::new(&env, &cred_id);
    cred.set_issuer(&admin, &true);
    cred.publish_root(
        &admin,
        &bytes32(&env, V3_ROOT_HEX),
        &1,
        &0,
        &(V3_EPOCH + 1_000),
    );

    let reg_id = env.register(AssetRegistry, (admin.clone(),));
    let reg = RegClient::new(&env, &reg_id);
    for (tok, sym, feed) in [(&usdc, "tUSDC", "USDC"), (&eurc, "tEURC", "EURC")] {
        reg.set_asset(&AssetConfig {
            token: tok.clone(),
            symbol: String::from_str(&env, sym),
            decimals: 7,
            oracle_symbol: Symbol::new(&env, feed),
            max_price_age: 900,
            min_loan: U,
            max_loan: 10_000 * U,
            borrow_enabled: true,
            deposit_enabled: true,
            synthetic: true,
        });
    }
    let refl_id = env.register(MockReflector, ());
    let router = env.register(
        OracleRouter,
        (
            admin.clone(),
            refl_id.clone(),
            14u32,
            reg_id.clone(),
            xlm.clone(),
            900u64,
            300u64,
        ),
    );
    let tier_id = env.register(TierPolicyRegistry, (admin.clone(),));
    let tiers = TierClient::new(&env, &tier_id);
    let verifier = env.register(ZkVerifierV3, ());
    let legacy = env.register(MockLegacy, ());
    let ctl_id = env.register(
        CreditControllerV3,
        (
            admin.clone(),
            cred_id,
            tier_id.clone(),
            verifier,
            router.clone(),
            reg_id,
            legacy,
        ),
    );
    let ctl = CtlClient::new(&env, &ctl_id);
    ctl.init_domains(&String::from_str(&env, "Test SDF Network ; September 2015"));

    let mk = |market_addr: &str, debt: &Address| {
        let vault_id = env.register(LendingVault, (admin.clone(), debt.clone()));
        let m = addr(&env, market_addr);
        env.register_at(
            &m,
            LendingMarketV3,
            (
                admin.clone(),
                ctl_id.clone(),
                vault_id.clone(),
                router.clone(),
                tier_id.clone(),
                xlm.clone(),
                debt.clone(),
                7u32,
                500u32,
                1_800u64,
            ),
        );
        let v = VaultClient::new(&env, &vault_id);
        v.set_market(&m);
        ctl.register_market(&m, debt);
        for t in 0..5u32 {
            let p = tiers.publish(&m, &t, &tier_terms(t));
            tiers.activate(&m, &t, &p.version);
        }
        let lp = Address::generate(&env);
        StellarAssetClient::new(&env, debt).mint(&lp, &(30_000 * U));
        v.deposit(&lp, &Tranche::Senior, &(25_000 * U), &0);
        v.deposit(&lp, &Tranche::Junior, &(5_000 * U), &0);
        (LendingMarketV3Client::new(&env, &m), v)
    };
    let (usdc_m, usdc_v) = mk(V3_MARKET_TUSDC, &usdc);
    let (eurc_m, _) = mk(V3_MARKET_TEURC, &eurc);
    let borrower = addr(&env, V3_BORROWER);
    StellarAssetClient::new(&env, &xlm).mint(&borrower, &(200_000 * U));
    let f = F {
        refl: MockReflectorClient::new(&env, &refl_id),
        env,
        ctl,
        usdc_m,
        eurc_m,
        usdc_v,
        xlm,
        usdc,
        eurc,
        borrower,
        tiers,
    };
    f.price(0.12);
    f
}

#[test]
fn tier_policy_hash_matches_typescript_and_circuit() {
    let f = setup();
    let m = addr(&f.env, V3_MARKET_TUSDC);
    assert_eq!(
        f.tiers.get_active(&m, &0).hash,
        signals_a(&f.env).policy_hash
    );
    let m = addr(&f.env, V3_MARKET_TEURC);
    assert_eq!(
        f.tiers.get_active(&m, &1).hash,
        signals_b(&f.env).policy_hash
    );
}

#[test]
fn shared_limit_across_two_assets_with_real_proofs() {
    let f = setup();
    let q = f.usdc_m.quote(&0, &(3_000 * U), &(90 * DAY));
    assert_eq!(q.required_xlm, 37_500 * U);
    let a = f.borrow_a();
    assert_eq!(a.locked_xlm, 37_500 * U);
    assert_eq!(f.tok(&f.usdc).balance(&f.borrower), 3_000 * U);
    assert_eq!(f.tok(&f.xlm).balance(&f.usdc_m.address), 37_500 * U);

    let b = f.eurc_m.borrow(
        &f.borrower,
        &request_b(),
        &proof_b(&f.env),
        &signals_b(&f.env),
    );
    assert_eq!(b.collateral_bps, 13_000);
    let credit = a.credit_id.clone();
    let risk = f.ctl.get_risk_usd(&credit);
    assert!(risk > 5_600_000_000 && risk < 5_700_000_000, "risk {risk}");

    // X is a valid proof that understates prior risk (4,900 against about 5,670): refused.
    assert_eq!(
        f.usdc_m.try_borrow(
            &f.borrower,
            &request_x(),
            &proof_x(&f.env),
            &signals_x(&f.env)
        ),
        Err(Ok(V3Error::RiskBoundExceeded))
    );

    // Repay A in full; the same XLM comes back.
    StellarAssetClient::new(&f.env, &f.usdc).mint(&f.borrower, &(100 * U));
    let before = f.tok(&f.xlm).balance(&f.borrower);
    let r = f.usdc_m.repay(&f.borrower, &a.id);
    assert_eq!(r.state, LoanState::Repaid);
    assert_eq!(f.tok(&f.xlm).balance(&f.borrower) - before, 37_500 * U);
    assert_eq!(f.usdc_v.get_state().senior_cash, 25_000 * U + a.interest);

    let y = f.eurc_m.borrow(
        &f.borrower,
        &request_y(),
        &proof_y(&f.env),
        &signals_y(&f.env),
    );
    assert_eq!(y.principal, 5_000 * U);
    let h = f.ctl.get_history(&credit);
    assert_eq!((h.active_count, h.total_closed, h.version), (2, 1, 4));
}

#[test]
fn borrow_auth_tree_is_borrower_rooted() {
    let f = setup();
    f.borrow_a();
    let auths = f.env.auths();
    let (_, root) = auths
        .iter()
        .find(|(a, _)| *a == f.borrower)
        .expect("borrower signed");
    match &root.function {
        AuthorizedFunction::Contract((c, name, _)) => {
            assert_eq!(*c, f.usdc_m.address);
            assert_eq!(*name, Symbol::new(&f.env, "borrow"));
        }
        _ => panic!("root must be market.borrow"),
    }
    let subs: std::vec::Vec<std::string::String> = root
        .sub_invocations
        .iter()
        .map(|s| match &s.function {
            AuthorizedFunction::Contract((_, n, _)) => std::format!("{:?}", n),
            _ => std::string::String::new(),
        })
        .collect();
    assert!(
        subs.iter().any(|s| s.contains("authorize_and_reserve")),
        "{subs:?}"
    );
    assert!(subs.iter().any(|s| s.contains("transfer")), "{subs:?}");
}

#[test]
fn corrupted_proof_and_replay_rejected_atomically() {
    let f = setup();
    let mut p = proof_a(&f.env);
    let mut c = p.c.to_array();
    c[63] ^= 1;
    p.c = BytesN::from_array(&f.env, &c);
    assert_eq!(
        f.usdc_m
            .try_borrow(&f.borrower, &request_a(), &p, &signals_a(&f.env)),
        Err(Ok(V3Error::InvalidProof))
    );
    assert_eq!(f.usdc_m.next_loan_id(), 1);
    assert!(!f.ctl.is_nullifier_used(&signals_a(&f.env).nullifier));
    assert_eq!(f.tok(&f.xlm).balance(&f.usdc_m.address), 0);
    f.borrow_a();
    assert_eq!(
        f.usdc_m.try_borrow(
            &f.borrower,
            &request_a(),
            &proof_a(&f.env),
            &signals_a(&f.env)
        ),
        Err(Ok(V3Error::Replay))
    );
}

#[test]
fn slippage_and_pause() {
    let f = setup();
    let mut r = request_a();
    r.max_xlm = 37_500 * U - 1;
    assert_eq!(
        f.usdc_m
            .try_borrow(&f.borrower, &r, &proof_a(&f.env), &signals_a(&f.env)),
        Err(Ok(V3Error::SlippageExceeded))
    );
    f.usdc_m.set_paused(&true);
    assert_eq!(
        f.usdc_m.try_borrow(
            &f.borrower,
            &request_a(),
            &proof_a(&f.env),
            &signals_a(&f.env)
        ),
        Err(Ok(V3Error::Paused))
    );
    f.usdc_m.set_paused(&false);
    let a = f.borrow_a();
    f.usdc_m.set_paused(&true);
    StellarAssetClient::new(&f.env, &f.usdc).mint(&f.borrower, &(100 * U));
    f.usdc_m.repay(&f.borrower, &a.id);
}

#[test]
fn price_trigger_cure_cancel_and_sale_with_surplus() {
    let f = setup();
    let a = f.borrow_a();
    assert_eq!(
        f.usdc_m.try_start_liquidation(&a.id),
        Err(Ok(V3Error::NotLiquidatable))
    );
    // 37,500 XLM at $0.09 = $3,375 against $3,000 principal: 112.5% < 120%.
    f.price(0.09);
    assert!(f.usdc_m.health(&a.id).liquidatable);
    f.usdc_m.start_liquidation(&a.id);
    assert_eq!(
        f.ctl.try_get_risk_usd(&a.credit_id),
        Err(Ok(V3Error::OverdueExposure))
    );
    // Cure: top up and cancel.
    f.usdc_m.add_collateral(&a.id, &(5_000 * U));
    f.usdc_m.cancel_liquidation(&a.id);
    assert!(f.ctl.try_get_risk_usd(&a.credit_id).is_ok());
    // Falls again; no sale inside the cure window.
    f.price(0.08);
    f.usdc_m.start_liquidation(&a.id);
    let buyer = Address::generate(&f.env);
    StellarAssetClient::new(&f.env, &f.usdc).mint(&buyer, &(10_000 * U));
    assert_eq!(
        f.usdc_m
            .try_settle_liquidation(&buyer, &a.id, &(10_000 * U), &0),
        Err(Ok(V3Error::CurePeriod))
    );
    f.advance(1_800, 0.08);
    let before = f.tok(&f.usdc).balance(&f.borrower);
    let l = f
        .usdc_m
        .settle_liquidation(&buyer, &a.id, &(10_000 * U), &0);
    // Lot 42,500 XLM * $0.08 = $3,400, minus 5% = 3,230 tUSDC: principal, interest, then surplus.
    assert_eq!(l.state, LoanState::Liquidated);
    assert_eq!(l.shortfall, 0);
    assert_eq!(f.tok(&f.xlm).balance(&buyer), 42_500 * U);
    assert_eq!(
        f.tok(&f.usdc).balance(&f.borrower) - before,
        3_230 * U - 3_000 * U - a.interest
    );
    let h = f.ctl.get_history(&a.credit_id);
    assert_eq!((h.liquidation_count, h.unresolved_defaults), (1, 0));
    assert_eq!(f.usdc_m.locked_xlm(), 0);
}

#[test]
fn overdue_default_shortfall_and_recovery() {
    let f = setup();
    let a = f.borrow_a();
    f.advance(90 * DAY + 1, 0.07);
    // No oracle needed to start; the sale itself uses the fresh price.
    let l = f.usdc_m.start_liquidation(&a.id);
    assert_eq!(l.trigger, LiquidationTrigger::Overdue);
    let buyer = Address::generate(&f.env);
    StellarAssetClient::new(&f.env, &f.usdc).mint(&buyer, &(10_000 * U));
    let l = f
        .usdc_m
        .settle_liquidation(&buyer, &a.id, &(10_000 * U), &0);
    // 37,500 * 0.07 * 0.95 = 2,493.75 against 3,000 principal; Quartz has no junior reserve.
    assert_eq!(l.state, LoanState::Defaulted);
    assert_eq!(l.shortfall, 50_625 * U / 100);
    assert_eq!(f.usdc_v.get_state().senior_loss, l.shortfall);
    let h = f.ctl.get_history(&a.credit_id);
    assert_eq!((h.default_count, h.unresolved_defaults), (1, 1));
    // Recovery from anyone who pays, senior first.
    let payer = Address::generate(&f.env);
    StellarAssetClient::new(&f.env, &f.usdc).mint(&payer, &l.shortfall);
    let claim = f.usdc_m.resolve_default(&payer, &a.id, &l.shortfall);
    assert_eq!((claim.owed, claim.paid), (0, l.shortfall));
    // The terminal loan record itself is unchanged.
    assert_eq!(f.usdc_m.get_loan(&a.id), l);
    assert_eq!(f.usdc_v.get_state().senior_loss, 0);
    assert_eq!(f.ctl.get_history(&a.credit_id).unresolved_defaults, 0);
}

#[test]
fn late_repayment_before_sale_closes_late() {
    let f = setup();
    let a = f.borrow_a();
    f.advance(91 * DAY, 0.12);
    f.usdc_m.start_liquidation(&a.id);
    StellarAssetClient::new(&f.env, &f.usdc).mint(&f.borrower, &(100 * U));
    let l = f.usdc_m.repay(&f.borrower, &a.id);
    assert_eq!(l.state, LoanState::Repaid);
    assert_eq!(f.ctl.get_history(&a.credit_id).late_count, 1);
    assert_eq!(f.tok(&f.xlm).balance(&f.borrower), 200_000 * U);
    let _ = (&f.eurc, &f.eurc_m);
}

#[test]
fn h01_real_groth16_proof_rejects_different_borrower_even_if_linked() {
    let f = setup();
    let stranger = Address::generate(&f.env);
    StellarAssetClient::new(&f.env, &f.xlm).mint(&stranger, &(100_000 * U));
    // Even if stranger is linked to f.borrower, signals_a binds borrower_binding = f.borrower.
    f.ctl.link_wallet(&f.borrower, &stranger);
    assert_eq!(
        f.usdc_m.try_borrow(
            &stranger,
            &request_a(),
            &proof_a(&f.env),
            &signals_a(&f.env)
        ),
        Err(Ok(V3Error::InvalidProof))
    );
}

#[test]
fn h11_persistent_loan_and_borrower_index_ttls_extend_properly() {
    use soroban_sdk::testutils::{
        storage::{Instance as _, Persistent as _},
        Ledger,
    };
    let f = setup();
    let a = f.borrow_a();
    f.env.ledger().set_sequence_number(2_550_000);
    f.usdc_m.extend_loan_ttl(&a.id);
    f.usdc_m.extend_borrower_ttl(&f.borrower);

    f.env.as_contract(&f.usdc_m.address, || {
        let store = f.env.storage().persistent();
        assert!(store.get_ttl(&Key::Loan(a.id)) >= PERSISTENT_EXTEND_TO);
        assert!(store.get_ttl(&Key::BorrowerLoans(f.borrower.clone())) >= PERSISTENT_EXTEND_TO);
        assert!(f.env.storage().instance().get_ttl() >= INSTANCE_EXTEND_TO);
    });
}
