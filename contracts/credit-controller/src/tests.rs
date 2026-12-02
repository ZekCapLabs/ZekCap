#![allow(clippy::too_many_arguments)]
extern crate std;

use credential_registry::{CredentialRegistry, CredentialRegistryClient};
use policy_registry::{PolicyRegistry, PolicyRegistryClient};
use soroban_sdk::{
    testutils::{Address as _, AuthorizedFunction, Ledger, MockAuth, MockAuthInvoke},
    Address, BytesN, Env, IntoVal, Symbol,
};
use zekcap_protocol_types::{LoanStatus, ZekCapError};
use zekcap_sdk::{address_binding, credit_domain, proof_domain, CIRCUIT_VERSION_V1_NUM};
use zekcap_test_utils::{
    borrower_contract_address, canonical_addresses, policy_a_v1_terms, policy_b_v1_terms,
    vector_borrow_2500_b, vector_borrow_3000_a, vector_borrow_5000_b, vector_borrow_5000_b_fresh,
    vector_borrow_c_3000_a, vector_borrow_linked_c_3000_a, DEMO_EXPIRY_EPOCH, DEMO_LEDGER_TS,
    DEMO_PASSPHRASE, R_PLUS_NONCE_HEX,
};
use zk_verifier::ZkVerifier;

use crate::{CreditController, CreditControllerClient};

struct StackFixture {
    env: Env,
    _admin: Address,
    issuer: Address,
    borrower: Address,
    controller_id: Address,
    market_a: Address,
    market_b: Address,
    cred_id: Address,
    pol_id: Address,
}

#[soroban_sdk::contract]
pub struct TestMarketCaller;

#[soroban_sdk::contractimpl]
impl TestMarketCaller {
    pub fn forward_reserve(
        env: Env,
        controller: Address,
        claimed_market: Address,
        loan_id: u64,
        borrower: Address,
        amount: i128,
        proof: zekcap_protocol_types::Groth16Proof,
        signals: zekcap_protocol_types::PublicSignals,
    ) {
        borrower.require_auth();
        CreditControllerClient::new(&env, &controller).authorize_and_reserve(
            &claimed_market,
            &loan_id,
            &borrower,
            &amount,
            &proof,
            &signals,
        );
    }
}

fn setup_stack() -> StackFixture {
    let env = Env::default();
    env.ledger().set_timestamp(DEMO_LEDGER_TS);
    env.cost_estimate().budget().reset_unlimited();

    let admin = Address::generate(&env);
    let (issuer, borrower, controller_id, market_a, market_b) = canonical_addresses(&env);

    env.register_at(&market_a, TestMarketCaller, ());
    env.register_at(&market_b, TestMarketCaller, ());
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

    let cred_client = CredentialRegistryClient::new(&env, &cred_id);
    let pol_client = PolicyRegistryClient::new(&env, &pol_id);
    let ctrl_client = CreditControllerClient::new(&env, &controller_id);

    env.mock_all_auths();
    zekcap_test_utils::use_testnet_network_id(&env);
    assert_eq!(
        ctrl_client.init_domains(&zekcap_test_utils::demo_passphrase(&env)),
        p_dom
    );
    assert_eq!(ctrl_client.get_credit_domain(), c_dom);
    // `ctg wire` runs it on every deploy: a repeat is a no-op and returns the same domain
    assert_eq!(
        ctrl_client.init_domains(&zekcap_test_utils::demo_passphrase(&env)),
        p_dom
    );
    let (_, sig_a, _) = vector_borrow_3000_a(&env);
    cred_client.set_issuer(&issuer, &true);
    cred_client.publish_root(&issuer, &sig_a.root, &1, &1000, &DEMO_EXPIRY_EPOCH);

    pol_client.publish_policy(&market_a, &policy_a_v1_terms());
    pol_client.activate_policy(&market_a, &1);
    pol_client.publish_policy(&market_b, &policy_b_v1_terms());
    pol_client.activate_policy(&market_b, &1);

    ctrl_client.register_market(&market_a);
    ctrl_client.register_market(&market_b);

    // Clear auths so each test controls authorization explicitly
    env.set_auths(&[]);

    StackFixture {
        env,
        _admin: admin,
        issuer,
        borrower,
        controller_id,
        market_a,
        market_b,
        cred_id,
        pol_id,
    }
}

#[test]
fn enforces_strict_dual_auth_and_rejects_forged_market_or_missing_borrower_auth() {
    let f = setup_stack();
    let ctrl = CreditControllerClient::new(&f.env, &f.controller_id);
    let market_a_client = TestMarketCallerClient::new(&f.env, &f.market_a);
    let market_b_client = TestMarketCallerClient::new(&f.env, &f.market_b);
    let borrower_c = borrower_contract_address(&f.env);
    let (proof_c, sig_c, _) = vector_borrow_c_3000_a(&f.env);

    // 1. Forged market: market_b tries claiming market == market_a even if borrower signed -> FAILS auth!
    assert!(market_b_client
        .mock_auths(&[MockAuth {
            address: &borrower_c,
            invoke: &MockAuthInvoke {
                contract: &f.controller_id,
                fn_name: "authorize_and_reserve",
                args: (&f.market_a, &borrower_c, sig_c.amount, sig_c.clone()).into_val(&f.env),
                sub_invokes: &[],
            },
        }])
        .try_forward_reserve(
            &f.controller_id,
            &f.market_a,
            &1,
            &borrower_c,
            &sig_c.amount,
            &proof_c,
            &sig_c,
        )
        .is_err());

    // 2. Genuine market_a invokes controller, borrower_c did NOT sign -> FAILS auth!
    assert!(market_a_client
        .try_forward_reserve(
            &f.controller_id,
            &f.market_a,
            &1,
            &borrower_c,
            &sig_c.amount,
            &proof_c,
            &sig_c,
        )
        .is_err());

    // 3. Genuine market_a cross-contract call WITH explicit root+sub_invoke borrower_c auth -> SUCCEEDS!
    let ctrl_sub_invoke = MockAuthInvoke {
        contract: &f.controller_id,
        fn_name: "authorize_and_reserve",
        args: (&f.market_a, &borrower_c, sig_c.amount, sig_c.clone()).into_val(&f.env),
        sub_invokes: &[],
    };
    market_a_client
        .mock_auths(&[MockAuth {
            address: &borrower_c,
            invoke: &MockAuthInvoke {
                contract: &f.market_a,
                fn_name: "forward_reserve",
                args: (
                    &f.controller_id,
                    &f.market_a,
                    1u64,
                    &borrower_c,
                    sig_c.amount,
                    &proof_c,
                    &sig_c,
                )
                    .into_val(&f.env),
                sub_invokes: &[ctrl_sub_invoke],
            },
        }])
        .forward_reserve(
            &f.controller_id,
            &f.market_a,
            &1,
            &borrower_c,
            &sig_c.amount,
            &proof_c,
            &sig_c,
        );

    assert_eq!(ctrl.get_exposure(&sig_c.credit_id), 30_000_000_000);

    // 4. Verify exact nested env.auths() tree recorded for G... Ed25519 borrower
    let (proof_a, sig_a, _) = vector_borrow_3000_a(&f.env);
    f.env.mock_all_auths();
    market_a_client.forward_reserve(
        &f.controller_id,
        &f.market_a,
        &2,
        &f.borrower,
        &sig_a.amount,
        &proof_a,
        &sig_a,
    );
    let auths = f.env.auths();
    assert!(auths.iter().any(|(addr, inv)| {
        *addr == f.borrower
            && matches!(
                &inv.function,
                AuthorizedFunction::Contract((m_id, fn_sym, _))
                if *m_id == f.market_a && *fn_sym == Symbol::new(&f.env, "forward_reserve")
            )
            && inv.sub_invocations.iter().any(|sub| {
                matches!(
                    &sub.function,
                    AuthorizedFunction::Contract((c_id, c_sym, _))
                    if *c_id == f.controller_id
                        && *c_sym == Symbol::new(&f.env, "authorize_and_reserve")
                )
            })
    }));
}

#[test]
fn enforces_shared_allowance_replay_non_canonical_and_release_lifecycle() {
    let f = setup_stack();
    let ctrl = CreditControllerClient::new(&f.env, &f.controller_id);
    f.env.mock_all_auths();

    let (proof_a, sig_a, _) = vector_borrow_3000_a(&f.env);
    let (proof_b, sig_b, _) = vector_borrow_2500_b(&f.env);
    let (proof_5k, sig_5k, _) = vector_borrow_5000_b(&f.env);
    let (proof_5k_fresh, sig_5k_fresh, _) = vector_borrow_5000_b_fresh(&f.env);

    // 1. Reserve 3000 on Market A -> exposure = 3000
    ctrl.authorize_and_reserve(
        &f.market_a,
        &1,
        &f.borrower,
        &30_000_000_000,
        &proof_a,
        &sig_a,
    );
    assert_eq!(ctrl.get_exposure(&sig_a.credit_id), 30_000_000_000);
    assert_eq!(
        ctrl.get_market_exposure(&f.market_a, &sig_a.credit_id),
        30_000_000_000
    );
    assert!(ctrl.is_nullifier_used(&sig_a.nullifier));

    // 2. Same proof replay rejected (same loan_id -> DuplicateLoan, new loan_id -> Replay)
    assert_eq!(
        ctrl.try_authorize_and_reserve(
            &f.market_a,
            &1,
            &f.borrower,
            &30_000_000_000,
            &proof_a,
            &sig_a
        ),
        Err(Ok(ZekCapError::DuplicateLoan))
    );
    assert_eq!(
        ctrl.try_authorize_and_reserve(
            &f.market_a,
            &2,
            &f.borrower,
            &30_000_000_000,
            &proof_a,
            &sig_a
        ),
        Err(Ok(ZekCapError::Replay))
    );

    // 3. Reserve 2500 on Market B -> shared exposure = 5500
    ctrl.authorize_and_reserve(
        &f.market_b,
        &1,
        &f.borrower,
        &25_000_000_000,
        &proof_b,
        &sig_b,
    );
    assert_eq!(ctrl.get_exposure(&sig_b.credit_id), 55_000_000_000);

    // 4. Valid 5000 proof on Market B rejected because 5500 + 5000 = 10500 > 10000 allowance
    assert_eq!(
        ctrl.try_authorize_and_reserve(
            &f.market_b,
            &2,
            &f.borrower,
            &50_000_000_000,
            &proof_5k,
            &sig_5k
        ),
        Err(Ok(ZekCapError::AllowanceExceeded))
    );
    // Consuming check failure must NOT consume nullifier or alter exposure
    assert!(!ctrl.is_nullifier_used(&sig_5k.nullifier));
    assert_eq!(ctrl.get_exposure(&sig_b.credit_id), 55_000_000_000);

    // 5. Missing reservation / wrong loan_id rejected cleanly
    assert_eq!(
        ctrl.try_release(&f.market_b, &999, &false),
        Err(Ok(ZekCapError::InvalidState))
    );

    // 6. Unregistered market rejected
    let rogue_market = Address::generate(&f.env);
    assert_eq!(
        ctrl.try_authorize_and_reserve(
            &rogue_market,
            &1,
            &f.borrower,
            &50_000_000_000,
            &proof_5k,
            &sig_5k
        ),
        Err(Ok(ZekCapError::UnknownMarket))
    );

    // 7. Repay Market A loan 1 -> global exposure drops to 2500
    ctrl.release(&f.market_a, &1, &false);
    assert_eq!(ctrl.get_exposure(&sig_a.credit_id), 25_000_000_000);
    assert_eq!(
        ctrl.get_reservation(&f.market_a, &1).status,
        LoanStatus::Repaid
    );
    // Double release blocked
    assert_eq!(
        ctrl.try_release(&f.market_a, &1, &false),
        Err(Ok(ZekCapError::InvalidState))
    );

    // 8. Non-canonical scalar >= r rejected BEFORE verification/storage
    let mut bad_sig = sig_5k.clone();
    bad_sig.nonce = BytesN::from_array(&f.env, &R_PLUS_NONCE_HEX);
    assert_eq!(
        ctrl.try_authorize_and_reserve(
            &f.market_b,
            &2,
            &f.borrower,
            &50_000_000_000,
            &proof_5k,
            &bad_sig
        ),
        Err(Ok(ZekCapError::InvalidEncoding))
    );

    // 9. Now 5000 on Market B succeeds (2500 + 5000 = 7500 <= 10000)
    ctrl.authorize_and_reserve(
        &f.market_b,
        &2,
        &f.borrower,
        &50_000_000_000,
        &proof_5k_fresh,
        &sig_5k_fresh,
    );
    assert_eq!(ctrl.get_exposure(&sig_b.credit_id), 75_000_000_000);
}

#[test]
fn disabled_market_blocks_new_borrows_allows_release_and_default_freezes_credit() {
    let f = setup_stack();
    let ctrl = CreditControllerClient::new(&f.env, &f.controller_id);
    f.env.mock_all_auths();

    let (proof_a, sig_a, _) = vector_borrow_3000_a(&f.env);
    let (proof_b, sig_b, _) = vector_borrow_2500_b(&f.env);
    let (proof_5k, sig_5k, _) = vector_borrow_5000_b(&f.env);

    ctrl.authorize_and_reserve(
        &f.market_a,
        &1,
        &f.borrower,
        &30_000_000_000,
        &proof_a,
        &sig_a,
    );

    // Disable Market B -> new borrows fail closed while Market A release remains permitted
    ctrl.disable_market(&f.market_b);
    assert_eq!(
        ctrl.try_authorize_and_reserve(
            &f.market_b,
            &1,
            &f.borrower,
            &25_000_000_000,
            &proof_b,
            &sig_b
        ),
        Err(Ok(ZekCapError::UnknownMarket))
    );
    ctrl.disable_market(&f.market_a);

    // Disabled Market A CAN still settle/default active loan
    ctrl.release(&f.market_a, &1, &true);
    assert_eq!(ctrl.get_exposure(&sig_a.credit_id), 0);
    assert_eq!(
        ctrl.get_reservation(&f.market_a, &1).status,
        LoanStatus::Defaulted
    );

    // Re-enable Market B -> defaulted credit_id remains frozen until admin unfreezes
    ctrl.enable_market(&f.market_b);
    assert_eq!(
        ctrl.try_authorize_and_reserve(
            &f.market_b,
            &2,
            &f.borrower,
            &50_000_000_000,
            &proof_5k,
            &sig_5k
        ),
        Err(Ok(ZekCapError::CreditFrozen))
    );

    ctrl.set_frozen(&sig_a.credit_id, &false);
    ctrl.authorize_and_reserve(
        &f.market_b,
        &2,
        &f.borrower,
        &50_000_000_000,
        &proof_5k,
        &sig_5k,
    );
    assert_eq!(ctrl.get_exposure(&sig_a.credit_id), 50_000_000_000);
}

#[test]
fn init_domains_binds_the_network_and_its_own_address() {
    let env = Env::default();
    let admin = Address::generate(&env);
    let attacker = Address::generate(&env);
    let (_, _, controller_id, _, _) = canonical_addresses(&env);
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
    let ctrl = CreditControllerClient::new(&env, &controller_id);
    let testnet = zekcap_test_utils::demo_passphrase(&env);

    // The ledger is not Testnet yet: the passphrase does not hash to its network id
    env.mock_all_auths();
    assert_eq!(
        ctrl.try_init_domains(&testnet),
        Err(Ok(ZekCapError::InvalidEncoding))
    );
    zekcap_test_utils::use_testnet_network_id(&env);
    let other =
        soroban_sdk::String::from_str(&env, "Public Global Stellar Network ; September 2015");
    assert_eq!(
        ctrl.try_init_domains(&other),
        Err(Ok(ZekCapError::InvalidEncoding))
    );

    // Only the admin may bind the domains
    assert!(ctrl
        .mock_auths(&[MockAuth {
            address: &attacker,
            invoke: &MockAuthInvoke {
                contract: &controller_id,
                fn_name: "init_domains",
                args: (testnet.clone(),).into_val(&env),
                sub_invokes: &[],
            },
        }])
        .try_init_domains(&testnet)
        .is_err());
    assert_eq!(
        ctrl.try_get_proof_domain(),
        Err(Ok(ZekCapError::NotInitialized))
    );

    env.mock_all_auths();
    let expected = proof_domain(
        &env,
        CIRCUIT_VERSION_V1_NUM,
        DEMO_PASSPHRASE,
        &controller_id,
    );
    assert_eq!(ctrl.init_domains(&testnet), expected);
    assert_eq!(ctrl.get_proof_domain(), expected);
    assert_eq!(
        ctrl.get_credit_domain(),
        credit_domain(&env, DEMO_PASSPHRASE, &controller_id)
    );

    // Wiring read-back getters
    assert_eq!(ctrl.credential_registry(), cred_id);
    assert_eq!(ctrl.policy_registry(), pol_id);
    assert_eq!(ctrl.verifier(), ver_id);
}

#[test]
fn rewiring_does_not_enable_a_disabled_market() {
    let f = setup_stack();
    let ctrl = CreditControllerClient::new(&f.env, &f.controller_id);
    f.env.mock_all_auths();

    ctrl.disable_market(&f.market_a);
    assert!(!ctrl.is_market_enabled(&f.market_a));
    // `ctg wire` repeats register_market on every deploy
    ctrl.register_market(&f.market_a);
    assert!(!ctrl.is_market_enabled(&f.market_a));

    let unknown = Address::generate(&f.env);
    assert_eq!(
        ctrl.try_enable_market(&unknown),
        Err(Ok(ZekCapError::UnknownMarket))
    );
    ctrl.enable_market(&f.market_a);
    assert!(ctrl.is_market_enabled(&f.market_a));

    // A new market still registers as enabled
    ctrl.register_market(&unknown);
    assert!(ctrl.is_market_enabled(&unknown));
}

#[test]
fn rejects_stale_epoch_revoked_root_and_upgraded_policy_hash() {
    let f = setup_stack();
    let ctrl = CreditControllerClient::new(&f.env, &f.controller_id);
    let cred = CredentialRegistryClient::new(&f.env, &f.cred_id);
    let _pol = PolicyRegistryClient::new(&f.env, &f.pol_id);
    f.env.mock_all_auths();

    let (proof_a, sig_a, _) = vector_borrow_3000_a(&f.env);

    // Wrong ledger epoch -> StaleEpoch
    f.env.ledger().set_timestamp(DEMO_LEDGER_TS + 86_400);
    assert_eq!(
        ctrl.try_authorize_and_reserve(
            &f.market_a,
            &1,
            &f.borrower,
            &30_000_000_000,
            &proof_a,
            &sig_a
        ),
        Err(Ok(ZekCapError::StaleEpoch))
    );
    f.env.ledger().set_timestamp(DEMO_LEDGER_TS);

    // Revoke root -> InactiveRoot
    cred.revoke_root(&f.issuer, &sig_a.root);
    assert_eq!(
        ctrl.try_authorize_and_reserve(
            &f.market_a,
            &1,
            &f.borrower,
            &30_000_000_000,
            &proof_a,
            &sig_a
        ),
        Err(Ok(ZekCapError::InactiveRoot))
    );
    // Publish a new root under v2 still differs from sig_a.root -> InactiveRoot
    let mut r2 = sig_a.root.to_array();
    r2[31] ^= 0x05;
    let r2_bn = BytesN::from_array(&f.env, &r2);
    cred.publish_root(&f.issuer, &r2_bn, &2, &1000, &DEMO_EXPIRY_EPOCH);
    assert_eq!(
        ctrl.try_authorize_and_reserve(
            &f.market_a,
            &1,
            &f.borrower,
            &30_000_000_000,
            &proof_a,
            &sig_a
        ),
        Err(Ok(ZekCapError::InactiveRoot))
    );

    // Policy V2 upgrade rejects old V1 proof hash cleanly (fresh stack where root isn't revoked)
    let f2 = setup_stack();
    f2.env.mock_all_auths();
    let ctrl2 = CreditControllerClient::new(&f2.env, &f2.controller_id);
    let pol2 = PolicyRegistryClient::new(&f2.env, &f2.pol_id);
    let (proof_b, sig_b, _) = vector_borrow_2500_b(&f2.env);
    let mut stricter = policy_b_v1_terms();
    stricter.min_income = 90_000_000_000;
    pol2.publish_policy(&f2.market_b, &stricter);
    pol2.activate_policy(&f2.market_b, &2);
    assert_eq!(
        ctrl2.try_authorize_and_reserve(
            &f2.market_b,
            &1,
            &f2.borrower,
            &25_000_000_000,
            &proof_b,
            &sig_b
        ),
        Err(Ok(ZekCapError::InactivePolicy))
    );
}

#[soroban_sdk::contract]
pub struct AlwaysTrueVerifier;

#[soroban_sdk::contractimpl]
impl AlwaysTrueVerifier {
    pub fn verify(
        _env: Env,
        _proof: zekcap_protocol_types::Groth16Proof,
        _pub_signals: soroban_sdk::Vec<soroban_sdk::BytesN<32>>,
    ) -> Result<bool, ZekCapError> {
        Ok(true)
    }
}

#[test]
fn enforces_canonical_allowance_consistency_and_root_version_monotonicity() {
    let env = Env::default();
    env.ledger()
        .set_timestamp(zekcap_test_utils::DEMO_LEDGER_TS);
    env.mock_all_auths();
    let admin = Address::generate(&env);
    let (issuer, borrower, controller_id, market_a, market_b) =
        zekcap_test_utils::canonical_addresses(&env);
    let cred_id = env.register(CredentialRegistry, (admin.clone(),));
    let pol_id = env.register(PolicyRegistry, (admin.clone(),));
    let ver_id = env.register(AlwaysTrueVerifier, ());
    env.register_at(
        &controller_id,
        CreditController,
        (admin, cred_id.clone(), pol_id.clone(), ver_id),
    );

    let ctrl = CreditControllerClient::new(&env, &controller_id);
    let cred = CredentialRegistryClient::new(&env, &cred_id);
    let pol = PolicyRegistryClient::new(&env, &pol_id);

    zekcap_test_utils::use_testnet_network_id(&env);
    ctrl.init_domains(&zekcap_test_utils::demo_passphrase(&env));

    let (proof_a, sig_a, _) = vector_borrow_3000_a(&env);
    let (proof_b, sig_b, _) = vector_borrow_2500_b(&env);
    let (proof_5k, sig_5k, _) = zekcap_test_utils::vector_borrow_5000_b(&env);

    cred.set_issuer(&issuer, &true);
    cred.publish_root(
        &issuer,
        &sig_a.root,
        &1,
        &1000,
        &zekcap_test_utils::DEMO_EXPIRY_EPOCH,
    );

    pol.publish_policy(&market_a, &zekcap_test_utils::policy_a_v1_terms());
    pol.activate_policy(&market_a, &1);
    pol.publish_policy(&market_b, &zekcap_test_utils::policy_b_v1_terms());
    pol.activate_policy(&market_b, &1);
    ctrl.register_market(&market_a);
    ctrl.register_market(&market_b);

    assert_eq!(ctrl.get_canonical_allowance(&sig_a.credit_id), None);

    // 1. Reserve under root_version=1, allowance=10_000 ZUSD -> sets CanonicalAllowance
    ctrl.authorize_and_reserve(&market_a, &1, &borrower, &sig_a.amount, &proof_a, &sig_a);
    assert_eq!(
        ctrl.get_canonical_allowance(&sig_a.credit_id),
        Some((1u32, 100_000_000_000i128))
    );

    // 2. Conflicting allowance under the SAME root_version=1 must fail with InvalidState
    let mut inflated = sig_b.clone();
    inflated.allowance = 200_000_000_000;
    assert_eq!(
        ctrl.try_authorize_and_reserve(
            &market_b,
            &1,
            &borrower,
            &inflated.amount,
            &proof_b,
            &inflated,
        ),
        Err(Ok(ZekCapError::InvalidState))
    );
    assert!(!ctrl.is_nullifier_used(&inflated.nullifier));

    // 3. Publish active root_version=2 upgrading allowance to 20_000 ZUSD (keeping v1 active)
    let mut r2 = sig_a.root.to_array();
    r2[0] = 0x00;
    r2[31] ^= 0x05;
    let r2_bn = soroban_sdk::BytesN::from_array(&env, &r2);
    cred.publish_root(
        &issuer,
        &r2_bn,
        &2,
        &1000,
        &zekcap_test_utils::DEMO_EXPIRY_EPOCH,
    );
    let mut upgraded_sig = sig_5k.clone();
    upgraded_sig.root = r2_bn;
    upgraded_sig.allowance = 200_000_000_000;
    ctrl.authorize_and_reserve(
        &market_b,
        &1,
        &borrower,
        &upgraded_sig.amount,
        &proof_5k,
        &upgraded_sig,
    );
    assert_eq!(
        ctrl.get_canonical_allowance(&sig_a.credit_id),
        Some((2u32, 200_000_000_000i128))
    );

    // 4. Rolling back to older root_version=1 must fail (CredentialRegistry retired v1 cleanly)
    assert_eq!(
        ctrl.try_authorize_and_reserve(&market_b, &2, &borrower, &sig_b.amount, &proof_b, &sig_b),
        Err(Ok(ZekCapError::InactiveRoot))
    );
}

#[test]
fn stolen_passport_needs_a_linked_wallet_and_unlinking_stops_new_loans() {
    let f = setup_stack();
    let ctrl = CreditControllerClient::new(&f.env, &f.controller_id);
    let wallet_c = borrower_contract_address(&f.env);
    // Wallet C proves with the passport whose main wallet is f.borrower (ADR 0003)
    let (proof, sig, _) = vector_borrow_linked_c_3000_a(&f.env);
    assert_eq!(sig.owner, address_binding(&f.env, &f.borrower));

    // 1. The proof is valid, but C is not the owner and not linked: refused, nothing consumed
    f.env.mock_all_auths();
    assert_eq!(
        ctrl.try_authorize_and_reserve(&f.market_a, &1, &wallet_c, &30_000_000_000, &proof, &sig),
        Err(Ok(ZekCapError::WalletNotLinked))
    );
    assert!(!ctrl.is_nullifier_used(&sig.nullifier));
    assert_eq!(ctrl.get_exposure(&sig.credit_id), 0);

    // 2. Linking needs the owner
    f.env.set_auths(&[]);
    // The wallet alone cannot link itself to someone else's passport. That both signatures are
    // required is checked through env.auths() in link_and_unlink_need_the_right_signatures.
    assert!(ctrl
        .mock_auths(&[MockAuth {
            address: &wallet_c,
            invoke: &MockAuthInvoke {
                contract: &f.controller_id,
                fn_name: "link_wallet",
                args: (&f.borrower, &wallet_c).into_val(&f.env),
                sub_invokes: &[],
            },
        }])
        .try_link_wallet(&f.borrower, &wallet_c)
        .is_err());
    assert!(!ctrl.is_wallet_linked(&f.borrower, &wallet_c));

    f.env.mock_all_auths();
    assert_eq!(
        ctrl.try_link_wallet(&f.borrower, &f.borrower),
        Err(Ok(ZekCapError::InvalidState))
    );
    ctrl.link_wallet(&f.borrower, &wallet_c);
    assert!(ctrl.is_wallet_linked(&f.borrower, &wallet_c));
    // The link is per owner: C is not linked to anyone else
    assert!(!ctrl.is_wallet_linked(&f.issuer, &wallet_c));

    // 3. Linked wallet borrows under the passport
    ctrl.authorize_and_reserve(&f.market_a, &1, &wallet_c, &30_000_000_000, &proof, &sig);
    assert_eq!(ctrl.get_exposure(&sig.credit_id), 30_000_000_000);

    // 4. Only the owner or the wallet itself may unlink
    let stranger = Address::generate(&f.env);
    assert_eq!(
        ctrl.try_unlink_wallet(&stranger, &f.borrower, &wallet_c),
        Err(Ok(ZekCapError::Unauthorized))
    );

    // 5. The wallet leaves on its own; its open loan still counts and can be released
    ctrl.unlink_wallet(&wallet_c, &f.borrower, &wallet_c);
    assert!(!ctrl.is_wallet_linked(&f.borrower, &wallet_c));
    assert_eq!(ctrl.get_exposure(&sig.credit_id), 30_000_000_000);
    assert_eq!(
        ctrl.try_unlink_wallet(&f.borrower, &f.borrower, &wallet_c),
        Err(Ok(ZekCapError::InvalidState))
    );

    // 6. New loans from C are refused again, before the nullifier is even looked at
    assert_eq!(
        ctrl.try_authorize_and_reserve(&f.market_a, &2, &wallet_c, &30_000_000_000, &proof, &sig),
        Err(Ok(ZekCapError::WalletNotLinked))
    );
    ctrl.release(&f.market_a, &1, &false);
    assert_eq!(ctrl.get_exposure(&sig.credit_id), 0);
}

#[test]
fn link_and_unlink_need_the_right_signatures() {
    let f = setup_stack();
    let ctrl = CreditControllerClient::new(&f.env, &f.controller_id);
    let wallet_c = borrower_contract_address(&f.env);
    f.env.mock_all_auths();
    ctrl.link_wallet(&f.borrower, &wallet_c);

    // Owner unlinks; exactly the owner is asked to sign
    ctrl.unlink_wallet(&f.borrower, &f.borrower, &wallet_c);
    let auths = f.env.auths();
    assert_eq!(auths.len(), 1);
    assert_eq!(auths[0].0, f.borrower);
    assert_eq!(
        auths[0].1.function,
        AuthorizedFunction::Contract((
            f.controller_id.clone(),
            Symbol::new(&f.env, "unlink_wallet"),
            (&f.borrower, &f.borrower, &wallet_c).into_val(&f.env),
        ))
    );

    // Linking asks both the owner and the wallet
    ctrl.link_wallet(&f.borrower, &wallet_c);
    let signers: std::vec::Vec<Address> = f.env.auths().iter().map(|a| a.0.clone()).collect();
    assert_eq!(signers.len(), 2);
    assert!(signers.contains(&f.borrower) && signers.contains(&wallet_c));
}
