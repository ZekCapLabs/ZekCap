//! V3 types shared by the asset registry, oracle router, tier policy registry, controller, vaults
//! and markets (ADR 0005).

use soroban_sdk::{contracterror, contracttype, vec, Address, BytesN, Env, String, Vec};

use crate::signals::{is_canonical_bn254_fr, u64_i128_to_be32, u64_to_be32};

pub const BPS: i128 = 10_000;
pub const YEAR_SECONDS: i128 = 31_536_000;
pub const MONTH_SECONDS: i128 = 2_592_000;
/// 1 USD in micros.
pub const USD: i128 = 1_000_000;
pub const CREDIT_AUTH_V3_N_PUBLIC: u32 = 18;
pub const MAX_ACTIVE_LOANS: u32 = 8;
pub const TIER_COUNT: u32 = 5;

/// Stable V3 error codes, numbered from 40 so they never collide with `ZekCapError` (1..=23) or the
/// XLM slice `MarketError` (30..=32).
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum V3Error {
    Unauthorized = 40,
    NotInitialized = 41,
    AlreadyInitialized = 42,
    InvalidAmount = 43,
    Overflow = 44,
    InvalidProof = 45,
    InvalidEncoding = 46,
    StaleEpoch = 47,
    InactiveRoot = 48,
    InactivePolicy = 49,
    Replay = 50,
    AllowanceExceeded = 51,
    UnknownMarket = 52,
    DuplicateLoan = 53,
    InvalidState = 54,
    Paused = 55,
    UnknownAsset = 56,
    AssetDisabled = 57,
    OracleUnavailable = 58,
    OracleStale = 59,
    OracleSkew = 60,
    QuoteExpired = 61,
    SlippageExceeded = 62,
    StaleHistory = 63,
    TierLocked = 64,
    PastDelinquency = 65,
    OverdueExposure = 66,
    UnresolvedDefault = 67,
    TooManyLoans = 68,
    RiskBoundExceeded = 69,
    InsufficientSeniorLiquidity = 70,
    InsufficientReserve = 71,
    NotLiquidatable = 72,
    CurePeriod = 73,
    WithdrawalIlliquid = 74,
    InvalidTerms = 75,
    WalletNotLinked = 76,
    Insolvent = 77,
    ZeroShares = 78,
    DustBid = 79,
}

#[derive(Clone, Debug, Eq, PartialEq)]
#[contracttype]
pub struct AssetConfig {
    pub token: Address,
    pub symbol: String,
    pub decimals: u32,
    /// Reflector `Asset::Other` symbol of the feed that prices this token.
    pub oracle_symbol: soroban_sdk::Symbol,
    pub max_price_age: u64,
    /// Smallest and largest loan principal in base units.
    pub min_loan: i128,
    pub max_loan: i128,
    pub borrow_enabled: bool,
    pub deposit_enabled: bool,
    /// Project-issued demo token, never redeemable for the asset it imitates.
    pub synthetic: bool,
}

/// A USD price in micros per whole token, with the oracle timestamp.
#[derive(Clone, Debug, Eq, PartialEq)]
#[contracttype]
pub struct UsdPrice {
    pub micros: i128,
    pub timestamp: u64,
}

/// Every term a tier policy fixes. All of them go into the policy hash.
#[derive(Clone, Debug, Eq, PartialEq)]
#[contracttype]
pub struct TierTerms {
    pub collateral_bps: u32,
    pub reserve_bps: u32,
    pub maintenance_bps: u32,
    pub apr_bps: u32,
    pub guarantee_apr_bps: u32,
    /// Underwriting screen, USD micros where money.
    pub min_income: i128,
    pub max_dti_bps: u32,
    pub min_liquid: i128,
    pub min_net_assets: i128,
    pub min_relationship_days: u64,
    pub required_flags: u32,
    pub max_risk_ratio_bps: u32,
    /// 0 turns the ability-to-repay screen off.
    pub haircut_bps: u32,
    pub max_loan_usd: i128,
    pub min_duration: u64,
    pub max_duration: u64,
    /// History needed: volume strictly greater than `min_volume_usd`, count at least `min_count`.
    pub min_volume_usd: i128,
    pub min_count: u32,
    pub history_rule_version: u32,
}

#[derive(Clone, Debug, Eq, PartialEq)]
#[contracttype]
pub struct TierPolicy {
    pub market: Address,
    pub tier_id: u32,
    pub version: u32,
    pub terms: TierTerms,
    pub hash: BytesN<32>,
    pub active: bool,
}

/// On-chain repayment record of a credit ID, shared by every V3 market.
#[derive(Clone, Debug, Eq, PartialEq, Default)]
#[contracttype]
pub struct CreditHistory {
    pub qualified_principal_usd: i128,
    pub qualifying_count: u32,
    pub total_closed: u32,
    pub lifetime_repaid_usd: i128,
    pub late_count: u32,
    pub default_count: u32,
    pub liquidation_count: u32,
    pub active_count: u32,
    pub unresolved_defaults: u32,
    pub version: u32,
    pub created_at: u64,
    pub last_repaid_at: u64,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[contracttype]
#[repr(u32)]
pub enum ReservationStatus {
    Active = 0,
    Repaid = 1,
    RepaidLate = 2,
    Defaulted = 3,
    Liquidated = 4,
}

#[derive(Clone, Debug, Eq, PartialEq)]
#[contracttype]
pub struct ReservationV3 {
    pub market: Address,
    pub loan_id: u64,
    pub credit_id: BytesN<32>,
    pub borrower: Address,
    pub asset: Address,
    pub tier_id: u32,
    pub principal: i128,
    pub interest: i128,
    /// USD micros of principal plus interest at origination, rounded up (limit use).
    pub booked_usd: i128,
    /// USD micros of principal at origination, rounded down (history use).
    pub principal_usd_floor: i128,
    pub opened_at: u64,
    pub due_at: u64,
    pub policy_version: u32,
    pub count_eligible: bool,
    pub status: ReservationStatus,
    /// Principal loss still owed to the vault after a sale, in debt base units.
    pub shortfall: i128,
}

/// What the borrower asks for and the worst terms they accept. Signed through the borrower's
/// authorization of `borrow`, so the market cannot change it.
#[derive(Clone, Debug, Eq, PartialEq)]
#[contracttype]
pub struct BorrowRequest {
    pub tier_id: u32,
    pub principal: i128,
    pub duration: u64,
    pub max_xlm: i128,
    pub max_interest: i128,
    pub max_premium: i128,
    pub min_net: i128,
    pub quote_expiry: u64,
}

/// The 18 public signals of `CreditAuthorizationV3`, in circuit order.
#[derive(Clone, Debug, Eq, PartialEq)]
#[contracttype]
pub struct PublicSignalsV3 {
    pub root: BytesN<32>,
    pub credit_id: BytesN<32>,
    pub owner: BytesN<32>,
    pub allowance_usd: i128,
    pub policy_hash: BytesN<32>,
    pub tier_id: u32,
    pub market_binding: BytesN<32>,
    pub borrower_binding: BytesN<32>,
    pub principal: i128,
    pub request_usd: i128,
    pub prior_risk_usd: i128,
    pub duration: u64,
    pub quote_expiry: u64,
    pub nonce: BytesN<32>,
    pub nullifier: BytesN<32>,
    pub epoch: u64,
    pub domain: BytesN<32>,
    pub history_version: u32,
}

impl PublicSignalsV3 {
    pub fn validate_canonical(&self) -> Result<(), V3Error> {
        for f in [
            &self.root,
            &self.credit_id,
            &self.owner,
            &self.policy_hash,
            &self.market_binding,
            &self.borrower_binding,
            &self.nonce,
            &self.nullifier,
            &self.domain,
        ] {
            if !is_canonical_bn254_fr(f) {
                return Err(V3Error::InvalidEncoding);
            }
        }
        for v in [
            self.allowance_usd,
            self.principal,
            self.request_usd,
            self.prior_risk_usd,
        ] {
            if v < 0 || v > u64::MAX as i128 {
                return Err(V3Error::InvalidEncoding);
            }
        }
        if self.principal == 0 || self.nonce.to_array() == [0u8; 32] {
            return Err(V3Error::InvalidAmount);
        }
        Ok(())
    }

    pub fn to_raw_signals(&self, env: &Env) -> Result<Vec<BytesN<32>>, V3Error> {
        self.validate_canonical()?;
        let num = |v: i128| u64_i128_to_be32(env, v).map_err(|_| V3Error::InvalidEncoding);
        Ok(vec![
            env,
            self.root.clone(),
            self.credit_id.clone(),
            self.owner.clone(),
            num(self.allowance_usd)?,
            self.policy_hash.clone(),
            u64_to_be32(env, self.tier_id as u64),
            self.market_binding.clone(),
            self.borrower_binding.clone(),
            num(self.principal)?,
            num(self.request_usd)?,
            num(self.prior_risk_usd)?,
            u64_to_be32(env, self.duration),
            u64_to_be32(env, self.quote_expiry),
            self.nonce.clone(),
            self.nullifier.clone(),
            u64_to_be32(env, self.epoch),
            self.domain.clone(),
            u64_to_be32(env, self.history_version as u64),
        ])
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[contracttype]
#[repr(u32)]
pub enum Tranche {
    /// Lends the principal, earns loan interest, takes the residual loss.
    Senior = 0,
    /// First-loss cover, earns guarantee premiums.
    Junior = 1,
}

#[derive(Clone, Debug, Eq, PartialEq, Default)]
#[contracttype]
pub struct VaultState {
    pub senior_cash: i128,
    pub senior_receivable: i128,
    pub senior_shares: i128,
    pub junior_cash: i128,
    pub junior_reserved: i128,
    pub junior_shares: i128,
    pub interest_received: i128,
    pub premiums_received: i128,
    pub senior_loss: i128,
    pub junior_loss: i128,
    pub active_loans: u32,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[contracttype]
#[repr(u32)]
pub enum LoanState {
    Active = 0,
    Liquidating = 1,
    Repaid = 2,
    Defaulted = 3,
    Liquidated = 4,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[contracttype]
#[repr(u32)]
pub enum LiquidationTrigger {
    None = 0,
    Overdue = 1,
    Price = 2,
}

#[derive(Clone, Debug, Eq, PartialEq)]
#[contracttype]
pub struct LoanV3 {
    pub id: u64,
    pub credit_id: BytesN<32>,
    pub borrower: Address,
    pub tier_id: u32,
    pub principal: i128,
    pub interest: i128,
    pub premium: i128,
    pub net_received: i128,
    pub reserve: i128,
    pub locked_xlm: i128,
    pub collateral_bps: u32,
    pub maintenance_bps: u32,
    pub origination_debt_price: i128,
    pub origination_xlm_price: i128,
    pub booked_usd: i128,
    pub opened_at: u64,
    pub due_at: u64,
    pub policy_version: u32,
    pub state: LoanState,
    pub trigger: LiquidationTrigger,
    pub liquidation_started_at: u64,
    pub settled_at: u64,
    pub recovered: i128,
    pub senior_loss: i128,
    pub junior_loss: i128,
    pub shortfall: i128,
}

#[derive(Clone, Debug, Eq, PartialEq)]
#[contracttype]
pub struct QuoteV3 {
    pub tier_id: u32,
    pub principal: i128,
    pub duration: u64,
    pub required_xlm: i128,
    pub reserve: i128,
    pub interest: i128,
    pub premium: i128,
    pub net: i128,
    pub total_due: i128,
    pub request_usd: i128,
    pub collateral_bps: u32,
    pub maintenance_bps: u32,
    pub policy_version: u32,
    pub policy_hash: BytesN<32>,
    pub xlm_price: i128,
    pub debt_price: i128,
    pub price_timestamp: u64,
}

#[derive(Clone, Debug, Eq, PartialEq)]
#[contracttype]
pub struct HealthV3 {
    pub collateral_usd: i128,
    pub principal_usd: i128,
    pub total_due_usd: i128,
    pub health_bps: i128,
    pub maintenance_bps: u32,
    pub liquidatable: bool,
    pub overdue: bool,
}

/// What a vault reports back after a sale, for the controller and events.
#[derive(Clone, Debug, Eq, PartialEq)]
#[contracttype]
pub struct SaleOutcome {
    pub recovered_principal: i128,
    pub recovered_interest: i128,
    pub junior_payout: i128,
    pub senior_loss: i128,
    pub surplus: i128,
    /// Principal still owed: senior loss plus junior payout.
    pub shortfall: i128,
}
