use super::*;
use asset_registry::{AssetRegistry, AssetRegistryClient as RegClient};
use soroban_sdk::{
    contract, contractimpl, testutils::Address as _, testutils::Ledger, Map, String,
};
use zekcap_interfaces::v3::ReflectorPriceData;
use zekcap_protocol_types::v3::AssetConfig;

#[contract]
pub struct MockReflector;

#[contractimpl]
impl MockReflector {
    pub fn set(env: Env, feed: Symbol, price: i128, timestamp: u64) {
        let mut m: Map<Symbol, ReflectorPriceData> = env
            .storage()
            .instance()
            .get(&0u32)
            .unwrap_or(Map::new(&env));
        m.set(feed, ReflectorPriceData { price, timestamp });
        env.storage().instance().set(&0u32, &m);
    }
    pub fn lastprice(env: Env, asset: ReflectorAsset) -> Option<ReflectorPriceData> {
        let m: Map<Symbol, ReflectorPriceData> = env.storage().instance().get(&0u32)?;
        match asset {
            ReflectorAsset::Other(s) => m.get(s),
            ReflectorAsset::Stellar(_) => None,
        }
    }
}

struct T {
    env: Env,
    router: OracleRouterClient<'static>,
    mock: MockReflectorClient<'static>,
    xlm: Address,
    usdc: Address,
}

fn setup() -> T {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(1_800_000_000);
    let admin = Address::generate(&env);
    let reg_id = env.register(AssetRegistry, (admin.clone(),));
    let reg = RegClient::new(&env, &reg_id);
    let usdc = Address::generate(&env);
    reg.set_asset(&AssetConfig {
        token: usdc.clone(),
        symbol: String::from_str(&env, "tUSDC"),
        decimals: 7,
        oracle_symbol: Symbol::new(&env, "USDC"),
        max_price_age: 900,
        min_loan: 1,
        max_loan: 1_000_000_000_000,
        borrow_enabled: true,
        deposit_enabled: true,
        synthetic: true,
    });
    let mock_id = env.register(MockReflector, ());
    let xlm = Address::generate(&env);
    let router_id = env.register(
        OracleRouter,
        (
            admin,
            mock_id.clone(),
            14u32,
            reg_id,
            xlm.clone(),
            900u64,
            300u64,
        ),
    );
    T {
        router: OracleRouterClient::new(&env, &router_id),
        mock: MockReflectorClient::new(&env, &mock_id),
        env,
        xlm,
        usdc,
    }
}

#[test]
fn normalizes_14_decimals_to_micros() {
    let t = setup();
    let now = t.env.ledger().timestamp();
    t.mock
        .set(&Symbol::new(&t.env, "XLM"), &11_771_376_255_742, &now);
    t.mock
        .set(&Symbol::new(&t.env, "USDC"), &100_130_596_679_690, &now);
    let (x, d) = t.router.pair(&t.xlm, &t.usdc);
    assert_eq!(x.micros, 117_713);
    assert_eq!(d.micros, 1_001_305);
}

#[test]
fn rejects_stale_future_skewed_missing_and_unknown() {
    let t = setup();
    let now = t.env.ledger().timestamp();
    t.mock.set(
        &Symbol::new(&t.env, "XLM"),
        &11_000_000_000_000,
        &(now - 901),
    );
    assert_eq!(t.router.try_price(&t.xlm), Err(Ok(V3Error::OracleStale)));
    t.mock
        .set(&Symbol::new(&t.env, "XLM"), &11_000_000_000_000, &(now + 1));
    assert_eq!(t.router.try_price(&t.xlm), Err(Ok(V3Error::OracleStale)));
    assert_eq!(
        t.router.try_price(&t.usdc),
        Err(Ok(V3Error::OracleUnavailable))
    );
    t.mock
        .set(&Symbol::new(&t.env, "XLM"), &11_000_000_000_000, &now);
    t.mock.set(
        &Symbol::new(&t.env, "USDC"),
        &100_000_000_000_000,
        &(now - 301),
    );
    assert_eq!(
        t.router.try_pair(&t.xlm, &t.usdc),
        Err(Ok(V3Error::OracleSkew))
    );
    t.mock.set(&Symbol::new(&t.env, "USDC"), &0, &now);
    assert_eq!(
        t.router.try_price(&t.usdc),
        Err(Ok(V3Error::OracleUnavailable))
    );
    assert_eq!(
        t.router.try_price(&Address::generate(&t.env)),
        Err(Ok(V3Error::UnknownAsset))
    );
}

#[test]
fn h04_red_rejects_excessive_reflector_decimals_without_panic() {
    let t = setup();
    let new_refl = Address::generate(&t.env);
    // Setting reflector_decimals = 45 (> 38) currently succeeds and causes 10i128.pow(39) panic inside price().
    assert_eq!(
        t.router.try_set_reflector(&new_refl, &45),
        Err(Ok(V3Error::InvalidEncoding))
    );
}
