//! P0 Security Audit Suite for ZekCap V3 (H01 ZC-007, H02 ZC-014, H04 ZC-019).
//! Uses the shared H00 synthetic fixture (`zekcap_protocol_suite::v3_fixture`) with explicit
//! `MockAuth` trees, atomic rollback checks, exact `V3Error` assertions, and real SAC transfers.

use lending_market_v3::LendingMarketV3Client;
use soroban_sdk::testutils::{MockAuth, MockAuthInvoke};
use soroban_sdk::{Address, BytesN, Env, IntoVal};
use zekcap_protocol_suite::v3_fixture::{make_fr, V3Fixture, DAY, UNIT};
use zekcap_protocol_types::v3::{AssetConfig, LoanState, V3Error, USD};

#[soroban_sdk::contract]
pub struct LegacyWithLink;

#[soroban_sdk::contractimpl]
impl LegacyWithLink {
    pub fn get_credit_domain(env: Env) -> BytesN<32> {
        make_fr(&env, 0x09, 1)
    }
    pub fn get_exposure(_env: Env, _c: BytesN<32>) -> i128 {
        0
    }
    pub fn is_wallet_linked(_env: Env, _o: Address, _w: Address) -> bool {
        true
    }
}

fn snapshot_state(
    f: &V3Fixture,
    who: &Address,
    credit_id: &BytesN<32>,
) -> (i128, i128, i128, i128, i128, u32) {
    (
        f.tok(&f.xlm).balance(who),
        f.tok(&f.usdc).balance(who),
        f.tok(&f.xlm).balance(&f.m_usdc.market.address),
        f.m_usdc.market.locked_xlm(),
        f.controller.get_risk_usd(credit_id),
        f.controller.get_history(credit_id).version,
    )
}

fn borrow_with_explicit_auth(
    f: &V3Fixture,
    market: &LendingMarketV3Client<'static>,
    borrower: &Address,
    req: &zekcap_protocol_types::v3::BorrowRequest,
    sig: &zekcap_protocol_types::v3::PublicSignalsV3,
    signer: &Address,
) -> Result<
    Result<zekcap_protocol_types::v3::LoanV3, soroban_sdk::ConversionError>,
    Result<V3Error, soroban_sdk::InvokeError>,
> {
    let q = market.quote(&req.tier_id, &req.principal, &req.duration);
    let proof = f.dummy_proof();
    let ctl_sub = MockAuthInvoke {
        contract: &f.controller.address,
        fn_name: "authorize_and_reserve",
        args: (&market.address, borrower, req.clone(), sig.clone()).into_val(&f.env),
        sub_invokes: &[],
    };
    let xlm_sub = MockAuthInvoke {
        contract: &f.xlm,
        fn_name: "transfer",
        args: (borrower, &market.address, q.required_xlm).into_val(&f.env),
        sub_invokes: &[],
    };
    let subs = [ctl_sub, xlm_sub];
    market
        .mock_auths(&[MockAuth {
            address: signer,
            invoke: &MockAuthInvoke {
                contract: &market.address,
                fn_name: "borrow",
                args: (borrower, req.clone(), proof.clone(), sig.clone()).into_val(&f.env),
                sub_invokes: &subs,
            },
        }])
        .try_borrow(borrower, req, &proof, sig)
}

#[test]
fn h01_owner_wallet_authorized_with_explicit_auth() {
    let mut f = V3Fixture::new();
    let owner = f.address_binding(&f.alice_main);
    let (req, sig) = f.build_mock_signals(
        &f.m_usdc.market.address.clone(),
        &f.alice_main.clone(),
        owner,
        &f.alice_credit_id.clone(),
        10_000 * USD,
        0,
        500 * UNIT,
        30 * DAY,
        0,
    );
    f.env.set_auths(&[]);
    let loan = borrow_with_explicit_auth(
        &f,
        &f.m_usdc.market,
        &f.alice_main,
        &req,
        &sig,
        &f.alice_main,
    )
    .unwrap()
    .unwrap();
    assert_eq!(loan.principal, 500 * UNIT);
    assert_eq!(loan.borrower, f.alice_main);
}

#[test]
fn h01_linked_wallet_authorized_after_explicit_link() {
    let mut f = V3Fixture::new();
    let owner_addr = f.alice_main.clone();
    let alt_addr = f.alice_alt.clone();

    // Negative control before link: explicit auth on alice_alt fails with WalletNotLinked.
    let owner = f.address_binding(&owner_addr);
    let (req1, sig1) = f.build_mock_signals(
        &f.m_usdc.market.address.clone(),
        &alt_addr,
        owner.clone(),
        &f.alice_credit_id.clone(),
        10_000 * USD,
        0,
        400 * UNIT,
        30 * DAY,
        0,
    );
    f.env.set_auths(&[]);
    assert_eq!(
        borrow_with_explicit_auth(&f, &f.m_usdc.market, &alt_addr, &req1, &sig1, &alt_addr),
        Err(Ok(V3Error::WalletNotLinked))
    );

    // Explicit dual auth for link_wallet (no mock_all_auths).
    f.controller
        .mock_auths(&[
            MockAuth {
                address: &owner_addr,
                invoke: &MockAuthInvoke {
                    contract: &f.controller.address,
                    fn_name: "link_wallet",
                    args: (&owner_addr, &alt_addr).into_val(&f.env),
                    sub_invokes: &[],
                },
            },
            MockAuth {
                address: &alt_addr,
                invoke: &MockAuthInvoke {
                    contract: &f.controller.address,
                    fn_name: "link_wallet",
                    args: (&owner_addr, &alt_addr).into_val(&f.env),
                    sub_invokes: &[],
                },
            },
        ])
        .link_wallet(&owner_addr, &alt_addr);
    assert!(f.controller.is_wallet_linked(&owner_addr, &alt_addr));

    // Positive control: linked wallet borrows cleanly with explicit auth.
    let (req2, sig2) = f.build_mock_signals(
        &f.m_usdc.market.address.clone(),
        &alt_addr,
        owner,
        &f.alice_credit_id.clone(),
        10_000 * USD,
        0,
        400 * UNIT,
        30 * DAY,
        0,
    );
    let loan = borrow_with_explicit_auth(&f, &f.m_usdc.market, &alt_addr, &req2, &sig2, &alt_addr)
        .unwrap()
        .unwrap();
    assert_eq!(loan.borrower, alt_addr);
}

#[test]
fn h01_unlinked_wallet_and_stranger_rejected_atomically() {
    let mut f = V3Fixture::new();
    let owner = f.address_binding(&f.alice_main);
    let (req, sig) = f.build_mock_signals(
        &f.m_usdc.market.address.clone(),
        &f.stranger.clone(),
        owner,
        &f.alice_credit_id.clone(),
        10_000 * USD,
        0,
        1_000 * UNIT,
        30 * DAY,
        0,
    );
    let before = snapshot_state(&f, &f.stranger, &f.alice_credit_id);
    f.env.set_auths(&[]);
    let res = borrow_with_explicit_auth(&f, &f.m_usdc.market, &f.stranger, &req, &sig, &f.stranger);
    assert_eq!(res, Err(Ok(V3Error::WalletNotLinked)));
    let after = snapshot_state(&f, &f.stranger, &f.alice_credit_id);
    assert_eq!(before, after);
    assert!(!f.controller.is_nullifier_used(&sig.nullifier));
}

#[test]
fn h01_zero_owner_design_decision_documented() {
    let mut f = V3Fixture::new();
    // ADR 0002 / ADR 0003 exception: owner == [0; 32] lets any wallet with the passport secret borrow.
    // This confirms why production issuers MUST NOT emit owner == 0 leaves.
    let zero_owner = BytesN::from_array(&f.env, &[0u8; 32]);
    let (req, sig) = f.build_mock_signals(
        &f.m_usdc.market.address.clone(),
        &f.stranger.clone(),
        zero_owner,
        &f.alice_credit_id.clone(),
        10_000 * USD,
        0,
        300 * UNIT,
        30 * DAY,
        0,
    );
    f.env.set_auths(&[]);
    let loan =
        borrow_with_explicit_auth(&f, &f.m_usdc.market, &f.stranger, &req, &sig, &f.stranger)
            .unwrap()
            .unwrap();
    assert_eq!(loan.borrower, f.stranger);
}

#[test]
fn h01_revoked_link_blocks_new_borrows_keeps_open_loan_repayable() {
    let mut f = V3Fixture::new();
    let owner_addr = f.alice_main.clone();
    let alt_addr = f.alice_alt.clone();
    f.controller.link_wallet(&owner_addr, &alt_addr);

    let owner = f.address_binding(&owner_addr);
    let (req, sig) = f.build_mock_signals(
        &f.m_usdc.market.address.clone(),
        &alt_addr,
        owner.clone(),
        &f.alice_credit_id.clone(),
        10_000 * USD,
        0,
        500 * UNIT,
        30 * DAY,
        0,
    );
    let loan = f
        .m_usdc
        .market
        .borrow(&alt_addr, &req, &f.dummy_proof(), &sig);
    f.controller
        .unlink_wallet(&owner_addr, &owner_addr, &alt_addr);
    assert!(!f.controller.is_wallet_linked(&owner_addr, &alt_addr));

    let risk = f.controller.get_risk_usd(&f.alice_credit_id);
    let (req2, sig2) = f.build_mock_signals(
        &f.m_usdc.market.address.clone(),
        &alt_addr,
        owner,
        &f.alice_credit_id.clone(),
        10_000 * USD,
        0,
        200 * UNIT,
        30 * DAY,
        risk,
    );
    assert_eq!(
        f.m_usdc
            .market
            .try_borrow(&alt_addr, &req2, &f.dummy_proof(), &sig2),
        Err(Ok(V3Error::WalletNotLinked))
    );

    // Existing loan stays repayable by the unlinked wallet and frees exposure.
    f.sac(&f.usdc).mint(&alt_addr, &(50 * UNIT));
    let repaid = f.m_usdc.market.repay(&alt_addr, &loan.id);
    assert_eq!(repaid.state, LoanState::Repaid);
    assert_eq!(f.controller.get_risk_usd(&f.alice_credit_id), 0);
}

#[test]
fn h01_link_and_unlink_auth_enforced() {
    let f = V3Fixture::new();
    let owner = f.alice_main.clone();
    let alt = f.alice_alt.clone();
    let stranger = f.stranger.clone();

    // Missing owner auth -> rejected even if alt signs.
    f.env.set_auths(&[]);
    assert!(f
        .controller
        .mock_auths(&[MockAuth {
            address: &alt,
            invoke: &MockAuthInvoke {
                contract: &f.controller.address,
                fn_name: "link_wallet",
                args: (&owner, &alt).into_val(&f.env),
                sub_invokes: &[],
            },
        }])
        .try_link_wallet(&owner, &alt)
        .is_err());

    // Self-linking rejected cleanly.
    f.env.mock_all_auths();
    assert_eq!(
        f.controller.try_link_wallet(&owner, &owner),
        Err(Ok(V3Error::InvalidState))
    );

    // Establish link, then stranger cannot unlink even with stranger auth.
    f.controller.link_wallet(&owner, &alt);
    f.env.set_auths(&[]);
    assert_eq!(
        f.controller
            .mock_auths(&[MockAuth {
                address: &stranger,
                invoke: &MockAuthInvoke {
                    contract: &f.controller.address,
                    fn_name: "unlink_wallet",
                    args: (&stranger, &owner, &alt).into_val(&f.env),
                    sub_invokes: &[],
                },
            }])
            .try_unlink_wallet(&stranger, &owner, &alt),
        Err(Ok(V3Error::Unauthorized))
    );

    // Wallet itself CAN unlink itself.
    let ok = f
        .controller
        .mock_auths(&[MockAuth {
            address: &alt,
            invoke: &MockAuthInvoke {
                contract: &f.controller.address,
                fn_name: "unlink_wallet",
                args: (&alt, &owner, &alt).into_val(&f.env),
                sub_invokes: &[],
            },
        }])
        .try_unlink_wallet(&alt, &owner, &alt);
    assert_eq!(ok, Ok(Ok(())));
    assert!(!f.controller.is_wallet_linked(&owner, &alt));
}

#[test]
fn h01_legacy_v1_link_isolated_from_v3() {
    let f = V3Fixture::new();
    let legacy_linked_id = f.env.register(LegacyWithLink, ());
    let ctl2_id = f.env.register(
        credit_controller_v3::CreditControllerV3,
        (
            f.admin.clone(),
            f.cred_reg.address.clone(),
            f.tiers.address.clone(),
            f.verifier_id.clone(),
            f.router.address.clone(),
            f.asset_reg.address.clone(),
            legacy_linked_id.clone(),
        ),
    );
    let ctl2 = credit_controller_v3::CreditControllerV3Client::new(&f.env, &ctl2_id);
    // Even though LegacyWithLink::is_wallet_linked returns true for every pair, V3 ignores V1 links.
    let legacy_client = LegacyWithLinkClient::new(&f.env, &legacy_linked_id);
    assert!(legacy_client.is_wallet_linked(&f.alice_main, &f.alice_alt));
    assert!(!ctl2.is_wallet_linked(&f.alice_main, &f.alice_alt));
}

#[test]
fn h02_renewal_preserves_cross_market_exposure_history_and_downgrade_cap() {
    let mut f = V3Fixture::new();
    let owner = f.address_binding(&f.alice_main);

    // 1. Open $3,000 USDC loan under root v1 + $1,000 V1 legacy exposure, plus 1 late repayment.
    let (req1, sig1) = f.build_mock_signals(
        &f.m_usdc.market.address.clone(),
        &f.alice_main.clone(),
        owner.clone(),
        &f.alice_credit_id.clone(),
        10_000 * USD,
        0,
        3_000 * UNIT,
        30 * DAY,
        0,
    );
    let l1 = f
        .m_usdc
        .market
        .borrow(&f.alice_main, &req1, &f.dummy_proof(), &sig1);
    f.advance(31 * DAY);
    f.set_prices(0.12, 1.0, 1.08);
    f.sac(&f.usdc).mint(&f.alice_main, &(200 * UNIT));
    f.m_usdc.market.repay(&f.alice_main, &l1.id);
    assert_eq!(f.controller.get_history(&f.alice_credit_id).late_count, 1);

    // Re-borrow $4,000 on EURC under root v1 so exposure stays open (~4,320 + interest USD).
    let (req2, sig2) = f.build_mock_signals(
        &f.m_eurc.market.address.clone(),
        &f.alice_main.clone(),
        owner.clone(),
        &f.alice_credit_id.clone(),
        10_000 * USD,
        0,
        4_000 * UNIT,
        30 * DAY,
        0,
    );
    let l2 = f
        .m_eurc
        .market
        .borrow(&f.alice_main, &req2, &f.dummy_proof(), &sig2);
    let risk_eurc = f.controller.get_risk_usd(&f.alice_credit_id);
    assert!(risk_eurc > 4_300 * USD);

    // 2. Issuer rotates root v1 -> v2 (e.g. renewal with REDUCED allowance = $4,500)
    let root2 = make_fr(&f.env, 0x22, 2);
    f.cred_reg.rotate_root(
        &f.issuer,
        &root2,
        &2,
        &0,
        &(zekcap_fixed_point::epoch_from_timestamp(f.env.ledger().timestamp()) + 10_000),
    );

    // Old root v1 is retired -> rejected with InactiveRoot.
    let (req_old, mut sig_old) = f.build_mock_signals(
        &f.m_usdc.market.address.clone(),
        &f.alice_main.clone(),
        owner.clone(),
        &f.alice_credit_id.clone(),
        10_000 * USD,
        0,
        100 * UNIT,
        30 * DAY,
        risk_eurc,
    );
    sig_old.root = f.root.clone();
    assert_eq!(
        f.m_usdc
            .market
            .try_borrow(&f.alice_main, &req_old, &f.dummy_proof(), &sig_old),
        Err(Ok(V3Error::InactiveRoot))
    );

    // New root v2 with reduced allowance ($4,500 < existing ~4,348 + $500): blocked with AllowanceExceeded.
    f.root = root2.clone();
    let (req_new_over, sig_new_over) = f.build_mock_signals(
        &f.m_usdc.market.address.clone(),
        &f.alice_main.clone(),
        owner.clone(),
        &f.alice_credit_id.clone(),
        4_500 * USD,
        0,
        500 * UNIT,
        30 * DAY,
        risk_eurc,
    );
    assert_eq!(
        f.m_usdc.market.try_borrow(
            &f.alice_main,
            &req_new_over,
            &f.dummy_proof(),
            &sig_new_over
        ),
        Err(Ok(V3Error::AllowanceExceeded))
    );

    // Past delinquency still blocks Sapphire under renewed root v2!
    f.publish_lower_history_tier(&f.m_usdc.market.address, 2, 0, 1);
    let (req_sap, sig_sap) = f.build_mock_signals(
        &f.m_usdc.market.address.clone(),
        &f.alice_main.clone(),
        owner.clone(),
        &f.alice_credit_id.clone(),
        10_000 * USD,
        2,
        100 * UNIT,
        30 * DAY,
        risk_eurc,
    );
    assert_eq!(
        f.m_usdc
            .market
            .try_borrow(&f.alice_main, &req_sap, &f.dummy_proof(), &sig_sap),
        Err(Ok(V3Error::PastDelinquency))
    );

    // Wallet rotation to alice_alt after linking still shares risk & history.
    f.controller.link_wallet(&f.alice_main, &f.alice_alt);
    let (req_ok, sig_ok) = f.build_mock_signals(
        &f.m_usdc.market.address.clone(),
        &f.alice_alt.clone(),
        owner,
        &f.alice_credit_id.clone(),
        4_500 * USD,
        0,
        100 * UNIT,
        30 * DAY,
        risk_eurc,
    );
    let l3 = f
        .m_usdc
        .market
        .borrow(&f.alice_alt, &req_ok, &f.dummy_proof(), &sig_ok);
    assert_eq!(l3.credit_id, f.alice_credit_id);

    // Repay loan opened under retired root v1 cleanly while v2 is active.
    f.sac(&f.eurc).mint(&f.alice_main, &(300 * UNIT));
    let repaid = f.m_eurc.market.repay(&f.alice_main, &l2.id);
    assert_eq!(repaid.state, LoanState::Repaid);
}

#[test]
fn h02_root_version_monotonicity_rejects_same_version_allowance_mutation() {
    let mut f = V3Fixture::new();
    let owner = f.address_binding(&f.alice_main);
    let (req1, sig1) = f.build_mock_signals(
        &f.m_usdc.market.address.clone(),
        &f.alice_main.clone(),
        owner.clone(),
        &f.alice_credit_id.clone(),
        10_000 * USD,
        0,
        100 * UNIT,
        30 * DAY,
        0,
    );
    f.m_usdc
        .market
        .borrow(&f.alice_main, &req1, &f.dummy_proof(), &sig1);
    let risk = f.controller.get_risk_usd(&f.alice_credit_id);

    // Same root version (v1) claiming a higher allowance (15,000 USD) fails with InvalidState.
    let (req2, sig2) = f.build_mock_signals(
        &f.m_usdc.market.address.clone(),
        &f.alice_main.clone(),
        owner,
        &f.alice_credit_id.clone(),
        15_000 * USD,
        0,
        100 * UNIT,
        30 * DAY,
        risk,
    );
    assert_eq!(
        f.m_usdc
            .market
            .try_borrow(&f.alice_main, &req2, &f.dummy_proof(), &sig2),
        Err(Ok(V3Error::InvalidState))
    );
}

#[test]
fn h04_red_controller_enforces_asset_registry_enabled_and_loan_bounds() {
    let mut f = V3Fixture::new();
    let owner = f.address_binding(&f.alice_main);

    // 1. Admin disables borrowing for tUSDC via AssetRegistry::set_enabled.
    f.asset_reg.set_enabled(&f.usdc, &false, &true);
    let (req1, sig1) = f.build_mock_signals(
        &f.m_usdc.market.address.clone(),
        &f.alice_main.clone(),
        owner.clone(),
        &f.alice_credit_id.clone(),
        10_000 * USD,
        0,
        100 * UNIT,
        30 * DAY,
        0,
    );
    assert_eq!(
        f.m_usdc
            .market
            .try_borrow(&f.alice_main, &req1, &f.dummy_proof(), &sig1),
        Err(Ok(V3Error::AssetDisabled))
    );

    // 2. Re-enable with min_loan = 200 tokens, max_loan = 1,000 tokens.
    f.asset_reg.set_asset(&AssetConfig {
        token: f.usdc.clone(),
        symbol: soroban_sdk::String::from_str(&f.env, "tUSDC"),
        decimals: 7,
        oracle_symbol: soroban_sdk::Symbol::new(&f.env, "USDC"),
        max_price_age: 900,
        min_loan: 200 * UNIT,
        max_loan: 1_000 * UNIT,
        borrow_enabled: true,
        deposit_enabled: true,
        synthetic: true,
    });

    // Below min_loan -> rejected.
    let (req_small, sig_small) = f.build_mock_signals(
        &f.m_usdc.market.address.clone(),
        &f.alice_main.clone(),
        owner.clone(),
        &f.alice_credit_id.clone(),
        10_000 * USD,
        0,
        199 * UNIT,
        30 * DAY,
        0,
    );
    assert_eq!(
        f.m_usdc
            .market
            .try_borrow(&f.alice_main, &req_small, &f.dummy_proof(), &sig_small),
        Err(Ok(V3Error::InvalidAmount))
    );

    // Above max_loan -> rejected.
    let (req_big, sig_big) = f.build_mock_signals(
        &f.m_usdc.market.address.clone(),
        &f.alice_main.clone(),
        owner,
        &f.alice_credit_id.clone(),
        10_000 * USD,
        0,
        1_001 * UNIT,
        30 * DAY,
        0,
    );
    assert_eq!(
        f.m_usdc
            .market
            .try_borrow(&f.alice_main, &req_big, &f.dummy_proof(), &sig_big),
        Err(Ok(V3Error::InvalidAmount))
    );
}

#[test]
fn h04_multi_asset_dust_loans_never_underround_usd_exposure() {
    let mut f = V3Fixture::new();
    let owner = f.address_binding(&f.bob);
    // Take 8 tiny 1-base-unit loans across USDC and EURC: each books >= 1 USD micro (never 0).
    for i in 0..8u32 {
        let mkt = if i % 2 == 0 {
            f.m_usdc.market.address.clone()
        } else {
            f.m_eurc.market.address.clone()
        };
        let prior = f.controller.get_risk_usd(&f.bob_credit_id);
        let (req, sig) = f.build_mock_signals(
            &mkt,
            &f.bob.clone(),
            owner.clone(),
            &f.bob_credit_id.clone(),
            10 * USD,
            0,
            1,
            30 * DAY,
            prior,
        );
        let client = LendingMarketV3Client::new(&f.env, &mkt);
        let loan = client.borrow(&f.bob, &req, &f.dummy_proof(), &sig);
        assert!(loan.booked_usd >= 1);
    }
    assert!(f.controller.get_risk_usd(&f.bob_credit_id) >= 8);
}
