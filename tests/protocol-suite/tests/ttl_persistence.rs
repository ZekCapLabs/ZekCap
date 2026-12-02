use credential_registry::{CredentialRegistry, CredentialRegistryClient};
use credit_controller::{CreditController, CreditControllerClient};
use lending_market::{LendingMarket, LendingMarketClient};
use policy_registry::{PolicyRegistry, PolicyRegistryClient};
use soroban_sdk::{
    testutils::{
        storage::{Instance as _, Persistent as _},
        Address as _, Ledger,
    },
    token::StellarAssetClient,
    Address, Env,
};
use zekcap_sdk::{credit_domain, proof_domain, CIRCUIT_VERSION_V1_NUM};
use zekcap_test_utils::{
    borrower_contract_address, canonical_addresses, policy_a_v1_terms, vector_borrow_c_3000_a,
    DEMO_EXPIRY_EPOCH, DEMO_LEDGER_TS, DEMO_PASSPHRASE,
};
use zk_verifier::{ZkVerifier, ZkVerifierClient};

#[test]
fn persistent_keys_survive_and_extend_ttl_explicitly() {
    let env = Env::default();
    env.ledger().set_sequence_number(100);
    env.ledger().set_timestamp(DEMO_LEDGER_TS);
    env.cost_estimate().budget().reset_unlimited();
    env.mock_all_auths();

    let admin = Address::generate(&env);
    let lp = Address::generate(&env);
    let sac_admin = Address::generate(&env);
    let (issuer, _, controller_id, market_a, _) = canonical_addresses(&env);
    let borrower = borrower_contract_address(&env);

    let sac = env.register_stellar_asset_contract_v2(sac_admin);
    let sac_id = sac.address();
    let mint = StellarAssetClient::new(&env, &sac_id);
    mint.mint(&lp, &1_000_000_000_000);
    mint.mint(&borrower, &500_000_000_000);

    let cred_id = env.register(CredentialRegistry, (admin.clone(),));
    let pol_id = env.register(PolicyRegistry, (admin.clone(),));
    let ver_id = env.register(ZkVerifier, ());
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

    let cred = CredentialRegistryClient::new(&env, &cred_id);
    let pol = PolicyRegistryClient::new(&env, &pol_id);
    let ver = ZkVerifierClient::new(&env, &ver_id);
    let ctrl = CreditControllerClient::new(&env, &controller_id);
    let ma = LendingMarketClient::new(&env, &market_a);

    let (proof_a, sig_a, _) = vector_borrow_c_3000_a(&env);
    cred.set_issuer(&issuer, &true);
    cred.publish_root(&issuer, &sig_a.root, &1, &1000, &DEMO_EXPIRY_EPOCH);

    let p_a = pol.publish_policy(&market_a, &policy_a_v1_terms());
    pol.activate_policy(&market_a, &p_a.version);

    let c_dom = credit_domain(&env, DEMO_PASSPHRASE, &controller_id);
    let p_dom = proof_domain(
        &env,
        CIRCUIT_VERSION_V1_NUM,
        DEMO_PASSPHRASE,
        &controller_id,
    );
    zekcap_test_utils::use_testnet_network_id(&env);
    assert_eq!(
        ctrl.init_domains(&zekcap_test_utils::demo_passphrase(&env)),
        p_dom
    );
    let _ = &c_dom;
    ctrl.register_market(&market_a);

    ma.deposit(&lp, &500_000_000_000, &0);
    let loan = ma.borrow(
        &borrower,
        &sig_a.amount,
        &45_000_000_000,
        &5_000_000_000,
        &proof_a,
        &sig_a,
    );

    // 1. Verify critical security records are stored strictly in Persistent storage with long TTLs
    env.as_contract(&controller_id, || {
        let null_ttl = env.storage().persistent().get_ttl(
            &credit_controller::storage::DataKey::ConsumedNullifier(sig_a.nullifier.clone()),
        );
        let exp_ttl =
            env.storage()
                .persistent()
                .get_ttl(&credit_controller::storage::DataKey::Exposure(
                    sig_a.credit_id.clone(),
                ));
        let res_ttl =
            env.storage()
                .persistent()
                .get_ttl(&credit_controller::storage::DataKey::Reservation(
                    credit_controller::storage::MarketLoanKey {
                        market: market_a.clone(),
                        loan_id: loan.id,
                    },
                ));
        assert!(null_ttl >= 2_592_000);
        assert!(exp_ttl >= 2_592_000);
        assert!(res_ttl >= 2_592_000);
    });

    env.as_contract(&cred_id, || {
        let root_ttl =
            env.storage()
                .persistent()
                .get_ttl(&credential_registry::storage::DataKey::Root(
                    sig_a.root.clone(),
                ));
        assert!(root_ttl >= 2_592_000);
    });

    env.as_contract(&pol_id, || {
        let pol_ttl =
            env.storage()
                .persistent()
                .get_ttl(&policy_registry::storage::DataKey::Policy(
                    policy_registry::storage::MarketPolicyKey {
                        market: market_a.clone(),
                        version: p_a.version,
                    },
                ));
        assert!(pol_ttl >= 2_592_000);
    });

    env.as_contract(&market_a, || {
        let loan_ttl = env
            .storage()
            .persistent()
            .get_ttl(&lending_market::storage::DataKey::Loan(loan.id));
        let lp_ttl = env
            .storage()
            .persistent()
            .get_ttl(&lending_market::storage::DataKey::LpShares(lp.clone()));
        assert!(loan_ttl >= 2_592_000);
        assert!(lp_ttl >= 2_592_000);
    });

    // 2. Advance ledger past threshold window and confirm explicit extend_*_ttl restores full TTLs
    env.ledger().set_sequence_number(2_550_000);

    cred.extend_root_ttl(&issuer, &sig_a.root);
    pol.extend_market_policy_ttl(&market_a, &p_a.version);
    ver.extend_ttl();
    ctrl.extend_credit_ttl(&market_a, &loan.id, &sig_a.credit_id, &sig_a.nullifier);
    ma.extend_loan_ttl(&loan.id);
    ma.extend_lp_ttl(&lp);

    env.as_contract(&controller_id, || {
        let null_ttl = env.storage().persistent().get_ttl(
            &credit_controller::storage::DataKey::ConsumedNullifier(sig_a.nullifier.clone()),
        );
        assert!(null_ttl >= 2_592_000);
        assert!(env.storage().instance().get_ttl() >= 518_400);
    });

    env.as_contract(&market_a, || {
        let loan_ttl = env
            .storage()
            .persistent()
            .get_ttl(&lending_market::storage::DataKey::Loan(loan.id));
        assert!(loan_ttl >= 2_592_000);
    });

    // 3. Eviction / missing persistent root simulation -> credential_registry fails closed
    env.as_contract(&cred_id, || {
        env.storage()
            .persistent()
            .remove(&credential_registry::storage::DataKey::Root(
                sig_a.root.clone(),
            ));
    });
    assert!(!cred.is_active(&sig_a.root, &sig_a.epoch));
}
