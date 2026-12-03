

    /**
 * Stable V3 error codes, numbered from 40 so they never collide with `ZekCapError` (1..=23) or the
 * XLM slice `MarketError` (30..=32).
 */
export const V3Error = {
  40 : { message: "Unauthorized" },
  41 : { message: "NotInitialized" },
  42 : { message: "AlreadyInitialized" },
  43 : { message: "InvalidAmount" },
  44 : { message: "Overflow" },
  45 : { message: "InvalidProof" },
  46 : { message: "InvalidEncoding" },
  47 : { message: "StaleEpoch" },
  48 : { message: "InactiveRoot" },
  49 : { message: "InactivePolicy" },
  50 : { message: "Replay" },
  51 : { message: "AllowanceExceeded" },
  52 : { message: "UnknownMarket" },
  53 : { message: "DuplicateLoan" },
  54 : { message: "InvalidState" },
  55 : { message: "Paused" },
  56 : { message: "UnknownAsset" },
  57 : { message: "AssetDisabled" },
  58 : { message: "OracleUnavailable" },
  59 : { message: "OracleStale" },
  60 : { message: "OracleSkew" },
  61 : { message: "QuoteExpired" },
  62 : { message: "SlippageExceeded" },
  63 : { message: "StaleHistory" },
  64 : { message: "TierLocked" },
  65 : { message: "PastDelinquency" },
  66 : { message: "OverdueExposure" },
  67 : { message: "UnresolvedDefault" },
  68 : { message: "TooManyLoans" },
  69 : { message: "RiskBoundExceeded" },
  70 : { message: "InsufficientSeniorLiquidity" },
  71 : { message: "InsufficientReserve" },
  72 : { message: "NotLiquidatable" },
  73 : { message: "CurePeriod" },
  74 : { message: "WithdrawalIlliquid" },
  75 : { message: "InvalidTerms" },
  76 : { message: "WalletNotLinked" },
  77 : { message: "Insolvent" },
  78 : { message: "ZeroShares" },
  79 : { message: "DustBid" }
}

export interface V3Error {
  message: string;
}

/**
 * Every term a tier policy fixes. All of them go into the policy hash.
 */
export interface TierTerms {
  apr_bps: number;
  collateral_bps: number;
  guarantee_apr_bps: number;
  /**
   * 0 turns the ability-to-repay screen off.
   */
  haircut_bps: number;
  history_rule_version: number;
  maintenance_bps: number;
  max_dti_bps: number;
  max_duration: bigint;
  max_loan_usd: bigint;
  max_risk_ratio_bps: number;
  min_count: number;
  min_duration: bigint;
  /**
   * Underwriting screen, USD micros where money.
   */
  min_income: bigint;
  min_liquid: bigint;
  min_net_assets: bigint;
  min_relationship_days: bigint;
  /**
   * History needed: volume strictly greater than `min_volume_usd`, count at least `min_count`.
   */
  min_volume_usd: bigint;
  required_flags: number;
  reserve_bps: number;
}

/**
 * Struct: TierPolicy
 */
export interface TierPolicy {
  active: boolean;
  hash: Uint8Array;
  market: string;
  terms: TierTerms;
  tier_id: number;
  version: number;
}
    
    