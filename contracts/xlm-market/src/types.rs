use soroban_sdk::{contracterror, contracttype, Address, BytesN};
use zekcap_protocol_types::ZekCapError;

/// Codes 1..22 keep the meaning they have in `ZekCapError`; 30.. are specific to this market.
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum MarketError {
    Unauthorized = 1,
    InvalidAmount = 3,
    Overflow = 4,
    InactivePolicy = 9,
    InsufficientLiquidity = 14,
    InvalidState = 15,
    InvalidTerms = 17,
    Paused = 18,
    NotInitialized = 19,
    SlippageExceeded = 21,
    /// The oracle has no price for one of the feeds.
    OracleUnavailable = 30,
    /// A price is older than the allowed age, from the future, or the pair is out of step.
    OracleStale = 31,
    /// The loan is neither overdue nor below its maintenance ratio.
    NotLiquidatable = 32,
}

impl From<ZekCapError> for MarketError {
    fn from(e: ZekCapError) -> Self {
        match e {
            ZekCapError::Unauthorized => MarketError::Unauthorized,
            ZekCapError::InvalidAmount => MarketError::InvalidAmount,
            ZekCapError::InactivePolicy => MarketError::InactivePolicy,
            ZekCapError::InsufficientLiquidity => MarketError::InsufficientLiquidity,
            ZekCapError::InvalidTerms => MarketError::InvalidTerms,
            ZekCapError::Paused => MarketError::Paused,
            ZekCapError::NotInitialized => MarketError::NotInitialized,
            ZekCapError::SlippageExceeded => MarketError::SlippageExceeded,
            ZekCapError::InvalidState => MarketError::InvalidState,
            _ => MarketError::Overflow,
        }
    }
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum XlmLoanStatus {
    Active = 0,
    Repaid = 1,
    /// Overdue and sold.
    Defaulted = 2,
    /// Below maintenance and sold before the due date.
    Liquidated = 3,
}

/// Loan against native XLM. Prices are the oracle quotes used at origination (USD, oracle decimals).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct XlmLoan {
    pub id: u64,
    pub borrower: Address,
    pub credit_id: BytesN<32>,
    pub principal: i128,
    pub interest: i128,
    pub collateral_xlm: i128,
    pub opened_at: u64,
    pub due_at: u64,
    pub policy_version: u32,
    pub collateral_bps: u32,
    pub xlm_price: i128,
    pub debt_price: i128,
    pub status: XlmLoanStatus,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct XlmQuote {
    pub principal: i128,
    pub interest: i128,
    pub collateral_xlm: i128,
    pub collateral_bps: u32,
    pub maintenance_bps: u32,
    pub duration_seconds: u64,
    pub xlm_price: i128,
    pub debt_price: i128,
    pub price_timestamp: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Health {
    /// `floor(collateral value * 10000 / principal value)`, both in the same oracle unit.
    pub ratio_bps: i128,
    pub maintenance_bps: u32,
    pub overdue: bool,
    pub liquidatable: bool,
    pub xlm_price: i128,
    pub debt_price: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct XlmPoolState {
    pub debt_asset: Address,
    pub collateral_asset: Address,
    pub oracle: Address,
    pub available_liquidity: i128,
    pub outstanding_principal: i128,
    pub total_shares: i128,
    pub locked_xlm_total: i128,
    pub maintenance_bps: u32,
    pub paused: bool,
}
