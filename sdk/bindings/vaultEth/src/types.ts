

    /**
 * Struct: Funding
 */
export interface Funding {
  loan_id: bigint;
  owed_junior: bigint;
  /**
   * Uncompensated principal after a sale, senior part first.
   */
  owed_senior: bigint;
  premium: bigint;
  principal: bigint;
  reserve: bigint;
  status: FundingStatus;
}

/**
 * Enum: FundingStatus
 */
export enum FundingStatus {
  /**
   * Enum Case: Active
   */
  Active = 0,
  /**
   * Enum Case: Repaid
   */
  Repaid = 1,
  /**
   * Enum Case: Sold
   */
  Sold = 2,
  /**
   * Enum Case: Recovered
   */
  Recovered = 3
}

/**
 * Enum: Tranche
 */
export enum Tranche {
  /**
   * Lends the principal, earns loan interest, takes the residual loss.
   */
  Senior = 0,
  /**
   * First-loss cover, earns guarantee premiums.
   */
  Junior = 1
}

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
 * Struct: VaultState
 */
export interface VaultState {
  active_loans: number;
  interest_received: bigint;
  junior_cash: bigint;
  junior_loss: bigint;
  junior_reserved: bigint;
  junior_shares: bigint;
  premiums_received: bigint;
  senior_cash: bigint;
  senior_loss: bigint;
  senior_receivable: bigint;
  senior_shares: bigint;
}

/**
 * What a vault reports back after a sale, for the controller and events.
 */
export interface SaleOutcome {
  junior_payout: bigint;
  recovered_interest: bigint;
  recovered_principal: bigint;
  senior_loss: bigint;
  /**
   * Principal still owed: senior loss plus junior payout.
   */
  shortfall: bigint;
  surplus: bigint;
}
    
    