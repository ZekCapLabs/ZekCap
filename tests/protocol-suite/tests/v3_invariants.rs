//! V3 stateful invariants (spec 12 and 8): two markets, two vaults, one controller, random
//! sequences of borrow / repay / top-up / price moves / liquidation / recovery / LP flows, with all
//! invariants checked after every step. The Groth16 verifier is replaced by an always-true stand-in
//! here so thousands of requests can be generated; real proofs are covered in lending-market-v3 and
//! zk-verifier-v3. Tier history thresholds are lowered so Emerald and Diamond (junior reserves)
//! are reachable within the run.
extern crate std;

use asset_registry::{AssetRegistry, AssetRegistryClient};
use credential_registry::{CredentialRegistry, CredentialRegistryClient};
use credit_controller_v3::{CreditControllerV3, CreditControllerV3Client};
use lending_market_v3::{LendingMarketV3, LendingMarketV3Client};
use lending_vault::{LendingVault, LendingVaultClient};
use oracle_router::OracleRouter;
use soroban_sdk::testutils::{Address as _, Ledger};
use soroban_sdk::token::{StellarAssetClient, TokenClient};
use soroban_sdk::{contract, contractimpl, Address, BytesN, Env, Map, String, Symbol, Vec};
use std::collections::BTreeMap;
use tier_policy_registry::{TierPolicyRegistry, TierPolicyRegistryClient};
use zekcap_fixed_point::epoch_from_timestamp;
use zekcap_interfaces::v3::{ReflectorAsset, ReflectorPriceData};
use zekcap_protocol_types::v3::{
    AssetConfig, BorrowRequest, LoanState, LoanV3, PublicSignalsV3, Tranche, V3Error, USD,
};
use zekcap_protocol_types::Groth16Proof;
use zekcap_sdk::address_binding;
use zekcap_test_utils::v3::tier_terms;

const U: i128 = 10_000_000;
const DAY: u64 = 86_400;

#[contract]
pub struct Refl;
#[contractimpl]
impl Refl {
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

#[contract]
pub struct AlwaysTrue;
#[contractimpl]
impl AlwaysTrue {
    pub fn verify(_env: Env, _p: Groth16Proof, s: Vec<BytesN<32>>) -> Result<bool, V3Error> {
        Ok(s.len() == 18)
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
pub struct Legacy;
#[contractimpl]
impl Legacy {
    pub fn get_credit_domain(env: Env) -> BytesN<32> {
        let mut b = [3u8; 32];
        b[0] = 0;
        BytesN::from_array(&env, &b)
    }
    pub fn get_exposure(_env: Env, _c: BytesN<32>) -> i128 {
        0
    }
    pub fn is_wallet_linked(_env: Env, _o: Address, _w: Address) -> bool {
        false
    }
}

struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }
    fn below(&mut self, n: u64) -> u64 {
        self.next() % n
    }
}

struct Mkt {
    m: LendingMarketV3Client<'static>,
    v: LendingVaultClient<'static>,
    debt: Address,
}

struct W {
    env: Env,
    ctl: CreditControllerV3Client<'static>,
    tiers: TierPolicyRegistryClient<'static>,
    refl: ReflClient<'static>,
    xlm: Address,
    mk: [Mkt; 2],
    borrower: Address,
    credit: BytesN<32>,
    root: BytesN<32>,
    xlm_price: f64,
    nonce: u32,
    lps: std::vec::Vec<Address>,
}

impl W {
    fn prices(&self) {
        let now = self.env.ledger().timestamp();
        let p = |x: f64| (x * 1e14) as i128;
        self.refl
            .set(&Symbol::new(&self.env, "XLM"), &p(self.xlm_price), &now);
        self.refl
            .set(&Symbol::new(&self.env, "USDC"), &p(1.0), &now);
        self.refl
            .set(&Symbol::new(&self.env, "EURC"), &p(1.08), &now);
    }

    fn advance(&mut self, secs: u64) {
        let now = self.env.ledger().timestamp();
        self.env.ledger().set_timestamp(now + secs);
        self.prices();
    }

    fn request(
        &mut self,
        i: usize,
        tier: u32,
        principal: i128,
        duration: u64,
    ) -> (BorrowRequest, PublicSignalsV3) {
        let env = &self.env;
        let now = env.ledger().timestamp();
        let market = self.mk[i].m.address.clone();
        self.nonce += 1;
        let mut n = [0u8; 32];
        n[28..].copy_from_slice(&self.nonce.to_be_bytes());
        let mut nul = n;
        nul[1] = 0x5a;
        let req = BorrowRequest {
            tier_id: tier,
            principal,
            duration,
            max_xlm: i128::MAX,
            max_interest: i128::MAX,
            max_premium: i128::MAX,
            min_net: 0,
            quote_expiry: now + 300,
        };
        let s = PublicSignalsV3 {
            root: self.root.clone(),
            credit_id: self.credit.clone(),
            owner: address_binding(env, &self.borrower),
            allowance_usd: 40_000 * USD,
            policy_hash: self.tiers.get_active(&market, &tier).hash,
            tier_id: tier,
            market_binding: address_binding(env, &market),
            borrower_binding: address_binding(env, &self.borrower),
            principal,
            request_usd: 20_000 * USD,
            prior_risk_usd: 20_000 * USD,
            duration,
            quote_expiry: now + 300,
            nonce: BytesN::from_array(env, &n),
            nullifier: BytesN::from_array(env, &nul),
            epoch: epoch_from_timestamp(now),
            domain: self.ctl.get_proof_domain(),
            history_version: self.ctl.get_history(&self.credit).version,
        };
        (req, s)
    }

    fn proof(&self) -> Groth16Proof {
        Groth16Proof {
            a: BytesN::from_array(&self.env, &[0; 64]),
            b: BytesN::from_array(&self.env, &[0; 128]),
            c: BytesN::from_array(&self.env, &[0; 64]),
        }
    }

    fn loans(&self, i: usize) -> std::vec::Vec<LoanV3> {
        let next = self.mk[i].m.next_loan_id();
        (1..next).map(|id| self.mk[i].m.get_loan(&id)).collect()
    }
}

fn setup(seed: u64) -> (W, Rng) {
    let env = Env::default();
    env.mock_all_auths();
    env.cost_estimate().budget().reset_unlimited();
    env.ledger().set_timestamp(1_797_120_000);
    let pass = String::from_str(&env, "Test SDF Network ; September 2015");
    let nid = env.crypto().sha256(&pass.to_bytes()).to_array();
    env.ledger().set_network_id(nid);
    let admin = Address::generate(&env);
    let xlm = env
        .register_stellar_asset_contract_v2(admin.clone())
        .address();
    let usdc = env
        .register_stellar_asset_contract_v2(admin.clone())
        .address();
    let eurc = env
        .register_stellar_asset_contract_v2(admin.clone())
        .address();
    let cred_id = env.register(CredentialRegistry, (admin.clone(),));
    let cred = CredentialRegistryClient::new(&env, &cred_id);
    cred.set_issuer(&admin, &true);
    let mut r = [9u8; 32];
    r[0] = 0;
    let root = BytesN::from_array(&env, &r);
    cred.publish_root(&admin, &root, &1, &0, &u64::MAX);
    let reg_id = env.register(AssetRegistry, (admin.clone(),));
    let reg = AssetRegistryClient::new(&env, &reg_id);
    for (t, s, f) in [(&usdc, "tUSDC", "USDC"), (&eurc, "tEURC", "EURC")] {
        reg.set_asset(&AssetConfig {
            token: t.clone(),
            symbol: String::from_str(&env, s),
            decimals: 7,
            oracle_symbol: Symbol::new(&env, f),
            max_price_age: 900,
            min_loan: U,
            max_loan: 100_000 * U,
            borrow_enabled: true,
            deposit_enabled: true,
            synthetic: true,
        });
    }
    let refl_id = env.register(Refl, ());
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
    let tiers = TierPolicyRegistryClient::new(&env, &tier_id);
    let ver = env.register(AlwaysTrue, ());
    let legacy = env.register(Legacy, ());
    let ctl_id = env.register(
        CreditControllerV3,
        (
            admin.clone(),
            cred_id,
            tier_id.clone(),
            ver,
            router.clone(),
            reg_id,
            legacy,
        ),
    );
    let ctl = CreditControllerV3Client::new(&env, &ctl_id);
    ctl.init_domains(&pass);
    let mut lps = std::vec::Vec::new();
    let mut build = |debt: &Address| {
        let v_id = env.register(LendingVault, (admin.clone(), debt.clone()));
        let m_id = env.register(
            LendingMarketV3,
            (
                admin.clone(),
                ctl_id.clone(),
                v_id.clone(),
                router.clone(),
                tier_id.clone(),
                xlm.clone(),
                debt.clone(),
                7u32,
                500u32,
                1_800u64,
            ),
        );
        let v = LendingVaultClient::new(&env, &v_id);
        v.set_market(&m_id);
        ctl.register_market(&m_id, debt);
        for t in 0..5u32 {
            let mut terms = tier_terms(t);
            if t >= 2 {
                // Lowered so the run reaches the reserve tiers; the rule shape is unchanged.
                terms.min_volume_usd = 100 * (t as i128 - 1) * USD;
                terms.min_count = t - 1;
            }
            let p = tiers.publish(&m_id, &t, &terms);
            tiers.activate(&m_id, &t, &p.version);
        }
        let lp = Address::generate(&env);
        StellarAssetClient::new(&env, debt).mint(&lp, &(100_000 * U));
        v.deposit(&lp, &Tranche::Senior, &(40_000 * U), &0);
        v.deposit(&lp, &Tranche::Junior, &(10_000 * U), &0);
        lps.push(lp);
        Mkt {
            m: LendingMarketV3Client::new(&env, &m_id),
            v,
            debt: debt.clone(),
        }
    };
    let a = build(&usdc);
    let b = build(&eurc);
    let borrower = Address::generate(&env);
    StellarAssetClient::new(&env, &xlm).mint(&borrower, &(100_000_000 * U));
    StellarAssetClient::new(&env, &usdc).mint(&borrower, &(50_000 * U));
    StellarAssetClient::new(&env, &eurc).mint(&borrower, &(50_000 * U));
    let mut c = [4u8; 32];
    c[0] = 0;
    let w = W {
        refl: ReflClient::new(&env, &refl_id),
        credit: BytesN::from_array(&env, &c),
        env,
        ctl,
        tiers,
        xlm,
        mk: [a, b],
        borrower,
        root,
        xlm_price: 0.12,
        nonce: 0,
        lps,
    };
    w.prices();
    (w, Rng(seed))
}

fn check(
    w: &W,
    frozen: &mut BTreeMap<(usize, u64), LoanV3>,
    consumed: &[(usize, BorrowRequest, PublicSignalsV3)],
) {
    let mut open_total = 0u32;
    for i in 0..2 {
        let loans = w.loans(i);
        let open: std::vec::Vec<&LoanV3> = loans
            .iter()
            .filter(|l| matches!(l.state, LoanState::Active | LoanState::Liquidating))
            .collect();
        open_total += open.len() as u32;
        // Market custody.
        let locked: i128 = open.iter().map(|l| l.locked_xlm).sum();
        assert_eq!(w.mk[i].m.locked_xlm(), locked);
        assert_eq!(
            TokenClient::new(&w.env, &w.xlm).balance(&w.mk[i].m.address),
            locked
        );
        // Vault accounting.
        let s = w.mk[i].v.get_state();
        let principal: i128 = open.iter().map(|l| l.principal).sum();
        let reserve: i128 = open.iter().map(|l| l.reserve).sum();
        assert_eq!(s.senior_receivable, principal);
        assert_eq!(s.junior_reserved, reserve);
        assert!(s.junior_reserved <= s.junior_cash);
        assert_eq!(s.active_loans, open.len() as u32);
        let bal = TokenClient::new(&w.env, &w.mk[i].debt).balance(&w.mk[i].v.address);
        assert!(
            bal >= s.senior_cash + s.junior_cash,
            "vault cash reconciliation"
        );
        // Terminal loans never change.
        for l in loans.iter() {
            if !matches!(l.state, LoanState::Active | LoanState::Liquidating) {
                let k = (i, l.id);
                match frozen.get(&k) {
                    Some(prev) => assert_eq!(prev, l, "terminal loan changed"),
                    None => {
                        frozen.insert(k, l.clone());
                    }
                }
            }
        }
    }
    // Controller agrees with the markets.
    let h = w.ctl.get_history(&w.credit);
    assert_eq!(h.active_count, open_total);
    assert_eq!(w.ctl.get_active_loans(&w.credit).len(), open_total);
    for (_, _, s) in consumed.iter() {
        assert!(w.ctl.is_nullifier_used(&s.nullifier));
    }
}

fn run(seed: u64, steps: u32) -> BTreeMap<&'static str, u32> {
    let (mut w, mut rng) = setup(seed);
    let mut frozen = BTreeMap::new();
    let mut consumed: std::vec::Vec<(usize, BorrowRequest, PublicSignalsV3)> = std::vec::Vec::new();
    let mut stats: BTreeMap<&'static str, u32> = BTreeMap::new();
    let buyer = Address::generate(&w.env);
    for d in [&w.mk[0].debt, &w.mk[1].debt] {
        StellarAssetClient::new(&w.env, d).mint(&buyer, &(10_000_000 * U));
    }
    // Build a clean qualifying history first so the reserve tiers open up.
    for _ in 0..3 {
        let (req, s) = w.request(0, 0, 150 * U, 7 * DAY);
        let l = w.mk[0].m.borrow(&w.borrower, &req, &w.proof(), &s);
        consumed.push((0, req, s));
        w.advance(7 * DAY);
        w.mk[0].m.repay(&w.borrower, &l.id);
    }
    assert_eq!(w.ctl.max_history_tier(&w.credit, &w.mk[0].m.address), 4);
    for _ in 0..steps {
        let i = rng.below(2) as usize;
        let op = rng.below(100);
        let tag: &'static str = if op < 35 {
            let max_tier = w.ctl.max_history_tier(&w.credit, &w.mk[i].m.address);
            let tier = if rng.below(2) == 0 {
                max_tier
            } else {
                rng.below(max_tier as u64 + 1) as u32
            };
            let principal = (100 + rng.below(1_500)) as i128 * U;
            let duration = (7 + rng.below(40)) * DAY;
            let (req, s) = w.request(i, tier, principal, duration);
            match w.mk[i].m.try_borrow(&w.borrower, &req, &w.proof(), &s) {
                Ok(Ok(l)) => {
                    consumed.push((i, req, s));
                    if l.reserve > 0 {
                        "borrow_ok_junior_reserve"
                    } else {
                        "borrow_ok"
                    }
                }
                Err(Ok(e)) => match e {
                    V3Error::TooManyLoans
                    | V3Error::OverdueExposure
                    | V3Error::AllowanceExceeded
                    | V3Error::UnresolvedDefault
                    | V3Error::PastDelinquency
                    | V3Error::TierLocked
                    | V3Error::RiskBoundExceeded
                    | V3Error::InvalidTerms => "borrow_refused",
                    other => panic!("unexpected borrow error {other:?}"),
                },
                other => panic!("borrow failed {other:?}"),
            }
        } else if op < 55 {
            let open: std::vec::Vec<LoanV3> = w
                .loans(i)
                .into_iter()
                .filter(|l| matches!(l.state, LoanState::Active | LoanState::Liquidating))
                .collect();
            if open.is_empty() {
                "noop"
            } else {
                let l = &open[rng.below(open.len() as u64) as usize];
                w.mk[i].m.repay(&w.borrower, &l.id);
                "repay"
            }
        } else if op < 62 {
            let open: std::vec::Vec<LoanV3> = w
                .loans(i)
                .into_iter()
                .filter(|l| matches!(l.state, LoanState::Active | LoanState::Liquidating))
                .collect();
            if let Some(l) = open.first() {
                w.mk[i]
                    .m
                    .add_collateral(&l.id, &((1 + rng.below(1_000)) as i128 * U));
                "top_up"
            } else {
                "noop"
            }
        } else if op < 72 {
            w.xlm_price = [0.05, 0.07, 0.09, 0.12, 0.15][rng.below(5) as usize];
            w.prices();
            "price"
        } else if op < 82 {
            w.advance([600, 3_600, DAY, 8 * DAY][rng.below(4) as usize]);
            "time"
        } else if op < 92 {
            let loans = w.loans(i);
            let mut done = "noop";
            for l in loans.iter() {
                match l.state {
                    LoanState::Active => {
                        if w.mk[i].m.try_start_liquidation(&l.id).is_ok() {
                            done = "liq_start";
                            break;
                        }
                    }
                    LoanState::Liquidating => {
                        if w.mk[i]
                            .m
                            .try_settle_liquidation(&buyer, &l.id, &i128::MAX, &0)
                            .is_ok()
                        {
                            done = "liq_sold";
                        } else if w.mk[i].m.try_cancel_liquidation(&l.id).is_ok() {
                            done = "liq_cancel";
                        }
                        break;
                    }
                    LoanState::Defaulted | LoanState::Liquidated => {
                        if let Some(c) = w.mk[i].m.get_recovery(&l.id) {
                            if c.owed > 0 {
                                w.mk[i].m.resolve_default(&w.borrower, &l.id, &c.owed);
                                done = "recovery";
                                break;
                            }
                        }
                    }
                    _ => {}
                }
            }
            done
        } else if op < 96 {
            // Replay of a consumed request must always fail.
            if let Some((mi, req, s)) = consumed.last() {
                assert!(w.mk[*mi]
                    .m
                    .try_borrow(&w.borrower, req, &w.proof(), s)
                    .is_err());
                "replay_refused"
            } else {
                "noop"
            }
        } else {
            let lp = w.lps[i].clone();
            let tr = if rng.below(2) == 0 {
                Tranche::Senior
            } else {
                Tranche::Junior
            };
            if rng.below(2) == 0 {
                w.mk[i]
                    .v
                    .deposit(&lp, &tr, &((1 + rng.below(2_000)) as i128 * U), &0);
                "lp_deposit"
            } else {
                let sh = w.mk[i].v.get_position(&lp, &tr) / 10;
                match w.mk[i].v.try_redeem(&lp, &tr, &sh, &0) {
                    Ok(Ok(_)) => "lp_redeem",
                    _ => "lp_redeem_refused",
                }
            }
        };
        *stats.entry(tag).or_default() += 1;
        check(&w, &mut frozen, &consumed);
    }
    stats
}

#[test]
fn v3_random_sequences_hold_invariants() {
    let mut total = 0;
    let mut reserve_loans = 0;
    for seed in [
        0x9E37_79B9_7F4A_7C15u64,
        0xD1B5_4A32_D192_ED03,
        0x2545_F491_4F6C_DD1D,
    ] {
        let stats = run(seed, 200);
        std::println!("seed {seed:#x}: {stats:?}");
        assert!(stats.get("borrow_ok").copied().unwrap_or(0) > 5);
        total += stats.values().sum::<u32>();
        reserve_loans += stats.get("borrow_ok_junior_reserve").copied().unwrap_or(0);
    }
    std::println!(
        "V3 invariant steps executed: {total}, loans with a junior reserve: {reserve_loans}"
    );
    assert!(
        reserve_loans > 0,
        "the run never reached Emerald or Diamond"
    );
}

#[test]
fn diamond_sale_pays_junior_first_loss_then_senior() {
    let (mut w, _) = setup(1);
    for _ in 0..3 {
        let (req, s) = w.request(0, 0, 150 * U, 7 * DAY);
        let l = w.mk[0].m.borrow(&w.borrower, &req, &w.proof(), &s);
        w.advance(7 * DAY);
        w.mk[0].m.repay(&w.borrower, &l.id);
    }
    let (req, s) = w.request(0, 4, 1_000 * U, 30 * DAY);
    let before = TokenClient::new(&w.env, &w.mk[0].debt).balance(&w.borrower);
    let l = w.mk[0].m.borrow(&w.borrower, &req, &w.proof(), &s);
    // Diamond: 70% collateral, 30% junior reserve, 18% guarantee APR withheld up front.
    assert_eq!(l.reserve, 300 * U);
    assert_eq!(l.premium, 44_383_562); // ceil(300 * 0.18 * 30 / 365) tUSDC
    assert_eq!(
        TokenClient::new(&w.env, &w.mk[0].debt).balance(&w.borrower) - before,
        1_000 * U - l.premium
    );
    let st = w.mk[0].v.get_state();
    assert_eq!(st.junior_reserved, 300 * U);
    w.xlm_price = 0.06;
    w.prices();
    w.mk[0].m.start_liquidation(&l.id);
    w.advance(1_800);
    let buyer = Address::generate(&w.env);
    StellarAssetClient::new(&w.env, &w.mk[0].debt).mint(&buyer, &(10_000 * U));
    let sold = w.mk[0].m.settle_liquidation(&buyer, &l.id, &i128::MAX, &0);
    let bid = 1_000 * U - sold.shortfall;
    // Junior pays min(gap, reserve) = 300; the senior tranche takes the rest of the gap.
    assert_eq!(sold.junior_loss, 300 * U);
    assert_eq!(sold.senior_loss, sold.shortfall - 300 * U);
    let st2 = w.mk[0].v.get_state();
    assert_eq!(st2.junior_loss, 300 * U);
    assert_eq!(st2.senior_loss, sold.senior_loss);
    assert_eq!(st2.junior_reserved, 0);
    assert_eq!(st2.junior_cash, st.junior_cash - 300 * U);
    assert!(bid > 0);
    // The borrower now carries an unresolved default and a liquidation on record.
    let h = w.ctl.get_history(&w.credit);
    assert_eq!((h.liquidation_count, h.unresolved_defaults), (1, 1));
    // Recovery goes to the senior residual first, then back to the junior tranche.
    w.mk[0]
        .m
        .resolve_default(&w.borrower, &l.id, &sold.senior_loss);
    let st3 = w.mk[0].v.get_state();
    assert_eq!(st3.senior_loss, 0);
    assert_eq!(st3.junior_loss, 300 * U);
    w.mk[0].m.resolve_default(&w.borrower, &l.id, &(300 * U));
    assert_eq!(w.mk[0].v.get_state().junior_loss, 0);
    assert_eq!(w.ctl.get_history(&w.credit).unresolved_defaults, 0);
}
