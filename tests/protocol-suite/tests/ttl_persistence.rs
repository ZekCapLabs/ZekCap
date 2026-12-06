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

#[soroban_sdk::contract]
pub struct V3TtlRefl;
#[soroban_sdk::contractimpl]
impl V3TtlRefl {
    pub fn set(env: Env, feed: soroban_sdk::Symbol, price: i128, timestamp: u64) {
        let mut m: soroban_sdk::Map<
            soroban_sdk::Symbol,
            zekcap_interfaces::v3::ReflectorPriceData,
        > = env
            .storage()
            .instance()
            .get(&0u32)
            .unwrap_or(soroban_sdk::Map::new(&env));
        m.set(
            feed,
            zekcap_interfaces::v3::ReflectorPriceData { price, timestamp },
        );
        env.storage().instance().set(&0u32, &m);
    }
    pub fn lastprice(
        env: Env,
        asset: zekcap_interfaces::v3::ReflectorAsset,
    ) -> Option<zekcap_interfaces::v3::ReflectorPriceData> {
        let m: soroban_sdk::Map<soroban_sdk::Symbol, zekcap_interfaces::v3::ReflectorPriceData> =
            env.storage().instance().get(&0u32)?;
        match asset {
            zekcap_interfaces::v3::ReflectorAsset::Other(s) => m.get(s),
            zekcap_interfaces::v3::ReflectorAsset::Stellar(_) => None,
        }
    }
}

#[soroban_sdk::contract]
pub struct V3TtlVerifier;
#[soroban_sdk::contractimpl]
impl V3TtlVerifier {
    pub fn verify(
        _env: Env,
        _p: zekcap_protocol_types::Groth16Proof,
        s: soroban_sdk::Vec<soroban_sdk::BytesN<32>>,
    ) -> Result<bool, zekcap_protocol_types::v3::V3Error> {
        Ok(s.len() == 18)
    }
    pub fn vk_metadata(env: Env) -> (soroban_sdk::BytesN<32>, soroban_sdk::BytesN<32>, u32) {
        (
            soroban_sdk::BytesN::from_array(&env, &[0; 32]),
            soroban_sdk::BytesN::from_array(&env, &[0; 32]),
            18,
        )
    }
}

#[soroban_sdk::contract]
pub struct V3TtlLegacy;
#[soroban_sdk::contractimpl]
impl V3TtlLegacy {
    pub fn get_credit_domain(env: Env) -> soroban_sdk::BytesN<32> {
        let mut b = [3u8; 32];
        b[0] = 0;
        soroban_sdk::BytesN::from_array(&env, &b)
    }
    pub fn get_exposure(_env: Env, _c: soroban_sdk::BytesN<32>) -> i128 {
        0
    }
    pub fn is_wallet_linked(_env: Env, _o: Address, _w: Address) -> bool {
        false
    }
}

#[test]
fn v3_persistent_keys_survive_and_extend_ttl_explicitly() {
    use asset_registry::{AssetRegistry, AssetRegistryClient};
    use credit_controller_v3::{
        storage as ctl_storage, CreditControllerV3, CreditControllerV3Client,
    };
    use lending_market_v3::{LendingMarketV3, LendingMarketV3Client};
    use lending_vault::{LendingVault, LendingVaultClient};
    use oracle_router::OracleRouter;
    use soroban_sdk::{BytesN, String, Symbol};
    use tier_policy_registry::{TierPolicyRegistry, TierPolicyRegistryClient};
    use zekcap_fixed_point::epoch_from_timestamp;
    use zekcap_protocol_types::v3::{AssetConfig, BorrowRequest, PublicSignalsV3, Tranche, USD};
    use zekcap_protocol_types::Groth16Proof;
    use zekcap_sdk::address_binding;
    use zekcap_test_utils::v3::tier_terms;

    let env = Env::default();
    env.mock_all_auths();
    env.cost_estimate().budget().reset_unlimited();
    env.ledger().set_sequence_number(100);
    let now = 1_797_120_000u64;
    env.ledger().set_timestamp(now);
    let pass = String::from_str(&env, "Test SDF Network ; September 2015");
    env.ledger()
        .set_network_id(env.crypto().sha256(&pass.to_bytes()).to_array());

    let admin = Address::generate(&env);
    let xlm = env
        .register_stellar_asset_contract_v2(admin.clone())
        .address();
    let usdc = env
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
    reg.set_asset(&AssetConfig {
        token: usdc.clone(),
        symbol: String::from_str(&env, "tUSDC"),
        decimals: 7,
        oracle_symbol: Symbol::new(&env, "USDC"),
        max_price_age: 900,
        min_loan: 10_000_000,
        max_loan: 100_000 * 10_000_000,
        borrow_enabled: true,
        deposit_enabled: true,
        synthetic: true,
    });

    let refl_id = env.register(V3TtlRefl, ());
    let refl = V3TtlReflClient::new(&env, &refl_id);
    refl.set(&Symbol::new(&env, "XLM"), &12_000_000_000_000i128, &now);
    refl.set(&Symbol::new(&env, "USDC"), &100_000_000_000_000i128, &now);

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
    let ver = env.register(V3TtlVerifier, ());
    let legacy = env.register(V3TtlLegacy, ());
    let ctl_id = env.register(
        CreditControllerV3,
        (
            admin.clone(),
            cred_id,
            tier_id.clone(),
            ver,
            router.clone(),
            reg_id.clone(),
            legacy,
        ),
    );
    let ctl = CreditControllerV3Client::new(&env, &ctl_id);
    ctl.init_domains(&pass);

    let v_id = env.register(LendingVault, (admin.clone(), usdc.clone()));
    let m_id = env.register(
        LendingMarketV3,
        (
            admin.clone(),
            ctl_id.clone(),
            v_id.clone(),
            router,
            tier_id.clone(),
            xlm.clone(),
            usdc.clone(),
            7u32,
            500u32,
            1_800u64,
        ),
    );
    let vault = LendingVaultClient::new(&env, &v_id);
    let mkt = LendingMarketV3Client::new(&env, &m_id);
    vault.set_market(&m_id);
    ctl.register_market(&m_id, &usdc);

    let pol = tiers.publish(&m_id, &0u32, &tier_terms(0));
    tiers.activate(&m_id, &0u32, &pol.version);

    let lp = Address::generate(&env);
    StellarAssetClient::new(&env, &usdc).mint(&lp, &100_000_000_000_000);
    vault.deposit(&lp, &Tranche::Senior, &50_000_000_000_000, &0);

    let borrower = Address::generate(&env);
    StellarAssetClient::new(&env, &xlm).mint(&borrower, &100_000_000_000_000);
    let mut c = [4u8; 32];
    c[0] = 0;
    let credit = BytesN::from_array(&env, &c);
    let mut nul = [5u8; 32];
    nul[0] = 0;
    let nullifier = BytesN::from_array(&env, &nul);

    let req = BorrowRequest {
        tier_id: 0,
        principal: 100 * 10_000_000,
        duration: 30 * 86_400,
        max_xlm: i128::MAX,
        max_interest: i128::MAX,
        max_premium: i128::MAX,
        min_net: 0,
        quote_expiry: now + 300,
    };
    let sig = PublicSignalsV3 {
        root,
        credit_id: credit.clone(),
        owner: address_binding(&env, &borrower),
        allowance_usd: 40_000 * USD,
        policy_hash: tiers.get_active(&m_id, &0).hash,
        tier_id: 0,
        market_binding: address_binding(&env, &m_id),
        borrower_binding: address_binding(&env, &borrower),
        principal: req.principal,
        request_usd: 20_000 * USD,
        prior_risk_usd: 20_000 * USD,
        duration: req.duration,
        quote_expiry: now + 300,
        nonce: BytesN::from_array(&env, &[1; 32]),
        nullifier,
        epoch: epoch_from_timestamp(now),
        domain: ctl.get_proof_domain(),
        history_version: 0,
    };
    let proof = Groth16Proof {
        a: BytesN::from_array(&env, &[0; 64]),
        b: BytesN::from_array(&env, &[0; 128]),
        c: BytesN::from_array(&env, &[0; 64]),
    };
    let loan = mkt.borrow(&borrower, &req, &proof, &sig);

    env.ledger().set_sequence_number(2_550_000);

    tiers.extend_ttl();
    tiers.extend_policy_ttl(&m_id, &0, &pol.version);
    vault.extend_ttl();
    vault.extend_position_ttl(&lp, &Tranche::Senior);
    vault.extend_funding_ttl(&loan.id);
    vault.extend_claimable_ttl(&borrower);
    mkt.extend_ttl();
    mkt.extend_loan_ttl(&loan.id);
    mkt.extend_borrower_ttl(&borrower);
    ctl.extend_ttl();
    ctl.extend_credit_ttl(&credit);
    ctl.extend_reservation_ttl(&m_id, &loan.id);
    reg.extend_ttl();

    for cid in [&tier_id, &v_id, &m_id, &ctl_id, &reg_id] {
        env.as_contract(cid, || {
            assert!(env.storage().instance().get_ttl() >= 518_400);
        });
    }
    env.as_contract(&ctl_id, || {
        assert!(
            env.storage()
                .persistent()
                .get_ttl(&ctl_storage::Key::History(credit.clone()))
                >= 2_592_000
        );
        assert!(
            env.storage()
                .persistent()
                .get_ttl(&ctl_storage::Key::Reservation(ctl_storage::LoanKey {
                    market: m_id.clone(),
                    loan_id: loan.id,
                }))
                >= 2_592_000
        );
    });
}
