extern crate std;

use credential_registry::{CredentialRegistry, CredentialRegistryClient};
use credit_controller::{CreditController, CreditControllerClient};
use policy_registry::{PolicyRegistry, PolicyRegistryClient};
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    token::{StellarAssetClient, TokenClient},
    Address, Env,
};
use zekcap_protocol_types::{LoanStatus, ZekCapError};
use zekcap_sdk::{credit_domain, proof_domain, CIRCUIT_VERSION_V1_NUM};
use zekcap_test_utils::{
    borrower_contract_address, canonical_addresses, policy_a_v1_terms, policy_b_v1_terms,
    vector_borrow_c_2500_b, vector_borrow_c_3000_a, vector_borrow_c_5000_b,
    vector_borrow_c_5000_b_fresh, DEMO_EXPIRY_EPOCH, DEMO_LEDGER_TS, DEMO_PASSPHRASE,
};
use zk_verifier::ZkVerifier;

use crate::{LendingMarket, LendingMarketClient};

struct FullProtocolFixture {
    env: Env,
    _admin: Address,
    lp: Address,
    borrower: Address,
    sac_id: Address,
    pol_id: Address,
    ctrl_id: Address,
    market_a: Address,
    market_b: Address,
}

fn setup_full_protocol() -> FullProtocolFixture {
    let env = Env::default();
    env.ledger().set_timestamp(DEMO_LEDGER_TS);
    env.cost_estimate().budget().reset_unlimited();
    env.mock_all_auths();

    let admin = Address::generate(&env);
    let lp = Address::generate(&env);
    let sac_admin = Address::generate(&env);
    let (issuer, _borrower_g, controller_id, market_a, market_b) = canonical_addresses(&env);
    let borrower = borrower_contract_address(&env);

    let sac = env.register_stellar_asset_contract_v2(sac_admin.clone());
    let sac_id = sac.address();
    let sac_mint = StellarAssetClient::new(&env, &sac_id);
    sac_mint.mint(&lp, &1_000_000_000_000); // 100,000 tokens
    sac_mint.mint(&borrower, &500_000_000_000); // 50,000 tokens

    let cred_id = env.register(CredentialRegistry, (admin.clone(),));
    let pol_id = env.register(PolicyRegistry, (admin.clone(),));
    let ver_id = env.register(ZkVerifier, ());

    let c_dom = credit_domain(&env, DEMO_PASSPHRASE, &controller_id);
    let p_dom = proof_domain(
        &env,
        CIRCUIT_VERSION_V1_NUM,
        DEMO_PASSPHRASE,
        &controller_id,
    );
    env.register_at(
        &controller_id,
        CreditController,
        (admin.clone(), cred_id.clone(), pol_id.clone(), ver_id),
    );
    zekcap_test_utils::use_testnet_network_id(&env);
    assert_eq!(
        CreditControllerClient::new(&env, &controller_id)
            .init_domains(&zekcap_test_utils::demo_passphrase(&env)),
        p_dom
    );
    let _ = &c_dom;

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
    ctrl.register_market(&market_a);
    ctrl.register_market(&market_b);

    LendingMarketClient::new(&env, &market_a).deposit(&lp, &200_000_000_000, &0);
    LendingMarketClient::new(&env, &market_b).deposit(&lp, &200_000_000_000, &0);

    FullProtocolFixture {
        env,
        _admin: admin,
        lp,
        borrower,
        sac_id,
        pol_id,
        ctrl_id: controller_id,
        market_a,
        market_b,
    }
}

#[test]
fn lp_deposit_withdraw_slippage_donation_exclusion_and_liquidity_guards() {
    let f = setup_full_protocol();
    let ma = LendingMarketClient::new(&f.env, &f.market_a);
    let token = TokenClient::new(&f.env, &f.sac_id);
    let donor = Address::generate(&f.env);
    StellarAssetClient::new(&f.env, &f.sac_id).mint(&donor, &100_000_000_000);

    // Direct unsolicited donation does NOT inflate LP share NAV or affect withdraw
    token.transfer(&donor, &f.market_a, &50_000_000_000);
    let pool = ma.get_pool();
    assert_eq!(pool.available_liquidity, 200_000_000_000);
    assert!(token.balance(&f.market_a) >= pool.available_liquidity + pool.locked_collateral_total);

    // Subsequent deposit respects slippage & mints 1:1 shares against NAV
    assert_eq!(
        ma.try_deposit(&donor, &10_000_000_000, &10_000_000_001),
        Err(Ok(ZekCapError::SlippageExceeded))
    );
    let minted = ma.deposit(&donor, &10_000_000_000, &10_000_000_000);
    assert_eq!(minted, 10_000_000_000);

    // Partial withdraw succeeds
    let out = ma.withdraw(&donor, &5_000_000_000, &5_000_000_000);
    assert_eq!(out, 5_000_000_000);

    // Slippage guard on withdraw
    assert_eq!(
        ma.try_withdraw(&donor, &5_000_000_000, &5_000_000_001),
        Err(Ok(ZekCapError::SlippageExceeded))
    );
}

#[test]
fn executes_10_step_cross_market_sac_borrow_repay_and_policy_v2_upgrade() {
    let f = setup_full_protocol();
    let ma = LendingMarketClient::new(&f.env, &f.market_a);
    let mb = LendingMarketClient::new(&f.env, &f.market_b);
    let ctrl = CreditControllerClient::new(&f.env, &f.ctrl_id);
    let pol = PolicyRegistryClient::new(&f.env, &f.pol_id);
    let token = TokenClient::new(&f.env, &f.sac_id);

    let (p_3k, sig_3k, _) = vector_borrow_c_3000_a(&f.env);
    let (p_25, sig_25, _) = vector_borrow_c_2500_b(&f.env);
    let (p_5k, sig_5k, _) = vector_borrow_c_5000_b(&f.env);
    let (p_5k_fresh, sig_5k_fresh, _) = vector_borrow_c_5000_b_fresh(&f.env);

    let borrower_bal_start = token.balance(&f.borrower);

    // 1. Borrow 3,000 on Market A (130% col = 3,900; 5% APR 90d ceil)
    f.env.cost_estimate().budget().reset_tracker();
    let loan_a = ma.borrow(
        &f.borrower,
        &30_000_000_000,
        &40_000_000_000,
        &10_000_000_000,
        &p_3k,
        &sig_3k,
    );
    let borrow_cpu = f.env.cost_estimate().budget().cpu_instruction_cost();
    let borrow_mem = f.env.cost_estimate().budget().memory_bytes_cost();
    std::println!("Full Market A borrow (w/ real Groth16) CPU={borrow_cpu}, MEM={borrow_mem}");

    assert_eq!(loan_a.collateral, 39_000_000_000);
    assert_eq!(loan_a.status, LoanStatus::Active);
    assert_eq!(ctrl.get_exposure(&sig_3k.credit_id), 30_000_000_000);

    // LP cannot withdraw locked collateral or unavailable principal when market liquidity < shares NAV
    assert_eq!(
        ma.try_withdraw(&f.lp, &200_000_000_000, &0),
        Err(Ok(ZekCapError::InsufficientLiquidity))
    );

    // 2. Borrow 2,500 on Market B (150% col = 3,750) -> shared exposure = 5,500
    let loan_b1 = mb.borrow(
        &f.borrower,
        &25_000_000_000,
        &50_000_000_000,
        &10_000_000_000,
        &p_25,
        &sig_25,
    );
    assert_eq!(loan_b1.collateral, 37_500_000_000);
    assert_eq!(ctrl.get_exposure(&sig_25.credit_id), 55_000_000_000);

    // 3. Attempt 5,000 on Market B -> fails AllowanceExceeded, pool & nullifier untouched
    let mb_pool_before = mb.get_pool();
    assert!(mb
        .try_borrow(
            &f.borrower,
            &50_000_000_000,
            &80_000_000_000,
            &10_000_000_000,
            &p_5k,
            &sig_5k,
        )
        .is_err());
    assert_eq!(mb.get_pool(), mb_pool_before);
    assert!(!ctrl.is_nullifier_used(&sig_5k.nullifier));

    // 4. Pause Market A -> repay MUST still work cleanly and return collateral + interest to pool
    ma.set_paused(&true);
    assert!(ma.try_deposit(&f.lp, &1_000_000_000, &0).is_err());
    let repaid_a = ma.repay(&f.borrower, &loan_a.id);
    assert_eq!(repaid_a.status, LoanStatus::Repaid);
    assert_eq!(ctrl.get_exposure(&sig_3k.credit_id), 25_000_000_000);
    assert_eq!(
        ma.get_pool().available_liquidity,
        200_000_000_000 + loan_a.interest
    );
    assert_eq!(ma.get_pool().locked_collateral_total, 0);

    // Double repay rejected
    assert_eq!(
        ma.try_repay(&f.borrower, &loan_a.id),
        Err(Ok(ZekCapError::InvalidState))
    );

    // 5. Borrow 5,000 on Market B now succeeds -> exposure = 7,500
    let loan_b2 = mb.borrow(
        &f.borrower,
        &50_000_000_000,
        &80_000_000_000,
        &10_000_000_000,
        &p_5k_fresh,
        &sig_5k_fresh,
    );
    assert_eq!(ctrl.get_exposure(&sig_5k_fresh.credit_id), 75_000_000_000);

    // 6. Upgrade Market B Policy to stricter V2 -> active V1 loans remain unaffected and repayable!
    let mut stricter = policy_b_v1_terms();
    stricter.min_income = 90_000_000_000;
    pol.publish_policy(&f.market_b, &stricter);
    pol.activate_policy(&f.market_b, &2);

    // Active V1 loan_b2 can still repay cleanly even after V2 activation
    let repaid_b2 = mb.repay(&f.borrower, &loan_b2.id);
    assert_eq!(repaid_b2.status, LoanStatus::Repaid);
    assert_eq!(ctrl.get_exposure(&sig_5k_fresh.credit_id), 25_000_000_000);

    // Early default settlement before due_at rejected
    assert_eq!(
        mb.try_settle_default(&loan_b1.id),
        Err(Ok(ZekCapError::NotDue))
    );

    // Advance ledger past due_at -> permissionless settle_default seizes debt, returns surplus, releases exposure!
    f.env.ledger().set_timestamp(loan_b1.due_at);
    let bal_before_default = token.balance(&f.borrower);
    let def_b1 = mb.settle_default(&loan_b1.id);
    assert_eq!(def_b1.status, LoanStatus::Defaulted);
    assert_eq!(ctrl.get_exposure(&sig_25.credit_id), 0);

    let surplus = loan_b1.collateral - (loan_b1.principal + loan_b1.interest);
    assert_eq!(token.balance(&f.borrower) - bal_before_default, surplus);

    // Overall SAC conservation across Market A & Market B
    let pa = ma.get_pool();
    let pb = mb.get_pool();
    assert_eq!(
        token.balance(&f.market_a),
        pa.available_liquidity + pa.locked_collateral_total
    );
    assert_eq!(
        token.balance(&f.market_b),
        pb.available_liquidity + pb.locked_collateral_total
    );
    assert!(borrower_bal_start > token.balance(&f.borrower)); // paid interest across repaid/defaulted loans
}

#[test]
fn failed_sac_transfer_rolls_back_controller_nullifier_and_exposure_atomically() {
    let f = setup_full_protocol();
    let ma = LendingMarketClient::new(&f.env, &f.market_a);
    let ctrl = CreditControllerClient::new(&f.env, &f.ctrl_id);
    let token = TokenClient::new(&f.env, &f.sac_id);

    // Drain borrower SAC balance so collateral transfer MUST fail inside borrow()
    let sink = Address::generate(&f.env);
    let bal = token.balance(&f.borrower);
    token.transfer(&f.borrower, &sink, &bal);
    assert_eq!(token.balance(&f.borrower), 0);

    let (p_3k, sig_3k, _) = vector_borrow_c_3000_a(&f.env);
    let res = ma.try_borrow(
        &f.borrower,
        &30_000_000_000,
        &40_000_000_000,
        &10_000_000_000,
        &p_3k,
        &sig_3k,
    );
    assert!(res.is_err());

    // Atomic Soroban revert: controller exposure = 0 AND nullifier remains unconsumed!
    assert_eq!(ctrl.get_exposure(&sig_3k.credit_id), 0);
    assert!(!ctrl.is_nullifier_used(&sig_3k.nullifier));
    assert_eq!(ma.next_loan_id(), 1);
    assert_eq!(ma.get_pool().available_liquidity, 200_000_000_000);
}
