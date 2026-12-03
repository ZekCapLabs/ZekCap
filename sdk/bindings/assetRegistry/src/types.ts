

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
 * Struct: AssetConfig
 */
export interface AssetConfig {
  borrow_enabled: boolean;
  decimals: number;
  deposit_enabled: boolean;
  max_loan: bigint;
  max_price_age: bigint;
  /**
   * Smallest and largest loan principal in base units.
   */
  min_loan: bigint;
  /**
   * Reflector `Asset::Other` symbol of the feed that prices this token.
   */
  oracle_symbol: string;
  symbol: string;
  /**
   * Project-issued demo token, never redeemable for the asset it imitates.
   */
  synthetic: boolean;
  token: string;
}
    
    