extern crate std;

use credential_registry::{CredentialRegistry, CredentialRegistryClient};
use credit_controller::{CreditController, CreditControllerClient};
use policy_registry::{PolicyRegistry, PolicyRegistryClient};
use soroban_sdk::{
    contract, contractimpl, symbol_short,
    testutils::{Address as _, Ledger},
    token::{StellarAssetClient, TokenClient},
    Address, Env, Symbol,
};
use zekcap_sdk::proof_domain;
use zekcap_test_utils::{
    borrower_contract_address, canonical_addresses, policy_a_v1_terms, vector_borrow_c_3000_a,
    DEMO_EXPIRY_EPOCH, DEMO_LEDGER_TS, DEMO_PASSPHRASE,
};
use zk_verifier::ZkVerifier;

use crate::oracle::{Asset, PriceData};
use crate::{MarketError, XlmLoanStatus, XlmMarket, XlmMarketClient};

/// SEP-40 stand-in with settable prices (14 decimals like Reflector).
#[contract]
pub struct MockOracle;

#[contractimpl]
impl MockOracle {
    pub fn set(env: Env, feed: Symbol, price: i128, timestamp: u64) {
        env.storage()
            .instance()
            .set(&feed, &PriceData { price, timestamp });
    }
    pub fn lastprice(env: Env, asset: Asset) -> Option<PriceData> {
        match asset {
            Asset::Other(feed) => env.storage().instance().get(&feed),
            Asset::Stellar(_) => None,
        }
    }
}

const P14: i128 = 100_000_000_000_000; // $1.00 with 14 decimals
const XLM: i128 = 10_000_000; // 1 XLM in stroops
const TUSDC: i128 = 10_000_000;

struct Fixture {
    env: Env,
    lp: Address,
    borrower: Address,
    market: Address,
    ctrl: Address,
    oracle: Address,
    xlm: Address,
    tusdc: Address,
}

fn price(f: &Fixture, xlm_usd_cents: i128) {
    let now = f.env.ledger().timestamp();
    let o = MockOracleClient::new(&f.env, &f.oracle);
    o.set(&symbol_short!("XLM"), &(P14 * xlm_usd_cents / 100), &now);
    o.set(&symbol_short!("USDC"), &P14, &now);
}

fn setup() -> Fixture {
    let env = Env::default();
    env.ledger().set_timestamp(DEMO_LEDGER_TS);
    env.cost_estimate().budget().reset_unlimited();
    env.mock_all_auths();

    let admin = Address::generate(&env);
    let lp = Address::generate(&env);
    let (issuer, _, controller_id, market_a, _) = canonical_addresses(&env);
    let borrower = borrower_contract_address(&env);

    let xlm = env
        .register_stellar_asset_contract_v2(Address::generate(&env))
        .address();
    let tusdc = env
        .register_stellar_asset_contract_v2(Address::generate(&env))
        .address();
    StellarAssetClient::new(&env, &xlm).mint(&borrower, &(100_000 * XLM));
    StellarAssetClient::new(&env, &tusdc).mint(&lp, &(100_000 * TUSDC));
    StellarAssetClient::new(&env, &tusdc).mint(&borrower, &(1_000 * TUSDC));

    let cred_id = env.register(CredentialRegistry, (admin.clone(),));
    let pol_id = env.register(PolicyRegistry, (admin.clone(),));
    let ver_id = env.register(ZkVerifier, ());
    env.register_at(
        &controller_id,
        CreditController,
        (admin.clone(), cred_id.clone(), pol_id.clone(), ver_id),
    );
    zekcap_test_utils::use_testnet_network_id(&env);
    let ctrl = CreditControllerClient::new(&env, &controller_id);
    assert_eq!(
        ctrl.init_domains(&zekcap_test_utils::demo_passphrase(&env)),
        proof_domain(&env, 1, DEMO_PASSPHRASE, &controller_id)
    );

    let oracle = env.register(MockOracle, ());
    // The proof vectors are bound to market_a, so the XLM market lives at that address.
    env.register_at(
        &market_a,
        XlmMarket,
        (
            admin.clone(),
            controller_id.clone(),
            pol_id.clone(),
            tusdc.clone(),
            xlm.clone(),
            oracle.clone(),
            10_400u32, // Onyx maintenance
        ),
    );

    let (_, sig, _) = vector_borrow_c_3000_a(&env);
    let cred = CredentialRegistryClient::new(&env, &cred_id);
    cred.set_issuer(&issuer, &true);
    cred.publish_root(&issuer, &sig.root, &1, &1000, &DEMO_EXPIRY_EPOCH);
    let pol = PolicyRegistryClient::new(&env, &pol_id);
    pol.publish_policy(&market_a, &policy_a_v1_terms()); // 130%, 5% APR, 90 days
    pol.activate_policy(&market_a, &1);
    ctrl.register_market(&market_a);

    let f = Fixture {
        env,
        lp,
        borrower,
        market: market_a,
        ctrl: controller_id,
        oracle,
        xlm,
        tusdc,
    };
    XlmMarketClient::new(&f.env, &f.market).deposit(&f.lp, &(50_000 * TUSDC), &0);
    price(&f, 25);
    f
}

fn borrow_3000(f: &Fixture) -> crate::XlmLoan {
    let (proof, sig, _) = vector_borrow_c_3000_a(&f.env);
    XlmMarketClient::new(&f.env, &f.market).borrow(
        &f.borrower,
        &(3_000 * TUSDC),
        &(20_000 * XLM),
        &(100 * TUSDC),
        &proof,
        &sig,
    )
}

#[test]
fn borrow_locks_xlm_at_the_oracle_price_and_repay_returns_it() {
    let f = setup();
    let m = XlmMarketClient::new(&f.env, &f.market);
    let xlm = TokenClient::new(&f.env, &f.xlm);
    let tusdc = TokenClient::new(&f.env, &f.tusdc);

    // 3,000 tUSDC at $1 against XLM at $0.25 and 130%: 3,000 * 1.3 / 0.25 = 15,600 XLM
    let q = m.quote(&(3_000 * TUSDC));
    assert_eq!(q.collateral_xlm, 15_600 * XLM);
    let loan = borrow_3000(&f);
    assert_eq!(loan.collateral_xlm, 15_600 * XLM);
    assert_eq!(loan.interest, q.interest);
    assert_eq!(xlm.balance(&f.market), 15_600 * XLM);
    assert_eq!(xlm.balance(&f.borrower), (100_000 - 15_600) * XLM);
    assert_eq!(tusdc.balance(&f.borrower), 4_000 * TUSDC);
    let ctrl = CreditControllerClient::new(&f.env, &f.ctrl);
    assert_eq!(ctrl.get_exposure(&loan.credit_id), 3_000 * TUSDC);

    // Repayment needs no price: even a stale oracle does not block it
    f.env.ledger().set_timestamp(DEMO_LEDGER_TS + 86_400);
    let repaid = m.repay(&f.borrower, &loan.id);
    assert_eq!(repaid.status, XlmLoanStatus::Repaid);
    assert_eq!(xlm.balance(&f.borrower), 100_000 * XLM);
    assert_eq!(tusdc.balance(&f.borrower), 1_000 * TUSDC - loan.interest);
    assert_eq!(ctrl.get_exposure(&loan.credit_id), 0);
    let pool = m.get_pool();
    assert_eq!(pool.locked_xlm_total, 0);
    assert_eq!(pool.available_liquidity, 50_000 * TUSDC + loan.interest);
}

#[test]
fn stale_missing_or_mismatched_prices_block_new_loans() {
    let f = setup();
    let m = XlmMarketClient::new(&f.env, &f.market);
    let (proof, sig, _) = vector_borrow_c_3000_a(&f.env);
    let o = MockOracleClient::new(&f.env, &f.oracle);
    let now = f.env.ledger().timestamp();

    o.set(&symbol_short!("XLM"), &(P14 / 4), &(now - 901));
    assert_eq!(
        m.try_quote(&(3_000 * TUSDC)),
        Err(Ok(MarketError::OracleStale))
    );
    o.set(&symbol_short!("XLM"), &(P14 / 4), &(now + 1));
    assert_eq!(
        m.try_quote(&(3_000 * TUSDC)),
        Err(Ok(MarketError::OracleStale))
    );
    o.set(&symbol_short!("XLM"), &(P14 / 4), &(now - 600));
    o.set(&symbol_short!("USDC"), &P14, &now);
    assert_eq!(
        m.try_quote(&(3_000 * TUSDC)),
        Err(Ok(MarketError::OracleStale))
    );
    o.set(&symbol_short!("XLM"), &0, &now);
    assert_eq!(
        m.try_borrow(
            &f.borrower,
            &(3_000 * TUSDC),
            &(20_000 * XLM),
            &(100 * TUSDC),
            &proof,
            &sig
        ),
        Err(Ok(MarketError::OracleUnavailable))
    );
    // Nothing was reserved by the failed attempt
    assert_eq!(
        CreditControllerClient::new(&f.env, &f.ctrl).get_exposure(&sig.credit_id),
        0
    );
}

#[test]
fn collateral_is_bounded_by_the_borrowers_signed_limit() {
    let f = setup();
    let m = XlmMarketClient::new(&f.env, &f.market);
    let (proof, sig, _) = vector_borrow_c_3000_a(&f.env);
    // XLM fell to $0.20 after the quote: 19,500 XLM needed, borrower signed for at most 16,000
    price(&f, 20);
    assert_eq!(
        m.try_borrow(
            &f.borrower,
            &(3_000 * TUSDC),
            &(16_000 * XLM),
            &(100 * TUSDC),
            &proof,
            &sig
        ),
        Err(Ok(MarketError::SlippageExceeded))
    );
}

#[test]
fn price_drop_below_maintenance_allows_liquidation_and_books_the_shortfall() {
    let f = setup();
    let m = XlmMarketClient::new(&f.env, &f.market);
    let loan = borrow_3000(&f);
    let buyer = Address::generate(&f.env);
    StellarAssetClient::new(&f.env, &f.tusdc).mint(&buyer, &(10_000 * TUSDC));

    // $0.20: 15,600 * 0.20 / 3,000 = 104.00%, exactly at maintenance: not liquidatable
    price(&f, 20);
    assert_eq!(m.health(&loan.id).ratio_bps, 10_400);
    assert_eq!(
        m.try_liquidate(&buyer, &loan.id, &(10_000 * TUSDC)),
        Err(Ok(MarketError::NotLiquidatable))
    );

    // $0.19: 98.80%. Bid = 15,600 * 0.19 * 0.95 = 2,815.8 tUSDC, 184.2 short of principal
    price(&f, 19);
    assert!(m.health(&loan.id).liquidatable);
    assert_eq!(
        m.try_liquidate(&buyer, &loan.id, &(2_000 * TUSDC)),
        Err(Ok(MarketError::SlippageExceeded))
    );
    let sold = m.liquidate(&buyer, &loan.id, &(3_000 * TUSDC));
    assert_eq!(sold.status, XlmLoanStatus::Liquidated);
    let bid = 28_158_000_000_i128;
    assert_eq!(
        TokenClient::new(&f.env, &f.xlm).balance(&buyer),
        15_600 * XLM
    );
    assert_eq!(
        TokenClient::new(&f.env, &f.tusdc).balance(&buyer),
        10_000 * TUSDC - bid
    );
    let pool = m.get_pool();
    assert_eq!(pool.outstanding_principal, 0);
    assert_eq!(pool.locked_xlm_total, 0);
    assert_eq!(pool.available_liquidity, 47_000 * TUSDC + bid);

    // A principal loss is a default: exposure released, credit frozen
    let ctrl = CreditControllerClient::new(&f.env, &f.ctrl);
    assert_eq!(ctrl.get_exposure(&loan.credit_id), 0);
    assert_eq!(
        m.try_liquidate(&buyer, &loan.id, &(3_000 * TUSDC)),
        Err(Ok(MarketError::InvalidState))
    );
}

#[test]
fn overdue_loan_is_sold_and_the_surplus_goes_to_the_borrower() {
    let f = setup();
    let m = XlmMarketClient::new(&f.env, &f.market);
    let loan = borrow_3000(&f);
    let buyer = Address::generate(&f.env);
    StellarAssetClient::new(&f.env, &f.tusdc).mint(&buyer, &(10_000 * TUSDC));
    let tusdc = TokenClient::new(&f.env, &f.tusdc);
    let before = tusdc.balance(&f.borrower);

    // Repaying exactly at the due time is still on time; one second later anyone may sell
    f.env.ledger().set_timestamp(loan.due_at);
    price(&f, 25);
    assert_eq!(
        m.try_liquidate(&buyer, &loan.id, &(10_000 * TUSDC)),
        Err(Ok(MarketError::NotLiquidatable))
    );
    f.env.ledger().set_timestamp(loan.due_at + 1);
    price(&f, 25);
    let sold = m.liquidate(&buyer, &loan.id, &(10_000 * TUSDC));
    assert_eq!(sold.status, XlmLoanStatus::Defaulted);

    // Bid = 15,600 * 0.25 * 0.95 = 3,705; pool takes principal + interest, borrower the rest
    let bid = 3_705 * TUSDC;
    let debt = loan.principal + loan.interest;
    assert_eq!(tusdc.balance(&f.borrower), before + bid - debt);
    assert_eq!(m.get_pool().available_liquidity, 47_000 * TUSDC + debt);
}

#[test]
fn added_collateral_restores_health() {
    let f = setup();
    let m = XlmMarketClient::new(&f.env, &f.market);
    let loan = borrow_3000(&f);
    price(&f, 19);
    assert!(m.health(&loan.id).liquidatable);
    let topped = m.add_collateral(&f.borrower, &loan.id, &(2_000 * XLM));
    assert_eq!(topped.collateral_xlm, 17_600 * XLM);
    // 17,600 * 0.19 / 3,000 = 111.46%
    let h = m.health(&loan.id);
    assert_eq!(h.ratio_bps, 11_146);
    assert!(!h.liquidatable);
    assert_eq!(m.get_pool().locked_xlm_total, 17_600 * XLM);
}

#[test]
fn lp_cannot_withdraw_lent_principal() {
    let f = setup();
    let m = XlmMarketClient::new(&f.env, &f.market);
    borrow_3000(&f);
    let shares = m.get_shares(&f.lp);
    assert!(m.try_withdraw(&f.lp, &shares, &0).is_err());
    assert_eq!(m.withdraw(&f.lp, &(47_000 * TUSDC), &0), 47_000 * TUSDC);
}
