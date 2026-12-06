use super::*;
use soroban_sdk::testutils::{Address as _, MockAuth, MockAuthInvoke};
use soroban_sdk::{token::StellarAssetClient, IntoVal};

const U: i128 = 10_000_000; // 7 decimals

struct T {
    env: Env,
    vault: LendingVaultClient<'static>,
    vault_id: Address,
    tok: token::Client<'static>,
    sac: StellarAssetClient<'static>,
    market: Address,
}

fn setup() -> T {
    let env = Env::default();
    // The vault is the root here; in production the payer authorizes the market call above it.
    env.mock_all_auths_allowing_non_root_auth();
    let admin = Address::generate(&env);
    let issuer = Address::generate(&env);
    let asset = env.register_stellar_asset_contract_v2(issuer).address();
    let vault_id = env.register(LendingVault, (admin, asset.clone()));
    let vault = LendingVaultClient::new(&env, &vault_id);
    let market = Address::generate(&env);
    vault.set_market(&market);
    T {
        tok: token::Client::new(&env, &asset),
        sac: StellarAssetClient::new(&env, &asset),
        env,
        vault,
        vault_id,
        market,
    }
}

fn funded(t: &T, senior: i128, junior: i128) -> (Address, Address) {
    let lp = Address::generate(&t.env);
    let cover = Address::generate(&t.env);
    t.sac.mint(&lp, &senior);
    t.sac.mint(&cover, &junior);
    t.vault.deposit(&lp, &Tranche::Senior, &senior, &0);
    if junior > 0 {
        t.vault.deposit(&cover, &Tranche::Junior, &junior, &0);
    }
    (lp, cover)
}

#[test]
fn emerald_funding_withholds_premium_and_reserves_junior() {
    let t = setup();
    funded(&t, 10_000 * U, 1_000 * U);
    let b = Address::generate(&t.env);
    t.vault
        .fund_loan(&1, &b, &(5_000 * U), &(500 * U), &(15 * U));
    assert_eq!(t.tok.balance(&b), 4_985 * U);
    let s = t.vault.get_state();
    assert_eq!(s.senior_cash, 5_000 * U);
    assert_eq!(s.senior_receivable, 5_000 * U);
    assert_eq!(s.junior_reserved, 500 * U);
    assert_eq!(s.junior_cash, 1_015 * U);
    assert_eq!(t.tok.balance(&t.vault_id), s.senior_cash + s.junior_cash);
    assert_eq!(
        t.vault.try_fund_loan(&1, &b, &U, &0, &0),
        Err(Ok(V3Error::DuplicateLoan))
    );
    // 515 free junior left: a 600 reserve is refused even though the premium just arrived.
    assert_eq!(
        t.vault
            .try_fund_loan(&2, &b, &(2_000 * U), &(600 * U), &(10 * U)),
        Err(Ok(V3Error::InsufficientReserve))
    );
}

#[test]
fn repayment_pays_senior_and_releases_reserve() {
    let t = setup();
    funded(&t, 10_000 * U, 1_000 * U);
    let b = Address::generate(&t.env);
    t.vault
        .fund_loan(&1, &b, &(5_000 * U), &(500 * U), &(15 * U));
    t.sac.mint(&b, &(200 * U));
    t.vault.receive_repayment(&1, &b, &(5_000 * U), &(136 * U));
    let s = t.vault.get_state();
    assert_eq!(s.senior_cash, 10_136 * U);
    assert_eq!(s.senior_receivable, 0);
    assert_eq!(s.junior_reserved, 0);
    assert_eq!(s.interest_received, 136 * U);
    assert_eq!(
        t.vault.try_receive_repayment(&1, &b, &(5_000 * U), &0),
        Err(Ok(V3Error::InvalidState))
    );
}

fn sale(bid: i128, interest: i128) -> (SaleOutcome, VaultState, i128) {
    let t = setup();
    funded(&t, 10_000 * U, 1_000 * U);
    let b = Address::generate(&t.env);
    t.vault.fund_loan(&1, &b, &(5_000 * U), &(500 * U), &0);
    let before = t.tok.balance(&b);
    let buyer = Address::generate(&t.env);
    t.sac.mint(&buyer, &bid);
    let out = t
        .vault
        .settle_sale(&1, &buyer, &bid, &(5_000 * U), &interest, &b);
    (out, t.vault.get_state(), t.tok.balance(&b) - before)
}

#[test]
fn spec_waterfall_examples() {
    // 4,400 recovered: junior pays 500, senior loses 100, 600 still owed.
    let (o, s, _) = sale(4_400 * U, 80 * U);
    assert_eq!(
        (o.junior_payout, o.senior_loss, o.shortfall),
        (500 * U, 100 * U, 600 * U)
    );
    assert_eq!(s.junior_cash, 500 * U);
    assert_eq!(s.junior_reserved, 0);
    assert_eq!(s.senior_cash, 9_900 * U);
    // 4,900 recovered: junior pays 100 and 400 of the reserve is released.
    let (o, s, _) = sale(4_900 * U, 80 * U);
    assert_eq!((o.junior_payout, o.senior_loss), (100 * U, 0));
    assert_eq!(s.junior_cash, 900 * U);
    assert_eq!(s.junior_reserved, 0);
    // 5,100 with 80 interest due: senior earns 80, the borrower gets 20.
    let (o, s, surplus) = sale(5_100 * U, 80 * U);
    assert_eq!(
        (o.recovered_interest, o.surplus, o.junior_payout),
        (80 * U, 20 * U, 0)
    );
    assert_eq!(surplus, 20 * U);
    assert_eq!(s.senior_cash, 10_080 * U);
}

#[test]
fn reserved_junior_cash_cannot_be_redeemed() {
    let t = setup();
    let (_, cover) = funded(&t, 10_000 * U, 1_000 * U);
    let b = Address::generate(&t.env);
    t.vault.fund_loan(&1, &b, &(5_000 * U), &(500 * U), &0);
    let shares = t.vault.get_position(&cover, &Tranche::Junior);
    assert_eq!(
        t.vault.try_redeem(&cover, &Tranche::Junior, &shares, &0),
        Err(Ok(V3Error::WithdrawalIlliquid))
    );
    let half = shares / 2;
    assert_eq!(t.vault.redeem(&cover, &Tranche::Junior, &half, &0), 500 * U);
}

#[test]
fn senior_cannot_withdraw_lent_principal() {
    let t = setup();
    let (lp, _) = funded(&t, 10_000 * U, 0);
    let b = Address::generate(&t.env);
    t.vault.fund_loan(&1, &b, &(6_000 * U), &0, &0);
    let shares = t.vault.get_position(&lp, &Tranche::Senior);
    assert_eq!(
        t.vault.try_redeem(&lp, &Tranche::Senior, &shares, &0),
        Err(Ok(V3Error::WithdrawalIlliquid))
    );
}

#[test]
fn donations_are_quarantined_not_priced() {
    let t = setup();
    funded(&t, 1_000 * U, 0);
    t.sac.mint(&t.vault_id, &(500 * U));
    assert_eq!(t.vault.quarantined(), 500 * U);
    assert_eq!(
        t.vault.preview_deposit(&Tranche::Senior, &(1_000 * U)),
        1_000 * U
    );
}

#[test]
fn recovery_pays_senior_residual_first() {
    let t = setup();
    funded(&t, 10_000 * U, 1_000 * U);
    let b = Address::generate(&t.env);
    t.vault.fund_loan(&1, &b, &(5_000 * U), &(500 * U), &0);
    let buyer = Address::generate(&t.env);
    t.sac.mint(&buyer, &(4_400 * U));
    t.vault
        .settle_sale(&1, &buyer, &(4_400 * U), &(5_000 * U), &0, &b);
    t.sac.mint(&b, &(600 * U));
    assert_eq!(t.vault.receive_recovery(&1, &b, &(150 * U)), 450 * U);
    let s = t.vault.get_state();
    assert_eq!(s.senior_loss, 0);
    assert_eq!(s.junior_loss, 450 * U);
    assert_eq!(t.vault.receive_recovery(&1, &b, &(450 * U)), 0);
    assert_eq!(
        t.vault.try_receive_recovery(&1, &b, &U),
        Err(Ok(V3Error::InvalidAmount))
    );
}

#[test]
fn only_the_bound_market_can_fund() {
    let t = setup();
    funded(&t, 1_000 * U, 0);
    let b = Address::generate(&t.env);
    let stranger = Address::generate(&t.env);
    t.env.set_auths(&[]);
    let r = t
        .vault
        .mock_auths(&[MockAuth {
            address: &stranger,
            invoke: &MockAuthInvoke {
                contract: &t.vault_id,
                fn_name: "fund_loan",
                args: (1u64, b.clone(), 10 * U, 0i128, 0i128).into_val(&t.env),
                sub_invokes: &[],
            },
        }])
        .try_fund_loan(&1, &b, &(10 * U), &0, &0);
    assert!(r.is_err());
    let ok = t
        .vault
        .mock_auths(&[MockAuth {
            address: &t.market,
            invoke: &MockAuthInvoke {
                contract: &t.vault_id,
                fn_name: "fund_loan",
                args: (1u64, b.clone(), 10 * U, 0i128, 0i128).into_val(&t.env),
                sub_invokes: &[],
            },
        }])
        .try_fund_loan(&1, &b, &(10 * U), &0, &0);
    assert!(ok.is_ok());
    t.env.mock_all_auths();
    assert_eq!(
        t.vault.try_set_market(&stranger),
        Err(Ok(V3Error::AlreadyInitialized))
    );
}

#[test]
fn full_redemption_after_loss_succeeds_fairly_and_does_not_brick_vault() {
    let t = setup();
    let (_, cover) = funded(&t, 10_000 * U, 1_000 * U);
    let b = Address::generate(&t.env);
    t.vault.fund_loan(&1, &b, &(5_000 * U), &(500 * U), &0);
    let buyer = Address::generate(&t.env);
    t.sac.mint(&buyer, &(4_500 * U));
    // Junior loses 500 * U -> nav = 500 * U < supply = 1,000 * U
    t.vault
        .settle_sale(&1, &buyer, &(4_500 * U), &(5_000 * U), &0, &b);

    let held = t.vault.get_position(&cover, &Tranche::Junior);
    let withdrawn = t.vault.redeem(&cover, &Tranche::Junior, &held, &0);
    assert_eq!(withdrawn, 500 * U);
    let s = t.vault.get_state();
    assert_eq!((s.junior_shares, s.junior_cash), (0, 0));

    let cover2 = Address::generate(&t.env);
    t.sac.mint(&cover2, &(500 * U));
    assert!(t
        .vault
        .try_deposit(&cover2, &Tranche::Junior, &(500 * U), &0)
        .is_ok());
}

#[test]
fn h11_persistent_position_and_funding_ttls_extend_properly() {
    use soroban_sdk::testutils::{
        storage::{Instance as _, Persistent as _},
        Ledger,
    };
    let t = setup();
    t.env.ledger().set_sequence_number(100);
    let lp = Address::generate(&t.env);
    let b = Address::generate(&t.env);
    t.sac.mint(&lp, &(100 * U));
    t.vault.deposit(&lp, &Tranche::Senior, &(50 * U), &0);
    t.vault.deposit(&lp, &Tranche::Junior, &(20 * U), &0);
    t.vault.fund_loan(&1, &b, &(10 * U), &(3 * U), &(U / 2));

    t.env.ledger().set_sequence_number(2_550_000);
    t.vault.extend_position_ttl(&lp, &Tranche::Senior);
    t.vault.extend_position_ttl(&lp, &Tranche::Junior);
    t.vault.extend_funding_ttl(&1);

    t.env.as_contract(&t.vault_id, || {
        let store = t.env.storage().persistent();
        assert!(
            store.get_ttl(&Key::Position(PositionKey {
                owner: lp.clone(),
                tranche: Tranche::Senior,
            })) >= PERSISTENT_EXTEND_TO
        );
        assert!(
            store.get_ttl(&Key::Position(PositionKey {
                owner: lp,
                tranche: Tranche::Junior,
            })) >= PERSISTENT_EXTEND_TO
        );
        assert!(store.get_ttl(&Key::Funding(1)) >= PERSISTENT_EXTEND_TO);
        assert!(t.env.storage().instance().get_ttl() >= INSTANCE_EXTEND_TO);
    });
}
