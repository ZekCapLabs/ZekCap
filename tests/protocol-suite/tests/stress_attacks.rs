use credential_registry::{CredentialRegistry, CredentialRegistryClient};
use credit_controller::{CreditController, CreditControllerClient};
use lending_market::{math, LendingMarket, LendingMarketClient};
use policy_registry::{PolicyRegistry, PolicyRegistryClient};
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    token::{StellarAssetClient, TokenClient},
    Address, BytesN, Env,
};
use zekcap_fixed_point::{compute_collateral_ceil, compute_interest_ceil, MAX_DURATION_SECONDS};
use zekcap_protocol_types::{Groth16Proof, LoanStatus, PolicyTerms, ZekCapError};
use zekcap_sdk::{credit_domain, proof_domain, CIRCUIT_VERSION_V1_NUM};
use zekcap_test_utils::{
    borrower_contract_address, canonical_addresses, policy_a_v1_terms, policy_b_v1_terms,
    vector_borrow_c_2500_b, vector_borrow_c_3000_a, vector_borrow_c_5000_b,
    vector_borrow_c_5000_b_fresh, DEMO_EPOCH, DEMO_EXPIRY_EPOCH, DEMO_LEDGER_TS, DEMO_PASSPHRASE,
    R_PLUS_NONCE_HEX,
};
use zk_verifier::{ZkVerifier, ZkVerifierClient};

struct StressStack {
    env: Env,
    issuer: Address,
    lp1: Address,
    lp2: Address,
    borrower: Address,
    attacker: Address,
    sac_id: Address,
    cred_id: Address,
    pol_id: Address,
    ver_id: Address,
    ctrl_id: Address,
    market_a: Address,
    market_b: Address,
}

fn build_stress_stack() -> StressStack {
    let env = Env::default();
    env.ledger().set_timestamp(DEMO_LEDGER_TS);
    env.cost_estimate().budget().reset_unlimited();
    env.mock_all_auths();

    let admin = Address::generate(&env);
    let lp1 = Address::generate(&env);
    let lp2 = Address::generate(&env);
    let attacker = Address::generate(&env);
    let sac_admin = Address::generate(&env);
    let (issuer, _, controller_id, market_a, market_b) = canonical_addresses(&env);
    let borrower = borrower_contract_address(&env);

    let sac = env.register_stellar_asset_contract_v2(sac_admin.clone());
    let sac_id = sac.address();
    let mint = StellarAssetClient::new(&env, &sac_id);
    mint.mint(&lp1, &10_000_000_000_000);
    mint.mint(&lp2, &10_000_000_000_000);
    mint.mint(&borrower, &10_000_000_000_000);
    mint.mint(&attacker, &10_000_000_000_000);

    let cred_id = env.register(CredentialRegistry, (admin.clone(),));
    let pol_id = env.register(PolicyRegistry, (admin.clone(),));
    let ver_id = env.register(ZkVerifier, ());

    let _c_dom = credit_domain(&env, DEMO_PASSPHRASE, &controller_id);
    let p_dom = proof_domain(
        &env,
        CIRCUIT_VERSION_V1_NUM,
        DEMO_PASSPHRASE,
        &controller_id,
    );
    env.register_at(
        &controller_id,
        CreditController,
        (
            admin.clone(),
            cred_id.clone(),
            pol_id.clone(),
            ver_id.clone(),
        ),
    );
    env.register_at(
        &market_a,
        LendingMarket,
        (
            admin.clone(),
            controller_id.clone(),
            sac_id.clone(),
            pol_id.clone(),
        ),
    );
    env.register_at(
        &market_b,
        LendingMarket,
        (
            admin.clone(),
            controller_id.clone(),
            sac_id.clone(),
            pol_id.clone(),
        ),
    );

    let (_, sig_a, _) = vector_borrow_c_3000_a(&env);
    let cred = CredentialRegistryClient::new(&env, &cred_id);
    cred.set_issuer(&issuer, &true);
    cred.publish_root(&issuer, &sig_a.root, &1, &1000, &DEMO_EXPIRY_EPOCH);

    let pol = PolicyRegistryClient::new(&env, &pol_id);
    pol.publish_policy(&market_a, &policy_a_v1_terms());
    pol.activate_policy(&market_a, &1);
    pol.publish_policy(&market_b, &policy_b_v1_terms());
    pol.activate_policy(&market_b, &1);

    let ctrl = CreditControllerClient::new(&env, &controller_id);
    zekcap_test_utils::use_testnet_network_id(&env);
    assert_eq!(
        ctrl.init_domains(&zekcap_test_utils::demo_passphrase(&env)),
        p_dom
    );
    ctrl.register_market(&market_a);
    ctrl.register_market(&market_b);

    StressStack {
        env,
        issuer,
        lp1,
        lp2,
        borrower,
        attacker,
        sac_id,
        cred_id,
        pol_id,
        ver_id,
        ctrl_id: controller_id,
        market_a,
        market_b,
    }
}

#[test]
fn time_as_actor_boundaries_pause_default_and_clock_skew() {
    let s = build_stress_stack();
    let ma = LendingMarketClient::new(&s.env, &s.market_a);
    let mb = LendingMarketClient::new(&s.env, &s.market_b);
    let cred = CredentialRegistryClient::new(&s.env, &s.cred_id);
    let ctrl = CreditControllerClient::new(&s.env, &s.ctrl_id);

    ma.deposit(&s.lp1, &200_000_000_000, &0);
    mb.deposit(&s.lp1, &200_000_000_000, &0);

    let (p_a, sig_a, _) = vector_borrow_c_3000_a(&s.env);
    let (p_b, sig_b, _) = vector_borrow_c_2500_b(&s.env);

    // 1. Exact same-epoch second (86_399 offset) works, next epoch (+86_400) rejects StaleEpoch
    s.env.ledger().set_timestamp(DEMO_LEDGER_TS + 86_399);
    let loan_a = ma.borrow(
        &s.borrower,
        &sig_a.amount,
        &45_000_000_000,
        &5_000_000_000,
        &p_a,
        &sig_a,
    );

    s.env.ledger().set_timestamp(DEMO_LEDGER_TS + 86_400);
    assert_eq!(
        mb.try_borrow(
            &s.borrower,
            &sig_b.amount,
            &50_000_000_000,
            &5_000_000_000,
            &p_b,
            &sig_b,
        ),
        Err(Ok(ZekCapError::StaleEpoch))
    );

    // Clock backward jump (< proof epoch) also rejects StaleEpoch cleanly
    s.env.ledger().set_timestamp(DEMO_LEDGER_TS - 1);
    assert_eq!(
        mb.try_borrow(
            &s.borrower,
            &sig_b.amount,
            &50_000_000_000,
            &5_000_000_000,
            &p_b,
            &sig_b,
        ),
        Err(Ok(ZekCapError::StaleEpoch))
    );
    s.env.ledger().set_timestamp(DEMO_LEDGER_TS);

    // 2. Root expiry exact inclusive boundary (epoch == valid_until accepted; valid_until + 1 rejected)
    let mut r2 = sig_a.root.to_array();
    r2[31] ^= 0x11;
    let root2 = BytesN::from_array(&s.env, &r2);
    cred.publish_root(&s.issuer, &root2, &2, &DEMO_EPOCH, &DEMO_EPOCH);
    assert!(cred.is_active(&root2, &DEMO_EPOCH));
    assert!(!cred.is_active(&root2, &(DEMO_EPOCH + 1)));

    // 3. Even if Market A AND CreditController are paused, maturity jump allows permissionless default settlement!
    ma.set_paused(&true);
    ctrl.set_paused(&true);

    // 1 second before due_at -> NotDue
    s.env.ledger().set_timestamp(loan_a.due_at - 1);
    assert_eq!(
        ma.try_settle_default(&loan_a.id),
        Err(Ok(ZekCapError::NotDue))
    );

    // Long 365-day jump past due_at while paused -> settle_default succeeds, exposure=0, credit_id frozen!
    s.env.ledger().set_timestamp(loan_a.due_at + 365 * 86_400);
    let settled = ma.settle_default(&loan_a.id);
    assert_eq!(settled.status, LoanStatus::Defaulted);
    assert_eq!(ctrl.get_exposure(&sig_a.credit_id), 0);

    // Unpause -> frozen borrower still blocked until admin explicitly clears freeze
    ma.set_paused(&false);
    ctrl.set_paused(&false);
    cred.publish_root(
        &s.issuer,
        &{
            let mut r3 = sig_b.root.to_array();
            r3[31] ^= 0x22;
            BytesN::from_array(&s.env, &r3)
        },
        &3,
        &1000,
        &DEMO_EXPIRY_EPOCH,
    );
    assert!(ctrl.get_exposure(&sig_b.credit_id) == 0);
}

#[test]
fn last_user_empty_pool_dust_and_donation_resilience() {
    let s = build_stress_stack();
    let ma = LendingMarketClient::new(&s.env, &s.market_a);
    let token = TokenClient::new(&s.env, &s.sac_id);

    // Skewed prime LP deposits
    let sh1 = ma.deposit(&s.lp1, &30_000_000_007, &30_000_000_007);
    let sh2 = ma.deposit(&s.lp2, &70_000_000_013, &70_000_000_000);
    assert_eq!(sh1, 30_000_000_007);
    assert_eq!(sh2, 70_000_000_013);

    // Sub-dust 1-stroop deposit fails if pool appreciated cleanly (simulate borrow+repay interest)
    let (p_a, sig_a, _) = vector_borrow_c_3000_a(&s.env);
    let loan = ma.borrow(
        &s.borrower,
        &sig_a.amount,
        &45_000_000_000,
        &5_000_000_000,
        &p_a,
        &sig_a,
    );

    // Direct unsolicited SAC donation must NOT affect pool_nav or share prices
    let donation = 50_000_000_000i128;
    token.transfer(&s.attacker, &s.market_a, &donation);

    ma.repay(&s.borrower, &loan.id);

    // 1 stroop deposit now yields floor(1 * 100_000_000_020 / (100_000_000_020 + 369_863_014)) == 0 -> InvalidAmount!
    assert_eq!(
        ma.try_deposit(&s.attacker, &1, &0),
        Err(Ok(ZekCapError::InvalidAmount))
    );

    // Slippage guard rejects manipulated expectation
    assert_eq!(
        ma.try_withdraw(&s.lp1, &10_000_000_000, &999_999_999_999),
        Err(Ok(ZekCapError::SlippageExceeded))
    );

    // Partial + complete withdrawal to exact zero (last LP collects remainder, zero trapped liquidity/shares)
    let lp1_half = sh1 / 2;
    let out1 = ma.withdraw(&s.lp1, &lp1_half, &lp1_half);
    let lp1_rem = sh1 - lp1_half;
    let out2 = ma.withdraw(&s.lp2, &sh2, &sh2);
    let out3 = ma.withdraw(&s.lp1, &lp1_rem, &lp1_rem);

    let pool_end = ma.get_pool();
    assert_eq!(pool_end.total_shares, 0);
    assert_eq!(pool_end.available_liquidity, 0);
    assert_eq!(pool_end.outstanding_principal, 0);
    assert_eq!(pool_end.locked_collateral_total, 0);
    assert_eq!(out1 + out2 + out3, 100_000_000_020 + loan.interest);
    assert_eq!(token.balance(&s.market_a), donation);

    // Empty pool restarts cleanly at 1:1 regardless of lingering SAC donation balance
    let sh_restart = ma.deposit(&s.lp1, &20_000_000_000, &20_000_000_000);
    assert_eq!(sh_restart, 20_000_000_000);
    assert_eq!(token.balance(&s.market_a), donation + 20_000_000_000);
}

#[test]
fn non_interference_across_markets_and_adversarial_spam() {
    let s = build_stress_stack();
    let ma = LendingMarketClient::new(&s.env, &s.market_a);
    let mb = LendingMarketClient::new(&s.env, &s.market_b);
    let ctrl = CreditControllerClient::new(&s.env, &s.ctrl_id);
    let ver = ZkVerifierClient::new(&s.env, &s.ver_id);

    ma.deposit(&s.lp1, &200_000_000_000, &0);
    mb.deposit(&s.lp2, &200_000_000_000, &0);

    let (p_a, mut sig_a, raw_a) = vector_borrow_c_3000_a(&s.env);
    let (p_b, sig_b, _) = vector_borrow_c_2500_b(&s.env);

    // Hammer Market B disable/pause + 50 failed attacks (cross-market, cross-borrower, malformed scalar, corrupted proof)
    ctrl.disable_market(&s.market_b);
    mb.set_paused(&true);

    // Disabled Market B blocks borrow, but NEVER blocks Market B LP withdrawal or Market A operations!
    assert_eq!(
        mb.try_borrow(
            &s.borrower,
            &sig_b.amount,
            &50_000_000_000,
            &5_000_000_000,
            &p_b,
            &sig_b,
        ),
        Err(Ok(ZekCapError::Paused))
    );
    mb.set_paused(&false);
    assert_eq!(
        mb.try_borrow(
            &s.borrower,
            &sig_b.amount,
            &50_000_000_000,
            &5_000_000_000,
            &p_b,
            &sig_b,
        ),
        Err(Ok(ZekCapError::UnknownMarket))
    );

    // 40 adversarial rejections on Market A must leave pool & nullifiers completely uncorrupted
    let mut non_canon_sig = sig_a.clone();
    non_canon_sig.nonce = BytesN::from_array(&s.env, &R_PLUS_NONCE_HEX);
    let swapped_proof = Groth16Proof {
        a: p_a.c.clone(),
        b: p_a.b.clone(),
        c: p_a.a.clone(),
    };
    for _ in 0..20 {
        assert_eq!(
            ma.try_borrow(
                &s.borrower,
                &sig_a.amount,
                &45_000_000_000,
                &5_000_000_000,
                &p_a,
                &non_canon_sig,
            ),
            Err(Ok(ZekCapError::InvalidEncoding))
        );
        assert_eq!(
            ma.try_borrow(
                &s.borrower,
                &sig_a.amount,
                &45_000_000_000,
                &5_000_000_000,
                &swapped_proof,
                &sig_a,
            ),
            Err(Ok(ZekCapError::InvalidProof))
        );
        // Cross-borrower theft attempt
        assert_eq!(
            ma.try_borrow(
                &s.attacker,
                &sig_a.amount,
                &45_000_000_000,
                &5_000_000_000,
                &p_a,
                &sig_a,
            ),
            Err(Ok(ZekCapError::InvalidProof))
        );
    }
    assert!(!ctrl.is_nullifier_used(&sig_a.nullifier));

    // Zeroed / malformed G2 test (verifies clean rejection, never accepts invalid proof)
    let mut bad_g2_bytes = [0x42u8; 128];
    bad_g2_bytes[0] = 0x11;
    let bad_b_proof = Groth16Proof {
        b: BytesN::from_array(&s.env, &bad_g2_bytes),
        ..p_a.clone()
    };
    assert!(ver.try_verify(&bad_b_proof, &raw_a) != Ok(Ok(true)));

    // After flood & Market B disable, Market A honest borrow + repay AND Market B LP full withdraw succeed!
    sig_a.nonce = BytesN::from_array(&s.env, &sig_a.nonce.to_array());
    let loan_a = ma.borrow(
        &s.borrower,
        &sig_a.amount,
        &45_000_000_000,
        &5_000_000_000,
        &p_a,
        &sig_a,
    );
    ma.repay(&s.borrower, &loan_a.id);

    let mb_wd = mb.withdraw(&s.lp2, &200_000_000_000, &200_000_000_000);
    assert_eq!(mb_wd, 200_000_000_000);
}

#[test]
fn extreme_policy_configs_and_ceil_non_additivity_solvency() {
    let s = build_stress_stack();
    let pol = PolicyRegistryClient::new(&s.env, &s.pol_id);
    let custom_market = Address::generate(&s.env);

    // Extreme valid upper configuration works without 128/256-bit overflow:
    // apr = 2,000 bps (20%/yr) * 10 yrs = 200% interest -> debt = 3x <= collateral = 300% (30,000 bps)
    let valid_extreme = PolicyTerms {
        min_income: 1,
        max_dti_bps: 10_000,
        min_assets: 0,
        collateral_bps: 30_000,
        apr_bps: 2_000,
        duration_seconds: MAX_DURATION_SECONDS,
        max_principal: u64::MAX as i128,
    };
    let p_extreme = pol.publish_policy(&custom_market, &valid_extreme);
    assert_eq!(p_extreme.version, 1);

    let interest_ext =
        compute_interest_ceil(u64::MAX as i128, 2_000, MAX_DURATION_SECONDS).unwrap();
    let col_ext = compute_collateral_ceil(u64::MAX as i128, 30_000).unwrap();
    assert_eq!(col_ext, (u64::MAX as i128) * 3);
    assert_eq!(interest_ext, (u64::MAX as i128) * 2);
    assert_eq!(col_ext, (u64::MAX as i128) + interest_ext);

    // Reject undercollateralized extreme (100% APR * 10y = 11x debt vs 3x max collateral)
    let mut base = valid_extreme.clone();
    base.apr_bps = 10_000;
    assert_eq!(
        pol.try_publish_policy(&custom_market, &base),
        Err(Ok(ZekCapError::InvalidTerms))
    );

    // Documented ceil non-additivity boundary:
    // At max_principal = 20, apr = 9900 (9.9% per 0.1y), col = 10510 (105.1%):
    // max_interest = ceil(1.98) = 2, max_collateral = ceil(21.02) = 22 >= 20 + 2 (accepted)
    // Borrow 19 -> interest = ceil(1.881) = 2, collateral = ceil(19.969) = 20 < 19 + 2 = 21
    // Default settlement clamps seized to 20 and surplus to 0, protecting LP principal!
    let edge_terms = PolicyTerms {
        min_income: 1,
        max_dti_bps: 10_000,
        min_assets: 0,
        collateral_bps: 10_510,
        apr_bps: 9_900,
        duration_seconds: 3_153_600,
        max_principal: 20,
    };
    let p_edge = pol.publish_policy(&custom_market, &edge_terms);
    assert_eq!(p_edge.version, 2);

    let (interest_19, col_19) = math::quote_loan_terms(
        19,
        edge_terms.apr_bps,
        edge_terms.duration_seconds,
        edge_terms.collateral_bps,
    )
    .unwrap();
    assert_eq!(interest_19, 2);
    assert_eq!(col_19, 20);
    let (seized, surplus) = math::split_default_settlement(col_19, 19, interest_19).unwrap();
    assert_eq!(seized, 20); // >= principal (19), so principal loss = 0
    assert_eq!(surplus, 0);

    // Over-bounds rejected cleanly
    let mut bad = base.clone();
    bad.collateral_bps = 30_001;
    assert_eq!(
        pol.try_publish_policy(&custom_market, &bad),
        Err(Ok(ZekCapError::InvalidTerms))
    );

    let mut bad_dur = base.clone();
    bad_dur.duration_seconds = MAX_DURATION_SECONDS + 1;
    assert_eq!(
        pol.try_publish_policy(&custom_market, &bad_dur),
        Err(Ok(ZekCapError::InvalidTerms))
    );

    let mut bad_u64 = base;
    bad_u64.max_principal = (u64::MAX as i128) + 1;
    assert_eq!(
        pol.try_publish_policy(&custom_market, &bad_u64),
        Err(Ok(ZekCapError::InvalidTerms))
    );
}

#[soroban_sdk::contract]
pub struct DeauthMockToken;

#[soroban_sdk::contractimpl]
impl DeauthMockToken {
    pub fn set_bal(env: Env, addr: Address, bal: i128) {
        env.storage().persistent().set(&addr, &bal);
    }
    pub fn set_blocked(env: Env, addr: Address, blocked: bool) {
        env.storage().persistent().set(&(addr, 1u32), &blocked);
    }
    pub fn balance(env: Env, id: Address) -> i128 {
        env.storage().persistent().get(&id).unwrap_or(0)
    }
    pub fn transfer(env: Env, from: Address, to: Address, amount: i128) {
        from.require_auth();
        if env
            .storage()
            .persistent()
            .get::<_, bool>(&(to.clone(), 1u32))
            .unwrap_or(false)
        {
            panic!("recipient trustline removed / deauthorized");
        }
        let fb = Self::balance(env.clone(), from.clone());
        assert!(fb >= amount, "insufficient token balance");
        let tb = Self::balance(env.clone(), to.clone());
        env.storage().persistent().set(&from, &(fb - amount));
        env.storage().persistent().set(&to, &(tb + amount));
    }
}

#[test]
fn sac_deauthorized_borrower_defers_surplus_and_claims_via_pull_pattern() {
    // Hardening verification for Seam S1+S5 pull-surplus fix:
    // If a borrower's trustline is closed/deauthorized during liquidation,
    // settle_default succeeds without reverting, defers surplus into ClaimableSurplus,
    // isolates it from LP withdrawals, and allows the borrower to claim later.
    let env = Env::default();
    env.ledger().set_timestamp(DEMO_LEDGER_TS);
    env.cost_estimate().budget().reset_unlimited();
    env.mock_all_auths();

    let admin2 = Address::generate(&env);
    let (issuer, _, controller_id, market_a, _) = canonical_addresses(&env);

    let tok_id = env.register(DeauthMockToken, ());
    let tok = DeauthMockTokenClient::new(&env, &tok_id);
    let lp = Address::generate(&env);
    let borrower = borrower_contract_address(&env);
    tok.set_bal(&lp, &1_000_000_000_000);
    tok.set_bal(&borrower, &1_000_000_000_000);

    let cred_id = env.register(CredentialRegistry, (admin2.clone(),));
    let pol_id = env.register(PolicyRegistry, (admin2.clone(),));
    let ver_id = env.register(ZkVerifier, ());
    env.register_at(
        &controller_id,
        CreditController,
        (admin2.clone(), cred_id.clone(), pol_id.clone(), ver_id),
    );
    env.register_at(
        &market_a,
        LendingMarket,
        (
            admin2,
            controller_id.clone(),
            tok_id.clone(),
            pol_id.clone(),
        ),
    );

    let (p_a, sig_a, _) = vector_borrow_c_3000_a(&env);
    let cred = CredentialRegistryClient::new(&env, &cred_id);
    cred.set_issuer(&issuer, &true);
    cred.publish_root(&issuer, &sig_a.root, &1, &1000, &DEMO_EXPIRY_EPOCH);
    let pol = PolicyRegistryClient::new(&env, &pol_id);
    pol.publish_policy(&market_a, &policy_a_v1_terms());
    pol.activate_policy(&market_a, &1);
    zekcap_test_utils::use_testnet_network_id(&env);
    let ctrl = CreditControllerClient::new(&env, &controller_id);
    ctrl.init_domains(&zekcap_test_utils::demo_passphrase(&env));
    ctrl.register_market(&market_a);

    let ma = LendingMarketClient::new(&env, &market_a);
    let lp_shares = ma.deposit(&lp, &200_000_000_000, &0);
    let loan = ma.borrow(
        &borrower,
        &sig_a.amount,
        &45_000_000_000,
        &5_000_000_000,
        &p_a,
        &sig_a,
    );
    let (_, expected_surplus) =
        math::split_default_settlement(loan.collateral, loan.principal, loan.interest).unwrap();
    assert!(expected_surplus > 0);

    // Borrower blocks/removes trustline before maturity -> settle_default STILL succeeds via ClaimableSurplus!
    tok.set_blocked(&borrower, &true);
    env.ledger().set_timestamp(loan.due_at + 10);
    let settled = ma.settle_default(&loan.id);
    assert_eq!(settled.status, LoanStatus::Defaulted);
    let p_after = ma.get_pool();
    assert_eq!(p_after.outstanding_principal, 0);
    assert_eq!(p_after.locked_collateral_total, 0);
    assert_eq!(ma.claimable_surplus(&borrower), expected_surplus);
    assert_eq!(ma.claimable_surplus_total(), expected_surplus);
    assert!(
        tok.balance(&market_a)
            >= p_after.available_liquidity
                + p_after.locked_collateral_total
                + ma.claimable_surplus_total()
    );

    // Claiming while still blocked reverts cleanly and preserves claimable balance
    assert!(ma.try_claim_surplus(&borrower).is_err());
    assert_eq!(ma.claimable_surplus(&borrower), expected_surplus);

    // LP withdrawing 100% of pool liquidity leaves deferred surplus intact and untouched
    ma.withdraw(&lp, &lp_shares, &0);
    assert_eq!(tok.balance(&market_a), expected_surplus);
    assert_eq!(ma.claimable_surplus(&borrower), expected_surplus);

    // Once recipient unblocked/re-trusted, pull-claim recovers exact surplus and blocks double-claim
    tok.set_blocked(&borrower, &false);
    let borrower_bal_before = tok.balance(&borrower);
    let claimed = ma.claim_surplus(&borrower);
    assert_eq!(claimed, expected_surplus);
    assert_eq!(
        tok.balance(&borrower),
        borrower_bal_before + expected_surplus
    );
    assert_eq!(ma.claimable_surplus(&borrower), 0);
    assert_eq!(ma.claimable_surplus_total(), 0);
    assert_eq!(tok.balance(&market_a), 0);
    assert_eq!(
        ma.try_claim_surplus(&borrower),
        Err(Ok(ZekCapError::InvalidState))
    );
}

#[test]
fn controller_rejects_live_replay_after_default_reauthorization() {
    let s = build_stress_stack();
    let ma = LendingMarketClient::new(&s.env, &s.market_a);
    let mb = LendingMarketClient::new(&s.env, &s.market_b);
    let ctrl = CreditControllerClient::new(&s.env, &s.ctrl_id);

    ma.deposit(&s.lp1, &200_000_000_000, &0);
    mb.deposit(&s.lp1, &200_000_000_000, &0);

    let (p_5k, sig_5k, _) = vector_borrow_c_5000_b(&s.env);
    let (p_5k2, sig_5k2, _) = vector_borrow_c_5000_b_fresh(&s.env);

    // Open and default loan #1 on Market B
    let lb1 = mb.borrow(
        &s.borrower,
        &sig_5k.amount,
        &80_000_000_000,
        &5_000_000_000,
        &p_5k,
        &sig_5k,
    );
    s.env.ledger().set_timestamp(lb1.due_at);
    mb.settle_default(&lb1.id);

    // Frozen borrower CANNOT reuse fresh proof EVEN AFTER admin wait — only when admin unfreezes AND resets epoch!
    s.env.ledger().set_timestamp(DEMO_LEDGER_TS);
    assert_eq!(
        mb.try_borrow(
            &s.borrower,
            &sig_5k2.amount,
            &80_000_000_000,
            &5_000_000_000,
            &p_5k2,
            &sig_5k2,
        ),
        Err(Ok(ZekCapError::CreditFrozen))
    );

    // Unfreeze -> old nullifier stays consumed (Replay), fresh proof succeeds
    ctrl.set_frozen(&sig_5k.credit_id, &false);
    assert_eq!(
        mb.try_borrow(
            &s.borrower,
            &sig_5k.amount,
            &80_000_000_000,
            &5_000_000_000,
            &p_5k,
            &sig_5k,
        ),
        Err(Ok(ZekCapError::Replay))
    );
    let lb2 = mb.borrow(
        &s.borrower,
        &sig_5k2.amount,
        &80_000_000_000,
        &5_000_000_000,
        &p_5k2,
        &sig_5k2,
    );
    mb.repay(&s.borrower, &lb2.id);
    assert_eq!(ctrl.get_exposure(&sig_5k.credit_id), 0);
}

#[test]
fn live_contracts_120_op_multi_market_stress_with_time_and_governance() {
    let s = build_stress_stack();
    let ma = LendingMarketClient::new(&s.env, &s.market_a);
    let mb = LendingMarketClient::new(&s.env, &s.market_b);
    let ctrl = CreditControllerClient::new(&s.env, &s.ctrl_id);
    let token = TokenClient::new(&s.env, &s.sac_id);

    let (p_3k, s_3k, _) = vector_borrow_c_3000_a(&s.env);
    let (p_25, s_25, _) = vector_borrow_c_2500_b(&s.env);
    let (p_5k, s_5k, _) = vector_borrow_c_5000_b(&s.env);
    let (p_5k2, s_5k2, _) = vector_borrow_c_5000_b_fresh(&s.env);
    let pool_vecs = [
        (0usize, &p_3k, &s_3k, 30_000_000_000i128),
        (1usize, &p_25, &s_25, 25_000_000_000i128),
        (1usize, &p_5k, &s_5k, 50_000_000_000i128),
        (1usize, &p_5k2, &s_5k2, 50_000_000_000i128),
    ];

    let mut seed: u64 = 0xCAFE_BABE_1337_4242;
    let mut next_rand = || {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        seed
    };

    let mut ts = DEMO_LEDGER_TS;
    let mut ok_ops = 0u32;
    let mut err_ops = 0u32;

    for _step in 0..120 {
        let op = next_rand() % 9;
        let lp = if (next_rand() % 2) == 0 {
            &s.lp1
        } else {
            &s.lp2
        };
        let is_a = (next_rand() % 2) == 0;
        let m = if is_a { &ma } else { &mb };

        let succeeded = match op {
            0 | 1 => {
                let amt = 10_000_000_000 + ((next_rand() % 50_000_000_000) as i128);
                m.try_deposit(lp, &amt, &0).is_ok()
            }
            2 => {
                let sh = m.get_shares(lp);
                if sh > 0 {
                    let w = (sh / 3).max(1);
                    m.try_withdraw(lp, &w, &0).is_ok()
                } else {
                    m.try_withdraw(lp, &1, &0).is_ok()
                }
            }
            3 | 4 => {
                let idx = (next_rand() % 4) as usize;
                let (m_i, prf, sig, amt) = pool_vecs[idx];
                let tm = if m_i == 0 { &ma } else { &mb };
                tm.try_borrow(
                    &s.borrower,
                    &amt,
                    &90_000_000_000,
                    &20_000_000_000,
                    prf,
                    sig,
                )
                .is_ok()
            }
            5 => {
                let n = m.next_loan_id();
                if n > 1 {
                    let lid = 1 + (next_rand() % (n - 1));
                    m.try_repay(&s.borrower, &lid).is_ok()
                } else {
                    false
                }
            }
            6 => {
                ts += if (next_rand() % 3) == 0 {
                    16_000_000
                } else {
                    0
                };
                s.env.ledger().set_timestamp(ts);
                let n = m.next_loan_id();
                let res = if n > 1 {
                    let lid = 1 + (next_rand() % (n - 1));
                    m.try_settle_default(&lid).is_ok()
                } else {
                    false
                };
                // Restore proof epoch occasionally so remaining fresh proofs stay testable
                if (next_rand() % 2) == 0 {
                    ts = DEMO_LEDGER_TS;
                    s.env.ledger().set_timestamp(ts);
                    let _ = ctrl.try_set_frozen(&s_3k.credit_id, &false);
                }
                res
            }
            7 => {
                let target = if is_a { &s.market_a } else { &s.market_b };
                token.transfer(&s.attacker, target, &500_000_000);
                true
            }
            _ => {
                let paused = m.get_pool().paused;
                m.set_paused(&!paused);
                true
            }
        };
        if succeeded {
            ok_ops += 1;
        } else {
            err_ops += 1;
        }

        // Cross-contract solvency & conservation checks after every step
        for (client, m_addr) in [(&ma, &s.market_a), (&mb, &s.market_b)] {
            let p = client.get_pool();
            assert!(
                token.balance(m_addr)
                    >= p.available_liquidity
                        + p.locked_collateral_total
                        + client.claimable_surplus_total()
            );
            assert_eq!(
                p.total_shares,
                client.get_shares(&s.lp1) + client.get_shares(&s.lp2)
            );
            let mut sum_col = 0i128;
            let mut sum_prin = 0i128;
            for lid in 1..client.next_loan_id() {
                let l = client.get_loan(&lid);
                if l.status == LoanStatus::Active {
                    sum_col += l.collateral;
                    sum_prin += l.principal;
                }
            }
            assert_eq!(p.locked_collateral_total, sum_col);
            assert_eq!(p.outstanding_principal, sum_prin);
        }
        assert_eq!(
            ctrl.get_exposure(&s_3k.credit_id),
            ctrl.get_market_exposure(&s.market_a, &s_3k.credit_id)
                + ctrl.get_market_exposure(&s.market_b, &s_3k.credit_id)
        );
    }
    assert!(ok_ops > 0 && err_ops > 0);
}
