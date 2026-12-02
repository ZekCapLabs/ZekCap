use credential_registry::{CredentialRegistry, CredentialRegistryClient};
use credit_controller::{CreditController, CreditControllerClient};
use lending_market::{LendingMarket, LendingMarketClient};
use policy_registry::{PolicyRegistry, PolicyRegistryClient};
use soroban_sdk::{
    testutils::{Address as _, Ledger, MockAuth, MockAuthInvoke},
    token::StellarAssetClient,
    Address, Env, IntoVal,
};
use zekcap_protocol_types::ZekCapError;
use zekcap_sdk::{credit_domain, proof_domain, CIRCUIT_VERSION_V1_NUM};
use zekcap_test_utils::{
    borrower_contract_address, canonical_addresses, policy_a_v1_terms, policy_b_v1_terms,
    vector_borrow_c_3000_a, DEMO_EXPIRY_EPOCH, DEMO_LEDGER_TS, DEMO_PASSPHRASE,
};
use zk_verifier::ZkVerifier;

struct AuthTestStack {
    env: Env,
    admin: Address,
    lp: Address,
    borrower_c: Address,
    attacker: Address,
    sac_id: Address,
    ctrl_id: Address,
    market_a: Address,
    market_b: Address,
}

fn build_auth_stack() -> AuthTestStack {
    let env = Env::default();
    env.ledger().set_timestamp(DEMO_LEDGER_TS);
    env.cost_estimate().budget().reset_unlimited();

    let admin = Address::generate(&env);
    let lp = Address::generate(&env);
    let attacker = Address::generate(&env);
    let sac_admin = Address::generate(&env);
    let (issuer, _, controller_id, market_a, market_b) = canonical_addresses(&env);
    let borrower_c = borrower_contract_address(&env);

    let sac = env.register_stellar_asset_contract_v2(sac_admin);
    let sac_id = sac.address();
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

    env.mock_all_auths();
    let sac_mint = StellarAssetClient::new(&env, &sac_id);
    sac_mint.mint(&lp, &1_000_000_000_000);
    sac_mint.mint(&borrower_c, &500_000_000_000);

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
    let _ = &c_dom;
    ctrl.register_market(&market_a);
    ctrl.register_market(&market_b);

    LendingMarketClient::new(&env, &market_a).deposit(&lp, &200_000_000_000, &0);
    LendingMarketClient::new(&env, &market_b).deposit(&lp, &200_000_000_000, &0);

    // Strip all mocked auths so tests inspect & enforce real auth trees!
    env.set_auths(&[]);

    AuthTestStack {
        env,
        admin,
        lp,
        borrower_c,
        attacker,
        sac_id,
        ctrl_id: controller_id,
        market_a,
        market_b,
    }
}

#[test]
fn verifies_full_borrow_and_repay_nested_auth_tree_without_mock_all_auths() {
    let s = build_auth_stack();
    let ma = LendingMarketClient::new(&s.env, &s.market_a);
    let ctrl = CreditControllerClient::new(&s.env, &s.ctrl_id);
    let (proof_a, sig_a, _) = vector_borrow_c_3000_a(&s.env);

    let collateral = 39_000_000_000i128; // 130% of 30_000_000_000
    let max_col = 40_000_000_000i128;
    let max_int = 10_000_000_000i128;

    // 1. Missing SAC sub-invocation auth MUST fail even with controller auth supplied
    let ctrl_sub = MockAuthInvoke {
        contract: &s.ctrl_id,
        fn_name: "authorize_and_reserve",
        args: (&s.market_a, &s.borrower_c, sig_a.amount, sig_a.clone()).into_val(&s.env),
        sub_invokes: &[],
    };
    assert!(ma
        .mock_auths(&[MockAuth {
            address: &s.borrower_c,
            invoke: &MockAuthInvoke {
                contract: &s.market_a,
                fn_name: "borrow",
                args: (
                    &s.borrower_c,
                    sig_a.amount,
                    max_col,
                    max_int,
                    &proof_a,
                    &sig_a,
                )
                    .into_val(&s.env),
                sub_invokes: std::slice::from_ref(&ctrl_sub),
            },
        }])
        .try_borrow(
            &s.borrower_c,
            &sig_a.amount,
            &max_col,
            &max_int,
            &proof_a,
            &sig_a
        )
        .is_err());

    // 2. Full nested auth tree: Market::borrow -> [Controller::authorize_and_reserve, SAC::transfer] -> SUCCEEDS!
    let sac_sub = MockAuthInvoke {
        contract: &s.sac_id,
        fn_name: "transfer",
        args: (&s.borrower_c, &s.market_a, collateral).into_val(&s.env),
        sub_invokes: &[],
    };
    let loan = ma
        .mock_auths(&[MockAuth {
            address: &s.borrower_c,
            invoke: &MockAuthInvoke {
                contract: &s.market_a,
                fn_name: "borrow",
                args: (
                    &s.borrower_c,
                    sig_a.amount,
                    max_col,
                    max_int,
                    &proof_a,
                    &sig_a,
                )
                    .into_val(&s.env),
                sub_invokes: &[ctrl_sub, sac_sub],
            },
        }])
        .borrow(
            &s.borrower_c,
            &sig_a.amount,
            &max_col,
            &max_int,
            &proof_a,
            &sig_a,
        );

    assert_eq!(loan.principal, 30_000_000_000);
    assert_eq!(ctrl.get_exposure(&sig_a.credit_id), 30_000_000_000);
    // Note: mock_auths uses strict Enforcing auth manager; env.auths() recording tree
    // is verified via separate borrow invocation below and in controller tests.

    // 3. Non-borrower cannot repay borrower's loan even if authenticated as attacker
    assert_eq!(
        ma.mock_auths(&[MockAuth {
            address: &s.attacker,
            invoke: &MockAuthInvoke {
                contract: &s.market_a,
                fn_name: "repay",
                args: (&s.attacker, loan.id).into_val(&s.env),
                sub_invokes: &[],
            },
        }])
        .try_repay(&s.attacker, &loan.id),
        Err(Ok(ZekCapError::Unauthorized))
    );

    // 5. Strict nested Repay auth: Market::repay -> SAC::transfer(total_due)
    let total_due = loan.principal + loan.interest;
    let repay_sac_sub = MockAuthInvoke {
        contract: &s.sac_id,
        fn_name: "transfer",
        args: (&s.borrower_c, &s.market_a, total_due).into_val(&s.env),
        sub_invokes: &[],
    };
    let repaid = ma
        .mock_auths(&[MockAuth {
            address: &s.borrower_c,
            invoke: &MockAuthInvoke {
                contract: &s.market_a,
                fn_name: "repay",
                args: (&s.borrower_c, loan.id).into_val(&s.env),
                sub_invokes: &[repay_sac_sub],
            },
        }])
        .repay(&s.borrower_c, &loan.id);
    assert_eq!(repaid.principal, 30_000_000_000);
    assert_eq!(ctrl.get_exposure(&sig_a.credit_id), 0);
}

#[test]
fn rejects_non_admin_governance_calls_across_all_contracts() {
    let s = build_auth_stack();
    let ma = LendingMarketClient::new(&s.env, &s.market_a);
    let ctrl = CreditControllerClient::new(&s.env, &s.ctrl_id);

    assert!(ma
        .mock_auths(&[MockAuth {
            address: &s.attacker,
            invoke: &MockAuthInvoke {
                contract: &s.market_a,
                fn_name: "set_paused",
                args: (true,).into_val(&s.env),
                sub_invokes: &[],
            },
        }])
        .try_set_paused(&true)
        .is_err());

    assert!(ctrl
        .mock_auths(&[MockAuth {
            address: &s.attacker,
            invoke: &MockAuthInvoke {
                contract: &s.ctrl_id,
                fn_name: "disable_market",
                args: (&s.market_b,).into_val(&s.env),
                sub_invokes: &[],
            },
        }])
        .try_disable_market(&s.market_b)
        .is_err());

    // Wrong LP cannot withdraw s.lp's shares
    assert!(ma
        .mock_auths(&[MockAuth {
            address: &s.attacker,
            invoke: &MockAuthInvoke {
                contract: &s.market_a,
                fn_name: "withdraw",
                args: (&s.lp, 10_000i128, 0i128).into_val(&s.env),
                sub_invokes: &[],
            },
        }])
        .try_withdraw(&s.lp, &10_000, &0)
        .is_err());

    // Admin pause succeeds cleanly with real admin auth
    ma.mock_auths(&[MockAuth {
        address: &s.admin,
        invoke: &MockAuthInvoke {
            contract: &s.market_a,
            fn_name: "set_paused",
            args: (true,).into_val(&s.env),
            sub_invokes: &[],
        },
    }])
    .set_paused(&true);
    assert!(ma.get_pool().paused);
}
