use soroban_sdk::{contractclient, contracttype, symbol_short, Address, Env, Symbol};

use crate::types::MarketError;

/// SEP-40 asset identifier, as Reflector defines it.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

#[contractclient(name = "ReflectorClient")]
pub trait ReflectorInterface {
    fn lastprice(env: Env, asset: Asset) -> Option<PriceData>;
}

/// Reflector updates every 5 minutes; three missed updates are tolerated.
pub const MAX_PRICE_AGE: u64 = 900;
/// Both quotes must come from the same or neighbouring updates.
pub const MAX_PAIR_SKEW: u64 = 300;

pub struct Prices {
    pub xlm: i128,
    pub debt: i128,
    pub timestamp: u64,
}

fn read(env: &Env, oracle: &Address, feed: Symbol) -> Result<PriceData, MarketError> {
    let quote = ReflectorClient::new(env, oracle)
        .try_lastprice(&Asset::Other(feed))
        .map_err(|_| MarketError::OracleUnavailable)?
        .map_err(|_| MarketError::OracleUnavailable)?
        .ok_or(MarketError::OracleUnavailable)?;
    if quote.price <= 0 {
        return Err(MarketError::OracleUnavailable);
    }
    let now = env.ledger().timestamp();
    if quote.timestamp > now || now - quote.timestamp > MAX_PRICE_AGE {
        return Err(MarketError::OracleStale);
    }
    Ok(quote)
}

/// Fresh XLM and debt-token prices in USD. The debt token is a USD stablecoin stand-in priced
/// through the `USDC` feed; it is never assumed to be worth exactly $1.
pub fn fresh_prices(env: &Env, oracle: &Address) -> Result<Prices, MarketError> {
    let xlm = read(env, oracle, symbol_short!("XLM"))?;
    let debt = read(env, oracle, symbol_short!("USDC"))?;
    if xlm.timestamp.abs_diff(debt.timestamp) > MAX_PAIR_SKEW {
        return Err(MarketError::OracleStale);
    }
    Ok(Prices {
        xlm: xlm.price,
        debt: debt.price,
        timestamp: xlm.timestamp.min(debt.timestamp),
    })
}
