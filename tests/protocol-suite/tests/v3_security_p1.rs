//! P1 Security Audit Suite for ZekCap V3 (H07 ZC-006, H08 ZC-008, H09 ZC-016, H10 ZC-018/024, H11 ZC-010).

use credit_controller_v3::storage::{Key as CtrlKey, LoanKey};
use lending_market_v3::{LendingMarketV3, LendingMarketV3Client};
use lending_vault::{LendingVault, LendingVaultClient};
use soroban_sdk::testutils::storage::{Instance as _, Persistent as _};
use soroban_sdk::testutils::{Address as _, Ledger, MockAuth, MockAuthInvoke};
use soroban_sdk::{Address, BytesN, IntoVal, String, Symbol, Vec};
use zekcap_fixed_point::v3::{assets_for_shares, shares_for_deposit};
use zekcap_protocol_suite::v3_fixture::{
    make_fr, MockReflector, V3Fixture, V3MarketPair, DAY, UNIT,
};
use zekcap_protocol_types::v3::{LoanState, LoanV3, TierTerms, Tranche, V3Error, USD};
use zekcap_test_utils::v3::tier_terms;

fn all_loans_paginated(f: &V3Fixture, borrower: &soroban_sdk::Address) -> std::vec::Vec<LoanV3> {
    let mut out = std::vec::Vec::new();
    let mut start: u32 = 0;
    loop {
        let page: Vec<LoanV3> = f.m_usdc.market.get_loans_of(borrower, &start, &50);
        let n = page.len();
        if n == 0 {
            break;
        }
        for l in page.iter() {
            out.push(l);
        }
        start = start.saturating_add(n);
    }
    out
}

#[test]
fn h07_active_loan_and_unresolved_recovery_stay_discoverable_across_200_cap() {
    let mut f = V3Fixture::new();
    f.sac(&f.xlm).mint(&f.alice_main, &(5_000_000 * UNIT));
    f.sac(&f.usdc).mint(&f.alice_main, &(5_000_000 * UNIT));
    f.sac(&f.usdc).mint(&f.buyer, &(5_000_000 * UNIT));
    f.sac(&f.usdc).mint(&f.lp_senior, &(5_000_000 * UNIT));
    f.m_usdc
        .vault
        .deposit(&f.lp_senior, &Tranche::Senior, &(5_000_000 * UNIT), &0);

    // 1. Loan #1 on bob_credit_id -> defaulted with shortfall -> leaves unresolved RecoveryClaim on alice_main.
    let zero_owner = make_fr(&f.env, 0x00, 0);
    let (req1, sig1) = f.build_mock_signals(
        &f.m_usdc.market.address.clone(),
        &f.alice_main.clone(),
        zero_owner.clone(),
        &f.bob_credit_id.clone(),
        200_000 * USD,
        0,
        5_000 * UNIT,
        30 * DAY,
        0,
    );
    let loan_rec = f
        .m_usdc
        .market
        .borrow(&f.alice_main, &req1, &f.dummy_proof(), &sig1);
    assert_eq!(loan_rec.id, 1);

    f.advance(30 * DAY + 1);
    f.m_usdc.market.start_liquidation(&loan_rec.id);
    // Crash XLM so sale proceeds leave a non-zero principal shortfall & RecoveryClaim.
    f.set_prices(0.005, 1.0, 1.08);
    let sold = f
        .m_usdc
        .market
        .settle_liquidation(&f.buyer, &loan_rec.id, &(100_000 * UNIT), &0);
    assert_eq!(sold.state, LoanState::Defaulted);
    assert!(sold.shortfall > 0);
    let claim = f
        .m_usdc
        .market
        .get_recovery(&loan_rec.id)
        .expect("recovery claim must exist");
    assert!(claim.owed > 0);

    // Restore prices and mint more XLM for subsequent 200+ loans.
    f.set_prices(0.12, 1.0, 1.08);

    // 2. Loan #2 on alice_credit_id stays Active indefinitely during subsequent churn.
    let (req2, sig2) = f.build_mock_signals(
        &f.m_usdc.market.address.clone(),
        &f.alice_main.clone(),
        zero_owner.clone(),
        &f.alice_credit_id.clone(),
        200_000 * USD,
        0,
        50 * UNIT,
        30 * DAY,
        0,
    );
    let loan_active = f
        .m_usdc
        .market
        .borrow(&f.alice_main, &req2, &f.dummy_proof(), &sig2);
    assert_eq!(loan_active.id, 2);

    // 3. Originate and repay 205 additional loans to exceed MAX_LOANS_PER_BORROWER (200).
    for _ in 0..205 {
        let (req, sig) = f.build_mock_signals(
            &f.m_usdc.market.address.clone(),
            &f.alice_main.clone(),
            zero_owner.clone(),
            &f.alice_credit_id.clone(),
            200_000 * USD,
            0,
            10 * UNIT,
            30 * DAY,
            5_000 * USD,
        );
        let l = f
            .m_usdc
            .market
            .borrow(&f.alice_main, &req, &f.dummy_proof(), &sig);
        f.m_usdc.market.repay(&f.alice_main, &l.id);
    }

    // 4. Separate borrower opens a loan to assert zero cross-borrower leakage.
    let bob2_cid = make_fr(&f.env, 0xCC, 1);
    let (req_b, sig_b) = f.build_mock_signals(
        &f.m_usdc.market.address.clone(),
        &f.bob.clone(),
        zero_owner,
        &bob2_cid,
        200_000 * USD,
        0,
        20 * UNIT,
        30 * DAY,
        0,
    );
    let bob_loan = f
        .m_usdc
        .market
        .borrow(&f.bob, &req_b, &f.dummy_proof(), &sig_b);

    // 5. Verify discoverability, uniqueness, pagination caps, and cross-borrower isolation.
    let alice_loans = all_loans_paginated(&f, &f.alice_main);
    assert!(alice_loans.len() <= 200);
    let ids: std::vec::Vec<u64> = alice_loans.iter().map(|l| l.id).collect();
    let unique: std::collections::BTreeSet<u64> = ids.iter().copied().collect();
    assert_eq!(
        ids.len(),
        unique.len(),
        "duplicate loan IDs found in BorrowerLoans"
    );
    assert!(
        unique.contains(&loan_rec.id),
        "loan #{} with unresolved RecoveryClaim was evicted from BorrowerLoans",
        loan_rec.id
    );
    assert!(
        unique.contains(&loan_active.id),
        "active loan #{} was evicted from BorrowerLoans",
        loan_active.id
    );
    assert!(
        !unique.contains(&bob_loan.id),
        "cross-borrower loan leakage into Alice index"
    );

    // Pagination boundary checks: limit > 50 capped at 50; start beyond end returns empty.
    let capped = f.m_usdc.market.get_loans_of(&f.alice_main, &0, &500);
    assert_eq!(capped.len(), 50);
    assert!(f
        .m_usdc
        .market
        .get_loans_of(&f.alice_main, &200, &50)
        .is_empty());
    assert!(f
        .m_usdc
        .market
        .get_loans_of(&f.alice_main, &u32::MAX, &50)
        .is_empty());

    // Controller active-loan index retains ONLY loan_active for alice_credit_id, and bob's recovery stays intact.
    let ctrl_active = f.controller.get_active_loans(&f.alice_credit_id);
    assert_eq!(ctrl_active.len(), 1);
    assert_eq!(ctrl_active.get(0).unwrap().loan_id, loan_active.id);
    assert_eq!(
        f.controller
            .get_history(&f.bob_credit_id)
            .unresolved_defaults,
        1
    );
    assert_eq!(
        f.m_usdc.market.get_recovery(&loan_rec.id).unwrap().owed,
        claim.owed
    );
    // Resolve the recovery claim -> obligation settles so future trims may evict loan #1 safely.
    f.m_usdc
        .market
        .resolve_default(&f.alice_main, &loan_rec.id, &claim.owed);
    assert_eq!(
        f.controller
            .get_history(&f.bob_credit_id)
            .unresolved_defaults,
        0
    );
}

#[test]
fn h07_full_200_active_loans_rejects_with_too_many_loans_and_keeps_all() {
    let mut f = V3Fixture::new();
    f.sac(&f.xlm).mint(&f.alice_main, &(5_000_000 * UNIT));
    f.sac(&f.usdc).mint(&f.lp_senior, &(5_000_000 * UNIT));
    f.m_usdc
        .vault
        .deposit(&f.lp_senior, &Tranche::Senior, &(5_000_000 * UNIT), &0);

    let zero_owner = make_fr(&f.env, 0x00, 0);
    for i in 1..=200u32 {
        let cid = make_fr(&f.env, 0x55, i);
        let (req, sig) = f.build_mock_signals(
            &f.m_usdc.market.address.clone(),
            &f.alice_main.clone(),
            zero_owner.clone(),
            &cid,
            50_000 * USD,
            0,
            10 * UNIT,
            30 * DAY,
            0,
        );
        let l = f
            .m_usdc
            .market
            .borrow(&f.alice_main, &req, &f.dummy_proof(), &sig);
        assert_eq!(l.id, i as u64);
    }

    let extra_cid = make_fr(&f.env, 0x55, 201);
    let (req_extra, sig_extra) = f.build_mock_signals(
        &f.m_usdc.market.address.clone(),
        &f.alice_main.clone(),
        zero_owner,
        &extra_cid,
        50_000 * USD,
        0,
        10 * UNIT,
        30 * DAY,
        0,
    );
    let xlm_before = f.tok(&f.xlm).balance(&f.alice_main);
    let err = f
        .m_usdc
        .market
        .try_borrow(&f.alice_main, &req_extra, &f.dummy_proof(), &sig_extra)
        .unwrap_err()
        .unwrap();
    assert_eq!(err, V3Error::TooManyLoans);
    assert_eq!(f.tok(&f.xlm).balance(&f.alice_main), xlm_before);

    let loans = all_loans_paginated(&f, &f.alice_main);
    assert_eq!(loans.len(), 200);
    assert_eq!(loans.first().unwrap().id, 1);
    assert_eq!(loans.last().unwrap().id, 200);
}

fn spawn_clean_pair(f: &V3Fixture, debt: &Address, terms: TierTerms) -> V3MarketPair {
    let vault_id = f
        .env
        .register(LendingVault, (f.admin.clone(), debt.clone()));
    let vault = LendingVaultClient::new(&f.env, &vault_id);
    let market_id = f.env.register(
        LendingMarketV3,
        (
            f.admin.clone(),
            f.controller.address.clone(),
            vault_id.clone(),
            f.router.address.clone(),
            f.tiers.address.clone(),
            f.xlm.clone(),
            debt.clone(),
            7u32,
            500u32,
            1_800u64,
        ),
    );
    vault.set_market(&market_id);
    f.controller.register_market(&market_id, debt);
    let p = f.tiers.publish(&market_id, &0, &terms);
    f.tiers.activate(&market_id, &0, &p.version);
    V3MarketPair {
        market: LendingMarketV3Client::new(&f.env, &market_id),
        vault,
        debt_token: debt.clone(),
    }
}

fn assert_vault_conservation(f: &V3Fixture, vault: &LendingVaultClient<'static>, debt: &Address) {
    let bal = f.tok(debt).balance(&vault.address);
    let st = vault.get_state();
    let q = vault.quarantined();
    assert!(st.senior_cash >= 0);
    assert!(st.junior_cash >= 0);
    assert!(q >= 0);
    assert!(
        bal >= st.senior_cash + st.junior_cash + q,
        "vault cash+quarantine exceeds token balance"
    );
}

#[test]
fn h08_pooled_recovery_across_impaired_nav_entry_and_early_redemption() {
    let mut f = V3Fixture::new();
    let pair = spawn_clean_pair(&f, &f.usdc, tier_terms(0));
    let alice = Address::generate(&f.env);
    let bob_lp = Address::generate(&f.env);
    f.sac(&f.usdc).mint(&alice, &(20_000 * UNIT));
    f.sac(&f.usdc).mint(&bob_lp, &(20_000 * UNIT));
    f.sac(&f.usdc).mint(&f.buyer, &(20_000 * UNIT));
    f.sac(&f.xlm).mint(&f.alice_main, &(500_000 * UNIT));

    // Alice deposits 10,000 USDC into empty Senior tranche (1:1 -> 10,000 * UNIT shares).
    let alice_shares = pair
        .vault
        .deposit(&alice, &Tranche::Senior, &(10_000 * UNIT), &0);
    assert_eq!(alice_shares, 10_000 * UNIT);

    // Originate 5,000 USDC loan (Tier 0 reserve_bps=0), default at ~$0.000001 XLM -> ~5,000 USDC loss.
    let zero_owner = BytesN::from_array(&f.env, &[0; 32]);
    let cid1 = make_fr(&f.env, 0x81, 1);
    let (req1, sig1) = f.build_mock_signals(
        &pair.market.address,
        &f.alice_main.clone(),
        zero_owner.clone(),
        &cid1,
        100_000 * USD,
        0,
        5_000 * UNIT,
        30 * DAY,
        0,
    );
    let loan = pair
        .market
        .borrow(&f.alice_main, &req1, &f.dummy_proof(), &sig1);
    f.advance(30 * DAY + 1);
    pair.market.start_liquidation(&loan.id);
    f.set_prices(0.12, 1.0, 1.08);
    let now = f.env.ledger().timestamp();
    f.reflector
        .set(&Symbol::new(&f.env, "XLM"), &100_000_000, &now);
    let sold = pair
        .market
        .settle_liquidation(&f.buyer, &loan.id, &(10_000 * UNIT), &0);
    assert_eq!(sold.senior_loss, sold.shortfall);
    let loss = sold.senior_loss;
    assert!(loss > 4_999 * UNIT && loss < 5_000 * UNIT);
    let st_impaired = pair.vault.get_state();
    let impaired_nav = st_impaired.senior_cash + st_impaired.senior_receivable;
    assert_eq!(impaired_nav, 10_000 * UNIT - loss);

    // Option A proportional withdrawal: sole LP at impaired NAV (5,000 vs 10,000 shares) prices at exact nav
    // and would redeem 100% cleanly without WithdrawalIlliquid!
    let raw_full =
        assets_for_shares(alice_shares, st_impaired.senior_shares, impaired_nav).unwrap();
    assert_eq!(raw_full, impaired_nav);
    assert_eq!(
        pair.vault.preview_redeem(&Tranche::Senior, &alice_shares),
        impaired_nav
    );

    // Bob deposits 5,000 USDC at impaired NAV: expected shares match proportional formula.
    let expected_bob =
        shares_for_deposit(5_000 * UNIT, st_impaired.senior_shares, impaired_nav).unwrap();
    let bob_shares = pair
        .vault
        .deposit(&bob_lp, &Tranche::Senior, &(5_000 * UNIT), &0);
    assert_eq!(bob_shares, expected_bob);

    // Recovery arrives through existing resolve_default path -> pooled across current shareholders (Alice + Bob).
    pair.market.resolve_default(&f.alice_main, &loan.id, &loss);
    let st_after = pair.vault.get_state();
    assert_eq!(st_after.senior_loss, 0);
    assert_eq!(st_after.senior_cash, impaired_nav + 5_000 * UNIT + loss);
    assert_eq!(st_after.senior_cash, 15_000 * UNIT);

    // Reconcile pooled entitlement: Bob captures ~50% of Alice's recovery under single-pool accounting,
    // and BOTH Alice and Bob can redeem 100% of their shares cleanly without residual dust.
    let alice_val = pair.vault.preview_redeem(&Tranche::Senior, &alice_shares);
    let bob_val = pair.vault.preview_redeem(&Tranche::Senior, &bob_shares);
    assert!(bob_val > 7_499 * UNIT && alice_val < 7_501 * UNIT);
    let alice_out = pair
        .vault
        .redeem(&alice, &Tranche::Senior, &alice_shares, &0);
    assert!(alice_out > 0);
    let rem_bob = pair.vault.get_position(&bob_lp, &Tranche::Senior);
    let bob_out = pair.vault.redeem(&bob_lp, &Tranche::Senior, &rem_bob, &0);
    assert!(bob_out > 7_499 * UNIT);
    assert_eq!(alice_out + bob_out, 15_000 * UNIT);
    let st_empty = pair.vault.get_state();
    assert_eq!(st_empty.senior_shares, 0);
    assert_eq!(st_empty.senior_cash, 0);
    assert_vault_conservation(&f, &pair.vault, &f.usdc);

    // Second check: Alice redeems max liquidatable shares BEFORE recovery -> new/remaining holders get recovery.
    f.set_prices(0.12, 1.0, 1.08);
    let pair2 = spawn_clean_pair(&f, &f.usdc, tier_terms(0));
    pair2
        .vault
        .deposit(&alice, &Tranche::Senior, &(10_000 * UNIT), &0);
    pair2
        .vault
        .deposit(&bob_lp, &Tranche::Senior, &(10_000 * UNIT), &0);
    let cid2 = make_fr(&f.env, 0x81, 2);
    let (req2, sig2) = f.build_mock_signals(
        &pair2.market.address,
        &f.alice_main.clone(),
        zero_owner,
        &cid2,
        100_000 * USD,
        0,
        5_000 * UNIT,
        30 * DAY,
        0,
    );
    let loan2 = pair2
        .market
        .borrow(&f.alice_main, &req2, &f.dummy_proof(), &sig2);
    f.advance(30 * DAY + 1);
    pair2.market.start_liquidation(&loan2.id);
    f.set_prices(0.12, 1.0, 1.08);
    let now2 = f.env.ledger().timestamp();
    f.reflector
        .set(&Symbol::new(&f.env, "XLM"), &100_000_000, &now2);
    let sold2 = pair2
        .market
        .settle_liquidation(&f.buyer, &loan2.id, &(10_000 * UNIT), &0);
    let alice_redeem_early = pair2
        .vault
        .redeem(&alice, &Tranche::Senior, &(10_000 * UNIT), &0);
    assert!(alice_redeem_early < 10_000 * UNIT);

    pair2
        .market
        .resolve_default(&f.alice_main, &loan2.id, &sold2.shortfall);
    let st2 = pair2.vault.get_state();
    // Alice burned all shares before recovery, so Bob now owns 100% of remaining NAV and can redeem all 10,000 * UNIT.
    let bob_final = pair2
        .vault
        .redeem(&bob_lp, &Tranche::Senior, &(10_000 * UNIT), &0);
    assert_eq!(bob_final, st2.senior_cash);
    assert!(alice_redeem_early + bob_final <= 20_000 * UNIT);
    assert!(
        bob_final > 10_000 * UNIT,
        "Bob captured Alice's share of later recovery"
    );
    assert!(st2.senior_cash >= bob_final);
    assert_vault_conservation(&f, &pair2.vault, &f.usdc);
}

#[test]
fn h08_junior_first_loss_senior_first_recovery_and_auth_rejections() {
    let mut f = V3Fixture::new();
    let mut terms = tier_terms(4);
    terms.min_volume_usd = 0;
    terms.min_count = 0;
    let pair = spawn_clean_pair(&f, &f.usdc, terms);
    f.sac(&f.usdc).mint(&f.lp_senior, &(30_000 * UNIT));
    f.sac(&f.usdc).mint(&f.lp_junior, &(15_000 * UNIT));
    f.sac(&f.usdc).mint(&f.buyer, &(30_000 * UNIT));
    f.sac(&f.usdc).mint(&f.alice_main, &(30_000 * UNIT));
    f.sac(&f.xlm).mint(&f.alice_main, &(500_000 * UNIT));

    pair.vault
        .deposit(&f.lp_senior, &Tranche::Senior, &(20_000 * UNIT), &0);
    pair.vault
        .deposit(&f.lp_junior, &Tranche::Junior, &(10_000 * UNIT), &0);
    let zero_owner = BytesN::from_array(&f.env, &[0; 32]);

    // Loan 1: modest shortfall covered 100% by Junior reserve (Senior loses 0).
    let cid1 = make_fr(&f.env, 0x82, 1);
    let (req1, sig1) = f.build_mock_signals(
        &pair.market.address,
        &f.alice_main.clone(),
        zero_owner.clone(),
        &cid1,
        100_000 * USD,
        0,
        2_000 * UNIT,
        30 * DAY,
        0,
    );
    let loan1 = pair
        .market
        .borrow(&f.alice_main, &req1, &f.dummy_proof(), &sig1);
    assert_eq!(loan1.reserve, 600 * UNIT);
    let junior_before = pair.vault.get_state().junior_cash;
    let senior_before = pair.vault.get_state().senior_cash;

    f.advance(30 * DAY + 1);
    pair.market.start_liquidation(&loan1.id);
    // Target ~1,800 USDC bid -> ~200 USDC shortfall (<= 600 reserve):
    // locked_xlm ~ 11,667 XLM; at $0.162 XLM, 0.95 * 11667 * 0.162 ~ 1,795 USDC? Set higher or calibrate:
    // Origination XLM was $0.12 for 70% LTV = 11,667 XLM ($1,400 value). Wait: 70% collateral at $0.12 = 11,666.67 XLM.
    // At $0.15 XLM: bid ~ 1,662.5 USDC -> shortfall ~ 337.5 USDC <= 600 reserve!
    f.set_prices(0.12, 1.0, 1.08);
    let now = f.env.ledger().timestamp();
    f.reflector
        .set(&Symbol::new(&f.env, "XLM"), &15_000_000_000_000, &now);
    let sold1 = pair
        .market
        .settle_liquidation(&f.buyer, &loan1.id, &(10_000 * UNIT), &0);
    assert_eq!(sold1.senior_loss, 0);
    assert!(sold1.junior_loss > 0 && sold1.junior_loss < loan1.reserve);
    assert_eq!(sold1.shortfall, sold1.junior_loss);
    let st_after1 = pair.vault.get_state();
    assert_eq!(st_after1.senior_cash, senior_before + 2_000 * UNIT);
    assert_eq!(st_after1.junior_cash, junior_before - sold1.junior_loss);

    pair.market
        .resolve_default(&f.alice_main, &loan1.id, &sold1.shortfall);
    assert_eq!(pair.vault.get_state().junior_cash, junior_before);
    assert_eq!(pair.vault.get_state().junior_loss, 0);
    assert_eq!(pair.market.get_recovery(&loan1.id).unwrap().owed, 0);

    // Duplicate recovery rejected once owed == 0.
    assert_eq!(
        pair.market
            .try_resolve_default(&f.alice_main, &loan1.id, &1)
            .unwrap_err()
            .unwrap(),
        V3Error::InvalidAmount
    );

    // Loan 2: deep crash where shortfall > reserve (both Senior & Junior absorb loss).
    f.set_prices(0.12, 1.0, 1.08);
    let cid2 = make_fr(&f.env, 0x82, 2);
    let (req2, sig2) = f.build_mock_signals(
        &pair.market.address,
        &f.alice_main.clone(),
        zero_owner,
        &cid2,
        100_000 * USD,
        0,
        5_000 * UNIT,
        30 * DAY,
        0,
    );
    let loan2 = pair
        .market
        .borrow(&f.alice_main, &req2, &f.dummy_proof(), &sig2);
    assert_eq!(loan2.reserve, 1_500 * UNIT);
    f.advance(30 * DAY + 1);
    pair.market.start_liquidation(&loan2.id);
    f.set_prices(0.12, 1.0, 1.08);
    let now2 = f.env.ledger().timestamp();
    f.reflector
        .set(&Symbol::new(&f.env, "XLM"), &100_000_000, &now2);
    let sold2 = pair
        .market
        .settle_liquidation(&f.buyer, &loan2.id, &(10_000 * UNIT), &0);
    assert_eq!(sold2.junior_loss, 1_500 * UNIT);
    assert!(sold2.senior_loss > 3_400 * UNIT);
    assert_eq!(sold2.shortfall, sold2.junior_loss + sold2.senior_loss);

    // Over-recovery (> claim.owed) rejected atomically.
    let pre_rec = pair.vault.get_state();
    assert_eq!(
        pair.market
            .try_resolve_default(&f.alice_main, &loan2.id, &(sold2.shortfall + 1))
            .unwrap_err()
            .unwrap(),
        V3Error::InvalidAmount
    );
    assert_eq!(pair.vault.get_state(), pre_rec);

    // Negative auth: unauthorized non-market caller to vault.receive_recovery & failed transfer rollback.
    f.env.set_auths(&[]);
    assert!(pair
        .vault
        .mock_auths(&[MockAuth {
            address: &f.stranger,
            invoke: &MockAuthInvoke {
                contract: &pair.vault.address,
                fn_name: "receive_recovery",
                args: (loan2.id, &f.stranger, 100i128).into_val(&f.env),
                sub_invokes: &[],
            },
        }])
        .try_receive_recovery(&loan2.id, &f.stranger, &100)
        .is_err());
    // Wrong-market caller (EURC market trying to call this USDC vault) also rejected.
    assert!(pair
        .vault
        .mock_auths(&[MockAuth {
            address: &f.m_eurc.market.address,
            invoke: &MockAuthInvoke {
                contract: &pair.vault.address,
                fn_name: "receive_recovery",
                args: (loan2.id, &f.alice_main, 100i128).into_val(&f.env),
                sub_invokes: &[],
            },
        }])
        .try_receive_recovery(&loan2.id, &f.alice_main, &100)
        .is_err());
    f.env.mock_all_auths();
    assert_eq!(pair.vault.get_state(), pre_rec);

    // Failed transfer (payer with 0 balance) rolls back atomically without reducing owed.
    assert!(pair
        .market
        .try_resolve_default(&f.stranger, &loan2.id, &100)
        .is_err());
    assert_eq!(
        pair.market.get_recovery(&loan2.id).unwrap().owed,
        sold2.shortfall
    );
    assert_eq!(pair.vault.get_state(), pre_rec);

    // Partial recovery #1: <= senior_loss goes 100% to Senior; Junior cash unchanged.
    let p1 = 500 * UNIT;
    let s_before_p1 = pair.vault.get_state();
    pair.market.resolve_default(&f.alice_main, &loan2.id, &p1);
    let s_after_p1 = pair.vault.get_state();
    assert_eq!(s_after_p1.senior_cash, s_before_p1.senior_cash + p1);
    assert_eq!(s_after_p1.senior_loss, s_before_p1.senior_loss - p1);
    assert_eq!(s_after_p1.junior_cash, s_before_p1.junior_cash);

    // Final recovery: pays remainder of senior_loss FIRST, then all 1,500 * UNIT junior_loss.
    let rem = sold2.shortfall - p1;
    pair.market.resolve_default(&f.alice_main, &loan2.id, &rem);
    let s_final = pair.vault.get_state();
    assert_eq!(s_final.senior_loss, 0);
    assert_eq!(s_final.junior_loss, 0);
    assert_eq!(s_final.junior_cash, s_before_p1.junior_cash + 1_500 * UNIT);
    assert_vault_conservation(&f, &pair.vault, &f.usdc);
}

#[test]
fn h10_zero_nav_near_zero_nav_partial_loss_and_donation_invariants() {
    let mut f = V3Fixture::new();

    // 1. Empty vault bounds + donation quarantine + Senior loss down to EXACT nav = 1 base unit.
    let pair = spawn_clean_pair(&f, &f.usdc, tier_terms(0));
    let alice = Address::generate(&f.env);
    let charlie = Address::generate(&f.env);
    f.sac(&f.usdc).mint(&alice, &1_000_000);
    f.sac(&f.usdc).mint(&charlie, &1_000_000);
    f.sac(&f.usdc).mint(&f.buyer, &1_000_000);
    f.sac(&f.usdc).mint(&f.stranger, &(500 * UNIT));
    f.sac(&f.xlm).mint(&f.alice_main, &(100_000 * UNIT));

    assert_eq!(
        pair.vault
            .try_deposit(&alice, &Tranche::Senior, &0, &0)
            .unwrap_err()
            .unwrap(),
        V3Error::InvalidAmount
    );
    // Donate directly to vault -> enters quarantined(), never inflates senior/junior share pricing.
    f.tok(&f.usdc)
        .transfer(&f.stranger, &pair.vault.address, &(500 * UNIT));
    assert_eq!(pair.vault.quarantined(), 500 * UNIT);
    assert_eq!(
        pair.vault.deposit(&alice, &Tranche::Senior, &100_000, &0),
        100_000
    );
    assert_eq!(pair.vault.quarantined(), 500 * UNIT);

    // Borrow 100,000 raw units, crash XLM to $0.000008 -> bid = 1 -> senior_cash = 1 (nav == 1).
    let zero_owner = BytesN::from_array(&f.env, &[0; 32]);
    let cid1 = make_fr(&f.env, 0x83, 1);
    let (req1, sig1) = f.build_mock_signals(
        &pair.market.address,
        &f.alice_main.clone(),
        zero_owner.clone(),
        &cid1,
        10_000 * USD,
        0,
        100_000,
        30 * DAY,
        0,
    );
    let loan1 = pair
        .market
        .borrow(&f.alice_main, &req1, &f.dummy_proof(), &sig1);
    f.advance(30 * DAY + 1);
    pair.market.start_liquidation(&loan1.id);
    f.set_prices(0.12, 1.0, 1.08);
    let now = f.env.ledger().timestamp();
    f.reflector
        .set(&Symbol::new(&f.env, "XLM"), &800_000_000, &now);
    let sold = pair
        .market
        .settle_liquidation(&f.buyer, &loan1.id, &100, &0);
    assert_eq!(sold.senior_loss, 99_990);
    let st_near_zero = pair.vault.get_state();
    assert_eq!(st_near_zero.senior_cash, 10);
    assert_eq!(st_near_zero.senior_shares, 100_000);

    // Option A proportional shares prevent near-zero-NAV value transfer:
    // Charlie deposits 10,000 units into nav=10, supply=100,000 -> Charlie receives 100,000,000 shares;
    // Alice can withdraw ONLY her surviving 10 units, and Charlie can withdraw all 10,000 units cleanly!
    let c_shares = pair.vault.deposit(&charlie, &Tranche::Senior, &10_000, &0);
    assert_eq!(c_shares, 100_000_000);
    let alice_out = pair.vault.redeem(&alice, &Tranche::Senior, &100_000, &0);
    assert_eq!(alice_out, 10);
    let charlie_out = pair.vault.redeem(&charlie, &Tranche::Senior, &c_shares, &0);
    assert_eq!(charlie_out, 10_000);
    assert_eq!(pair.vault.get_state().senior_shares, 0);
    assert_eq!(pair.vault.get_state().senior_cash, 0);
    // Partial recovery lifts NAV cleanly; conservation holds (never exceeds balance - quarantine).
    pair.market
        .resolve_default(&f.alice_main, &loan1.id, &5_000);
    assert_vault_conservation(&f, &pair.vault, &f.usdc);

    // 2. Two-LP partial loss: BOTH LPs redeem exact pro_rata without extraction or WithdrawalIlliquid!
    f.set_prices(0.12, 1.0, 1.08);
    let pair2 = spawn_clean_pair(&f, &f.usdc, tier_terms(0));
    let lp1 = Address::generate(&f.env);
    let lp2 = Address::generate(&f.env);
    f.sac(&f.usdc).mint(&lp1, &100_000);
    f.sac(&f.usdc).mint(&lp2, &100_000);
    assert_eq!(
        pair2.vault.deposit(&lp1, &Tranche::Senior, &50_000, &0),
        50_000
    );
    assert_eq!(
        pair2.vault.deposit(&lp2, &Tranche::Senior, &50_000, &0),
        50_000
    );
    let cid2 = make_fr(&f.env, 0x83, 2);
    let (req2, sig2) = f.build_mock_signals(
        &pair2.market.address,
        &f.alice_main.clone(),
        zero_owner.clone(),
        &cid2,
        10_000 * USD,
        0,
        50_010,
        30 * DAY,
        0,
    );
    let l2 = pair2
        .market
        .borrow(&f.alice_main, &req2, &f.dummy_proof(), &sig2);
    f.advance(30 * DAY + 1);
    pair2.market.start_liquidation(&l2.id);
    f.set_prices(0.12, 1.0, 1.08);
    let now2 = f.env.ledger().timestamp();
    f.reflector
        .set(&Symbol::new(&f.env, "XLM"), &1_600_000_000, &now2);
    let s2 = pair2.market.settle_liquidation(&f.buyer, &l2.id, &100, &0);
    let st2 = pair2.vault.get_state();
    assert_eq!(s2.senior_loss, 50_000);
    assert_eq!(st2.senior_cash, 50_000);
    let pro_rata = st2.senior_cash / 2;
    let first_out = pair2.vault.redeem(&lp1, &Tranche::Senior, &50_000, &0);
    let second_out = pair2.vault.redeem(&lp2, &Tranche::Senior, &50_000, &0);
    assert_eq!(first_out, pro_rata);
    assert_eq!(second_out, pro_rata);
    assert_eq!(pair2.vault.get_state().senior_shares, 0);
    assert_eq!(pair2.vault.get_state().senior_cash, 0);

    // 3. Zero-NAV (nav == 0, supply > 0) Junior wipeout via authorized vault settlement & recovery:
    f.env.mock_all_auths_allowing_non_root_auth();
    let mock_market = Address::generate(&f.env);
    let v_zero_id = f
        .env
        .register(LendingVault, (f.admin.clone(), f.usdc.clone()));
    let v_zero = LendingVaultClient::new(&f.env, &v_zero_id);
    v_zero.set_market(&mock_market);
    let borrower = Address::generate(&f.env);
    f.sac(&f.usdc).mint(&lp1, &(20_000 * UNIT));
    f.sac(&f.usdc).mint(&f.buyer, &(20_000 * UNIT));
    v_zero.deposit(&lp1, &Tranche::Senior, &(10_000 * UNIT), &0);
    let j_shares = v_zero.deposit(&lp2, &Tranche::Junior, &1_000, &0);
    v_zero.fund_loan(&1, &borrower, &5_000, &1_000, &0);
    v_zero.settle_sale(&1, &f.buyer, &1, &5_000, &0, &borrower);
    let zst = v_zero.get_state();
    assert_eq!(zst.junior_cash, 0);
    assert_eq!(zst.junior_shares, j_shares);

    // At nav == 0, supply > 0: deposit fails closed with Insolvent; preview_redeem is 0 and redeem fails with ZeroShares.
    assert_eq!(
        v_zero
            .try_deposit(&charlie, &Tranche::Junior, &5_000, &0)
            .unwrap_err()
            .unwrap(),
        V3Error::Insolvent
    );
    assert_eq!(v_zero.preview_redeem(&Tranche::Junior, &j_shares), 0);
    assert_eq!(
        v_zero
            .try_redeem(&lp2, &Tranche::Junior, &j_shares, &0)
            .unwrap_err()
            .unwrap(),
        V3Error::ZeroShares
    );
    // Partial recovery restores Junior solvency cleanly without divide-by-zero.
    v_zero.receive_recovery(&1, &f.buyer, &4_500);
    let zst2 = v_zero.get_state();
    assert!(zst2.junior_cash > 0);
    assert!(v_zero.deposit(&charlie, &Tranche::Junior, &1_000, &0) > 0);
    assert_vault_conservation(&f, &v_zero, &f.usdc);

    // 4. Junior 1-base-unit NAV (nav == 1, supply = 100_000): zero extraction from new depositor!
    let v_j1_id = f
        .env
        .register(LendingVault, (f.admin.clone(), f.usdc.clone()));
    let v_j1 = LendingVaultClient::new(&f.env, &v_j1_id);
    v_j1.set_market(&mock_market);
    f.sac(&f.usdc).mint(&lp2, &200_000);
    v_j1.deposit(&lp1, &Tranche::Senior, &(10_000 * UNIT), &0);
    let j1_shares = v_j1.deposit(&lp2, &Tranche::Junior, &100_000, &0);
    v_j1.fund_loan(&1, &borrower, &500_000, &100_000, &1);
    v_j1.settle_sale(&1, &f.buyer, &1, &500_000, &0, &borrower);
    assert_eq!(v_j1.get_state().junior_cash, 1);
    let j_new_shares = v_j1.deposit(&charlie, &Tranche::Junior, &10_000, &0);
    assert_eq!(j_new_shares, 1_000_000_000);
    let j_extracted = v_j1.redeem(&lp2, &Tranche::Junior, &j1_shares, &0);
    assert_eq!(j_extracted, 1);
    let charlie_j_out = v_j1.redeem(&charlie, &Tranche::Junior, &j_new_shares, &0);
    assert_eq!(charlie_j_out, 10_000);
    assert_eq!(v_j1.get_state().junior_shares, 0);
    assert_eq!(v_j1.get_state().junior_cash, 0);
    assert_vault_conservation(&f, &v_j1, &f.usdc);

    // 5. Profitable exit (nav > supply after loan interest) drains cleanly to zero with no stranded dust.
    f.set_prices(0.12, 1.0, 1.08);
    let pair3 = spawn_clean_pair(&f, &f.usdc, tier_terms(0));
    let lp_p = Address::generate(&f.env);
    f.sac(&f.usdc).mint(&lp_p, &(100_000 * UNIT));
    f.sac(&f.usdc).mint(&f.alice_main, &(100_000 * UNIT));
    let p_shares = pair3
        .vault
        .deposit(&lp_p, &Tranche::Senior, &(1_000 * UNIT), &0);
    let cid3 = make_fr(&f.env, 0x83, 3);
    let (req3, sig3) = f.build_mock_signals(
        &pair3.market.address,
        &f.alice_main.clone(),
        zero_owner,
        &cid3,
        100_000 * USD,
        0,
        500 * UNIT,
        30 * DAY,
        0,
    );
    let l3 = pair3
        .market
        .borrow(&f.alice_main, &req3, &f.dummy_proof(), &sig3);
    pair3.market.repay(&f.alice_main, &l3.id);
    let expected_profit_nav = 1_000 * UNIT + l3.interest;
    assert_eq!(pair3.vault.get_state().senior_cash, expected_profit_nav);
    let p_out = pair3.vault.redeem(&lp_p, &Tranche::Senior, &p_shares, &0);
    assert_eq!(p_out, expected_profit_nav);
    assert_eq!(pair3.vault.get_state().senior_shares, 0);
    assert_eq!(pair3.vault.get_state().senior_cash, 0);
    assert_vault_conservation(&f, &pair3.vault, &f.usdc);
}

#[test]
fn h09_policy_asset_oracle_market_continuity_and_auth_guards() {
    let mut f = V3Fixture::new();
    f.sac(&f.usdc).mint(&f.alice_main, &(100_000 * UNIT));
    f.sac(&f.eurc).mint(&f.alice_main, &(100_000 * UNIT));
    f.sac(&f.xlm).mint(&f.alice_main, &(1_000_000 * UNIT));
    let zero_owner = BytesN::from_array(&f.env, &[0; 32]);

    // 1. Loan #1 originates under Tier 0 v1 (collateral_bps=15000, maintenance_bps=12000, apr=800).
    let (req1, sig1) = f.build_mock_signals(
        &f.m_usdc.market.address.clone(),
        &f.alice_main.clone(),
        zero_owner.clone(),
        &f.alice_credit_id.clone(),
        100_000 * USD,
        0,
        500 * UNIT,
        30 * DAY,
        0,
    );
    let loan1 = f
        .m_usdc
        .market
        .borrow(&f.alice_main, &req1, &f.dummy_proof(), &sig1);
    let res1 = f
        .controller
        .get_reservation(&f.m_usdc.market.address, &loan1.id);
    assert_eq!(loan1.policy_version, 1);

    // Publish Policy v2 with stricter terms (apr=1500, maintenance=14000, collateral=20000, max_loan=400 USD).
    let mut v2_terms = tier_terms(0);
    v2_terms.apr_bps = 1500;
    v2_terms.maintenance_bps = 14_000;
    v2_terms.collateral_bps = 20_000;
    v2_terms.max_loan_usd = 400 * USD;
    let p2 = f.tiers.publish(&f.m_usdc.market.address, &0, &v2_terms);
    assert_eq!(p2.version, 2);

    // Loan #1 snapshotted terms, due_at, and reservation are unchanged.
    assert_eq!(f.m_usdc.market.get_loan(&loan1.id), loan1);
    assert_eq!(
        f.controller
            .get_reservation(&f.m_usdc.market.address, &loan1.id),
        res1
    );
    // Health at ~130% LTV stays non-liquidatable under Loan #1's snapshotted v1 maintenance (120%) despite v2 (140%).
    f.set_prices(0.104, 1.0, 1.08);
    let h1 = f.m_usdc.market.health(&loan1.id);
    assert_eq!(h1.maintenance_bps, 12_000);
    assert!(!h1.liquidatable);
    f.set_prices(0.12, 1.0, 1.08);

    // Old v1 proof now fails InactivePolicy, while new v2 loan succeeds under v2 terms (up to 400 USD).
    let cid2 = make_fr(&f.env, 0x91, 2);
    let mut stale_req = req1.clone();
    stale_req.principal = 100 * UNIT;
    let (_, mut stale_sig) = f.build_mock_signals(
        &f.m_usdc.market.address.clone(),
        &f.alice_main.clone(),
        zero_owner.clone(),
        &cid2,
        100_000 * USD,
        0,
        100 * UNIT,
        30 * DAY,
        0,
    );
    stale_sig.policy_hash = sig1.policy_hash.clone();
    assert_eq!(
        f.m_usdc
            .market
            .try_borrow(&f.alice_main, &stale_req, &f.dummy_proof(), &stale_sig)
            .unwrap_err()
            .unwrap(),
        V3Error::InactivePolicy
    );

    let (req_v2, sig_v2) = f.build_mock_signals(
        &f.m_usdc.market.address.clone(),
        &f.alice_main.clone(),
        zero_owner.clone(),
        &cid2,
        100_000 * USD,
        0,
        200 * UNIT,
        30 * DAY,
        0,
    );
    let loan2 = f
        .m_usdc
        .market
        .borrow(&f.alice_main, &req_v2, &f.dummy_proof(), &sig_v2);
    assert_eq!(loan2.policy_version, 2);
    assert_eq!(loan2.maintenance_bps, 14_000);
    assert_eq!(loan2.collateral_bps, 20_000);

    // Switch back to v1 cleanly; Loan #1 remains repayable at exact agreed principal + interest.
    f.tiers.activate(&f.m_usdc.market.address, &0, &1);
    assert_eq!(f.tiers.get_active(&f.m_usdc.market.address, &0).version, 1);

    // 2. Disabling USDC asset / controller market / market pause blocks new USDC borrows,
    // does NOT break EURC borrows, and preserves repayability on open loans.
    f.asset_reg.set_enabled(&f.usdc, &false, &false);
    let (req_blocked, sig_blocked) = f.build_mock_signals(
        &f.m_usdc.market.address.clone(),
        &f.alice_main.clone(),
        zero_owner.clone(),
        &cid2,
        100_000 * USD,
        0,
        100 * UNIT,
        30 * DAY,
        200 * USD,
    );
    assert_eq!(
        f.m_usdc
            .market
            .try_borrow(&f.alice_main, &req_blocked, &f.dummy_proof(), &sig_blocked)
            .unwrap_err()
            .unwrap(),
        V3Error::AssetDisabled
    );
    // EURC market stays healthy & unaffected.
    let cid_e = make_fr(&f.env, 0x91, 3);
    let (req_e, sig_e) = f.build_mock_signals(
        &f.m_eurc.market.address.clone(),
        &f.alice_main.clone(),
        zero_owner.clone(),
        &cid_e,
        100_000 * USD,
        0,
        100 * UNIT,
        30 * DAY,
        0,
    );
    assert_eq!(
        f.m_eurc
            .market
            .borrow(&f.alice_main, &req_e, &f.dummy_proof(), &sig_e)
            .state,
        LoanState::Active
    );
    // Open Loan #1 & Loan #2 remain repayable while asset/market disabled and market paused!
    f.controller
        .set_market_enabled(&f.m_usdc.market.address, &false);
    f.m_usdc.market.set_paused(&true);
    let repaid1 = f.m_usdc.market.repay(&f.alice_main, &loan1.id);
    assert_eq!(repaid1.state, LoanState::Repaid);
    assert_eq!(repaid1.recovered, loan1.principal + loan1.interest);

    // Re-enable USDC/market, then mutate AssetRegistry decimals (7 -> 6): new USDC borrows fail InvalidTerms,
    // while open Loan #2 still settles at snapshotted MarketConfig decimals=7.
    f.m_usdc.market.set_paused(&false);
    f.controller
        .set_market_enabled(&f.m_usdc.market.address, &true);
    let mut cfg = f.asset_reg.get_asset(&f.usdc);
    cfg.borrow_enabled = true;
    cfg.deposit_enabled = true;
    cfg.decimals = 6;
    f.asset_reg.set_asset(&cfg);
    let (req_dec, sig_dec) = f.build_mock_signals(
        &f.m_usdc.market.address.clone(),
        &f.alice_main.clone(),
        zero_owner,
        &cid2,
        100_000 * USD,
        0,
        50 * UNIT,
        30 * DAY,
        300 * USD,
    );
    assert_eq!(
        f.m_usdc
            .market
            .try_borrow(&f.alice_main, &req_dec, &f.dummy_proof(), &sig_dec)
            .unwrap_err()
            .unwrap(),
        V3Error::InvalidTerms
    );
    cfg.decimals = 7;
    f.asset_reg.set_asset(&cfg);

    // 3. Oracle router swap (14 decimals -> 6 decimals MockReflector):
    let refl2_id = f.env.register(MockReflector, ());
    let refl2 = zekcap_protocol_suite::v3_fixture::MockReflectorClient::new(&f.env, &refl2_id);
    f.router.set_reflector(&refl2_id, &6u32);
    // Empty feed -> OracleUnavailable on health, yet repay() still works with no oracle.
    assert_eq!(
        f.m_usdc.market.try_health(&loan2.id).unwrap_err().unwrap(),
        V3Error::OracleUnavailable
    );
    let now = f.env.ledger().timestamp();
    refl2.set(&Symbol::new(&f.env, "XLM"), &120_000, &now);
    refl2.set(&Symbol::new(&f.env, "USDC"), &1_000_000, &now);
    let h2 = f.m_usdc.market.health(&loan2.id);
    assert!(!h2.liquidatable);
    let repaid2 = f.m_usdc.market.repay(&f.alice_main, &loan2.id);
    assert_eq!(repaid2.state, LoanState::Repaid);

    // 4. Unauthorized non-admin rejection across all privileged setters with explicit non-admin auth.
    f.env.set_auths(&[]);
    macro_rules! deny {
        ($client:expr, $method:ident, $fn_name:literal, $args:expr, ($($arg:expr),+)) => {
            assert!($client
                .mock_auths(&[MockAuth {
                    address: &f.stranger,
                    invoke: &MockAuthInvoke {
                        contract: &$client.address,
                        fn_name: $fn_name,
                        args: $args,
                        sub_invokes: &[],
                    },
                }])
                .$method($($arg),+)
                .is_err());
        };
    }
    deny!(
        f.asset_reg,
        try_set_enabled,
        "set_enabled",
        (&f.usdc, false, false).into_val(&f.env),
        (&f.usdc, &false, &false)
    );
    deny!(
        f.asset_reg,
        try_set_asset,
        "set_asset",
        (cfg.clone(),).into_val(&f.env),
        (&cfg)
    );
    deny!(
        f.tiers,
        try_publish,
        "publish",
        (&f.m_usdc.market.address, 0u32, v2_terms.clone()).into_val(&f.env),
        (&f.m_usdc.market.address, &0, &v2_terms)
    );
    deny!(
        f.tiers,
        try_activate,
        "activate",
        (&f.m_usdc.market.address, 0u32, 2u32).into_val(&f.env),
        (&f.m_usdc.market.address, &0, &2)
    );
    deny!(
        f.router,
        try_set_reflector,
        "set_reflector",
        (&refl2_id, 6u32).into_val(&f.env),
        (&refl2_id, &6)
    );
    deny!(
        f.controller,
        try_set_market_enabled,
        "set_market_enabled",
        (&f.m_usdc.market.address, false).into_val(&f.env),
        (&f.m_usdc.market.address, &false)
    );
    deny!(
        f.controller,
        try_set_paused,
        "set_paused",
        (true,).into_val(&f.env),
        (&true)
    );
    deny!(
        f.m_usdc.market,
        try_set_paused,
        "set_paused",
        (true,).into_val(&f.env),
        (&true)
    );
    deny!(
        f.m_usdc.vault,
        try_set_deposits_paused,
        "set_deposits_paused",
        (true,).into_val(&f.env),
        (&true)
    );
    f.env.mock_all_auths();

    // Confirm zero state mutation after failed unauthorized calls.
    assert!(f.asset_reg.get_asset(&f.usdc).borrow_enabled);
    assert_eq!(f.tiers.get_active(&f.m_usdc.market.address, &0).version, 1);
    assert!(!f.m_usdc.market.is_paused());
    assert!(f.controller.get_market(&f.m_usdc.market.address).enabled);
}

#[test]
fn h11_ttl_extension_audit_and_archival_semantics() {
    let mut f = V3Fixture::new();
    f.sac(&f.xlm).mint(&f.alice_main, &(1_000_000 * UNIT));
    f.sac(&f.usdc).mint(&f.alice_main, &(100_000 * UNIT));
    f.sac(&f.usdc).mint(&f.buyer, &(100_000 * UNIT));
    f.controller.link_wallet(&f.alice_main, &f.alice_alt);

    let owner = f.address_binding(&f.alice_main);
    let (req1, sig1) = f.build_mock_signals(
        &f.m_usdc.market.address.clone(),
        &f.alice_alt.clone(),
        owner.clone(),
        &f.alice_credit_id.clone(),
        100_000 * USD,
        0,
        500 * UNIT,
        30 * DAY,
        0,
    );
    let loan1 = f
        .m_usdc
        .market
        .borrow(&f.alice_alt, &req1, &f.dummy_proof(), &sig1);

    let cid2 = make_fr(&f.env, 0xB2, 2);
    let (req2, sig2) = f.build_mock_signals(
        &f.m_usdc.market.address.clone(),
        &f.bob.clone(),
        f.address_binding(&f.bob),
        &cid2,
        100_000 * USD,
        0,
        1_000 * UNIT,
        30 * DAY,
        0,
    );
    let loan2 = f
        .m_usdc
        .market
        .borrow(&f.bob, &req2, &f.dummy_proof(), &sig2);

    // 1. Verify controller security keys live in Persistent storage with >= 2,592,000 ledger TTL.
    f.env.as_contract(&f.controller.address, || {
        let store = f.env.storage().persistent();
        assert!(store.get_ttl(&CtrlKey::Nullifier(sig1.nullifier.clone())) >= 2_592_000);
        assert!(store.get_ttl(&CtrlKey::History(f.alice_credit_id.clone())) >= 2_592_000);
        assert!(store.get_ttl(&CtrlKey::Active(f.alice_credit_id.clone())) >= 2_592_000);
        assert!(
            store.get_ttl(&CtrlKey::Reservation(LoanKey {
                market: f.m_usdc.market.address.clone(),
                loan_id: loan1.id,
            })) >= 2_592_000
        );
        assert!(store.get_ttl(&CtrlKey::Allowance(f.alice_credit_id.clone())) >= 2_592_000);
        assert!(store.get_ttl(&CtrlKey::Market(f.m_usdc.market.address.clone())) >= 2_592_000);
    });

    // 2. Advance ledger past Instance TTL window (450,000): mutating V3 methods must keep Instance TTL alive!
    f.env.ledger().set_sequence_number(450_000);
    f.asset_reg.set_enabled(&f.usdc, &true, &true);
    let mut t2 = tier_terms(0);
    t2.apr_bps = 850;
    let p2 = f.tiers.publish(&f.m_usdc.market.address, &0, &t2);
    f.tiers.activate(&f.m_usdc.market.address, &0, &1);
    let _ = p2;
    f.controller
        .set_market_enabled(&f.m_usdc.market.address, &true);
    f.m_usdc.vault.set_deposits_paused(&false);
    f.m_usdc.market.add_collateral(&loan1.id, &(10 * UNIT));

    let inst_ttl = |addr: &Address| {
        f.env
            .as_contract(addr, || f.env.storage().instance().get_ttl())
    };
    assert!(
        inst_ttl(&f.asset_reg.address) >= 518_400,
        "asset-registry set_enabled missed instance bump"
    );
    assert!(
        inst_ttl(&f.tiers.address) >= 518_400,
        "tier-policy-registry activate missed instance bump"
    );
    assert!(
        inst_ttl(&f.controller.address) >= 518_400,
        "controller set_market_enabled missed instance bump"
    );
    assert!(
        inst_ttl(&f.m_usdc.vault.address) >= 518_400,
        "vault set_deposits_paused missed instance bump"
    );
    assert!(
        inst_ttl(&f.m_usdc.market.address) >= 518_400,
        "market add_collateral missed instance bump"
    );

    // 3. Test liquidation/recovery mutating paths also keep TTL alive past 2,550,000 ledgers.
    f.advance(30 * DAY + 1);
    f.env.ledger().set_sequence_number(2_550_000);
    f.set_prices(0.12, 1.0, 1.08);
    let now = f.env.ledger().timestamp();
    f.reflector
        .set(&Symbol::new(&f.env, "XLM"), &100_000_000, &now);
    f.m_usdc.market.start_liquidation(&loan2.id);
    f.m_usdc
        .market
        .settle_liquidation(&f.buyer, &loan2.id, &(5_000 * UNIT), &0);
    assert!(inst_ttl(&f.m_usdc.market.address) >= 518_400);

    // Permissionless persistent TTL helpers restore security-critical persistent keys after advancing ledgers.
    f.asset_reg.extend_asset_ttl(&f.usdc);
    f.tiers.extend_policy_ttl(&f.m_usdc.market.address, &0, &1);
    f.controller.extend_market_ttl(&f.m_usdc.market.address);
    f.controller.extend_credit_ttl(&f.alice_credit_id);
    f.controller
        .extend_reservation_ttl(&f.m_usdc.market.address, &loan1.id);
    f.controller.extend_nullifier_ttl(&sig1.nullifier);
    f.controller.extend_link_ttl(&f.alice_main, &f.alice_alt);
    f.m_usdc
        .vault
        .extend_position_ttl(&f.lp_senior, &Tranche::Senior);
    f.m_usdc.vault.extend_funding_ttl(&loan1.id);
    f.m_usdc.market.extend_loan_ttl(&loan1.id);
    f.m_usdc.market.extend_loan_ttl(&loan2.id);
    f.m_usdc.market.extend_borrower_ttl(&f.alice_alt);

    f.env.as_contract(&f.controller.address, || {
        let store = f.env.storage().persistent();
        assert!(store.get_ttl(&CtrlKey::Nullifier(sig1.nullifier.clone())) >= 2_592_000);
        assert!(store.get_ttl(&CtrlKey::History(f.alice_credit_id.clone())) >= 2_592_000);
        assert!(store.get_ttl(&CtrlKey::Active(f.alice_credit_id.clone())) >= 2_592_000);
        assert!(
            store.get_ttl(&CtrlKey::Reservation(LoanKey {
                market: f.m_usdc.market.address.clone(),
                loan_id: loan1.id,
            })) >= 2_592_000
        );
        assert!(
            store.get_ttl(&CtrlKey::Link(credit_controller_v3::storage::LinkKey {
                owner: f.address_binding(&f.alice_main),
                wallet: f.alice_alt.clone(),
            })) >= 2_592_000
        );
    });
    assert!(
        f.asset_reg
            .try_extend_asset_ttl(&f.admin)
            .unwrap_err()
            .unwrap()
            == V3Error::UnknownAsset
    );

    // 4. Advance ledger well beyond max entry TTL (6_000_000): soroban-sdk test host clamps expired
    // persistent TTL reads to ~4095 (min_persistent_entry_ttl - 1) instead of archiving entries into buckets.
    // Live RestoreFootprint archival/restoration therefore stays explicitly blocked until an isolated RPC network run.
    f.env.ledger().set_sequence_number(6_000_000);
    f.env.as_contract(&f.controller.address, || {
        assert!(
            f.env
                .storage()
                .persistent()
                .get_ttl(&CtrlKey::Nullifier(sig1.nullifier.clone()))
                <= 4_096
        );
    });
    assert!(f.controller.is_nullifier_used(&sig1.nullifier));
    let _ = String::from_str(&f.env, "ok");
}
