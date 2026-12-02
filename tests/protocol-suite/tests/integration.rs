use credential_registry::{CredentialRegistry, CredentialRegistryClient};
use credit_controller::{CreditController, CreditControllerClient};
use lending_market::{LendingMarket, LendingMarketClient};
use policy_registry::{PolicyRegistry, PolicyRegistryClient};
use soroban_sdk::{
    testutils::{Address as _, Ledger, MockAuth, MockAuthInvoke},
    token::{StellarAssetClient, TokenClient},
    Address, Env, IntoVal,
};
use zekcap_protocol_types::{Groth16Proof, LoanStatus, PublicSignals, ZekCapError};
use zekcap_sdk::{credit_domain, proof_domain, CIRCUIT_VERSION_V1_NUM};
use zekcap_test_utils::{
    borrower_contract_address, canonical_addresses, policy_a_v1_terms, policy_b_v1_terms,
    vector_borrow_c_2500_b, vector_borrow_c_3000_a, vector_borrow_c_5000_b_fresh,
    DEMO_EXPIRY_EPOCH, DEMO_LEDGER_TS, DEMO_PASSPHRASE,
};
use zk_verifier::ZkVerifier;

#[test]
fn market_a_and_b_maintain_independent_pools_and_prevent_controller_swap_while_active() {
    let env = Env::default();
    env.ledger().set_timestamp(DEMO_LEDGER_TS);
    env.cost_estimate().budget().reset_unlimited();
    env.mock_all_auths();

    let admin = Address::generate(&env);
    let lp_a = Address::generate(&env);
    let lp_b = Address::generate(&env);
    let sac_admin = Address::generate(&env);
    let (issuer, _, controller_id, market_a, market_b) = canonical_addresses(&env);
    let borrower = borrower_contract_address(&env);

    let sac = env.register_stellar_asset_contract_v2(sac_admin);
    let sac_id = sac.address();
    let mint = StellarAssetClient::new(&env, &sac_id);
    mint.mint(&lp_a, &200_000_000_000);
    mint.mint(&lp_b, &150_000_000_000);
    mint.mint(&borrower, &500_000_000_000);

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

    let ma = LendingMarketClient::new(&env, &market_a);
    let mb = LendingMarketClient::new(&env, &market_b);
    ma.deposit(&lp_a, &100_000_000_000, &0);
    mb.deposit(&lp_b, &150_000_000_000, &0);

    // Clear bootstrap mocks so every protocol operation below must satisfy strict explicit auth
    env.set_auths(&[]);

    // Slippage violation on borrow (max_collateral too low)
    let (p_3k, sig_3k, _) = vector_borrow_c_3000_a(&env);
    assert_eq!(
        ma.mock_auths(&[MockAuth {
            address: &borrower,
            invoke: &MockAuthInvoke {
                contract: &market_a,
                fn_name: "borrow",
                args: (
                    &borrower,
                    sig_3k.amount,
                    38_999_999_999i128,
                    10_000_000_000i128,
                    &p_3k,
                    &sig_3k,
                )
                    .into_val(&env),
                sub_invokes: &[],
            },
        }])
        .try_borrow(
            &borrower,
            &30_000_000_000,
            &38_999_999_999,
            &10_000_000_000,
            &p_3k,
            &sig_3k
        ),
        Err(Ok(ZekCapError::SlippageExceeded))
    );

    // Helper for strict nested MockAuth trees: Market::borrow -> [Controller::authorize_and_reserve, SAC::transfer]
    let borrow_on_market = |client: &LendingMarketClient<'_>,
                            m_id: &Address,
                            max_col: i128,
                            collateral: i128,
                            proof: &Groth16Proof,
                            sig: &PublicSignals| {
        let ctrl_sub = MockAuthInvoke {
            contract: &controller_id,
            fn_name: "authorize_and_reserve",
            args: (m_id, &borrower, sig.amount, sig.clone()).into_val(&env),
            sub_invokes: &[],
        };
        let sac_sub = MockAuthInvoke {
            contract: &sac_id,
            fn_name: "transfer",
            args: (&borrower, m_id, collateral).into_val(&env),
            sub_invokes: &[],
        };
        client
            .mock_auths(&[MockAuth {
                address: &borrower,
                invoke: &MockAuthInvoke {
                    contract: m_id,
                    fn_name: "borrow",
                    args: (
                        &borrower,
                        sig.amount,
                        max_col,
                        10_000_000_000i128,
                        proof,
                        sig,
                    )
                        .into_val(&env),
                    sub_invokes: &[ctrl_sub, sac_sub],
                },
            }])
            .borrow(
                &borrower,
                &sig.amount,
                &max_col,
                &10_000_000_000,
                proof,
                sig,
            )
    };

    // Valid borrow on Market A (130% of 30_000_000_000 = 39_000_000_000 collateral)
    let la = borrow_on_market(
        &ma,
        &market_a,
        40_000_000_000,
        39_000_000_000,
        &p_3k,
        &sig_3k,
    );
    assert_eq!(ma.get_shares(&lp_b), 0);
    assert_eq!(mb.get_shares(&lp_a), 0);
    assert_eq!(mb.get_pool().outstanding_principal, 0);

    // Admin cannot hot-swap controller on Market A while active loans remain open even with admin auth
    let next_ctrl = Address::generate(&env);
    assert_eq!(
        ma.mock_auths(&[MockAuth {
            address: &admin,
            invoke: &MockAuthInvoke {
                contract: &market_a,
                fn_name: "set_controller",
                args: (&next_ctrl,).into_val(&env),
                sub_invokes: &[],
            },
        }])
        .try_set_controller(&next_ctrl),
        Err(Ok(ZekCapError::InvalidState))
    );

    // Borrow 2,500 on Market B (150% of 25_000_000_000 = 37_500_000_000 collateral) -> shared exposure = 5,500
    let (p_25, sig_25, _) = vector_borrow_c_2500_b(&env);
    let lb1 = borrow_on_market(
        &mb,
        &market_b,
        40_000_000_000,
        37_500_000_000,
        &p_25,
        &sig_25,
    );
    assert_eq!(
        ctrl.get_market_exposure(&market_a, &sig_a.credit_id),
        30_000_000_000
    );
    assert_eq!(
        ctrl.get_market_exposure(&market_b, &sig_a.credit_id),
        25_000_000_000
    );
    assert_eq!(ctrl.get_exposure(&sig_a.credit_id), 55_000_000_000);

    // Repay A with explicit nested auth, borrow 5,000 on B (150% = 75_000_000_000), verify independent SAC custody
    let repay_total = la.principal + la.interest;
    let repay_sac_sub = MockAuthInvoke {
        contract: &sac_id,
        fn_name: "transfer",
        args: (&borrower, &market_a, repay_total).into_val(&env),
        sub_invokes: &[],
    };
    ma.mock_auths(&[MockAuth {
        address: &borrower,
        invoke: &MockAuthInvoke {
            contract: &market_a,
            fn_name: "repay",
            args: (&borrower, la.id).into_val(&env),
            sub_invokes: &[repay_sac_sub],
        },
    }])
    .repay(&borrower, &la.id);

    let (p_5k, sig_5k, _) = vector_borrow_c_5000_b_fresh(&env);
    let lb2 = borrow_on_market(
        &mb,
        &market_b,
        80_000_000_000,
        75_000_000_000,
        &p_5k,
        &sig_5k,
    );
    assert_eq!(ctrl.get_exposure(&sig_a.credit_id), 75_000_000_000);

    // Permissionless settle_default after maturity (zero mock auths required)
    env.ledger().set_timestamp(lb1.due_at);
    mb.settle_default(&lb1.id);
    mb.settle_default(&lb2.id);
    assert_eq!(mb.get_loan(&lb1.id).status, LoanStatus::Defaulted);
    assert_eq!(mb.get_loan(&lb2.id).status, LoanStatus::Defaulted);
    assert_eq!(ctrl.get_exposure(&sig_a.credit_id), 0);

    // Once all active loans on Market A settled, LP A withdraws original deposit + exact accrued interest with explicit LP auth!
    let token = TokenClient::new(&env, &sac_id);
    let shares_a = ma.get_shares(&lp_a);
    let withdrawn = ma
        .mock_auths(&[MockAuth {
            address: &lp_a,
            invoke: &MockAuthInvoke {
                contract: &market_a,
                fn_name: "withdraw",
                args: (&lp_a, shares_a, 0i128).into_val(&env),
                sub_invokes: &[],
            },
        }])
        .withdraw(&lp_a, &shares_a, &0);
    assert_eq!(withdrawn, 100_000_000_000 + la.interest);
    assert_eq!(token.balance(&market_a), 0);
}
