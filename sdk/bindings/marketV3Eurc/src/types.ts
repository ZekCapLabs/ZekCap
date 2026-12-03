

    /**
 * Struct: MarketConfig
 */
export interface MarketConfig {
  admin: string;
  controller: string;
  cure_seconds: bigint;
  debt: string;
  debt_decimals: number;
  discount_bps: number;
  oracle_router: string;
  tier_registry: string;
  vault: string;
  xlm: string;
}

/**
 * Principal still owed after a sale. Kept apart from the loan record, which never changes once
 * terminal (spec 9).
 */
export interface RecoveryClaim {
  loan_id: bigint;
  owed: bigint;
  paid: bigint;
}

/**
 * Struct: LoanV3
 */
export interface LoanV3 {
  booked_usd: bigint;
  borrower: string;
  collateral_bps: number;
  credit_id: Uint8Array;
  due_at: bigint;
  id: bigint;
  interest: bigint;
  junior_loss: bigint;
  liquidation_started_at: bigint;
  locked_xlm: bigint;
  maintenance_bps: number;
  net_received: bigint;
  opened_at: bigint;
  origination_debt_price: bigint;
  origination_xlm_price: bigint;
  policy_version: number;
  premium: bigint;
  principal: bigint;
  recovered: bigint;
  reserve: bigint;
  senior_loss: bigint;
  settled_at: bigint;
  shortfall: bigint;
  state: LoanState;
  tier_id: number;
  trigger: LiquidationTrigger;
}

/**
 * Struct: QuoteV3
 */
export interface QuoteV3 {
  collateral_bps: number;
  debt_price: bigint;
  duration: bigint;
  interest: bigint;
  maintenance_bps: number;
  net: bigint;
  policy_hash: Uint8Array;
  policy_version: number;
  premium: bigint;
  price_timestamp: bigint;
  principal: bigint;
  request_usd: bigint;
  required_xlm: bigint;
  reserve: bigint;
  tier_id: number;
  total_due: bigint;
  xlm_price: bigint;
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
 * Struct: HealthV3
 */
export interface HealthV3 {
  collateral_usd: bigint;
  health_bps: bigint;
  liquidatable: boolean;
  maintenance_bps: number;
  overdue: boolean;
  principal_usd: bigint;
  total_due_usd: bigint;
}

/**
 * Enum: LoanState
 */
export enum LoanState {
  /**
   * Enum Case: Active
   */
  Active = 0,
  /**
   * Enum Case: Liquidating
   */
  Liquidating = 1,
  /**
   * Enum Case: Repaid
   */
  Repaid = 2,
  /**
   * Enum Case: Defaulted
   */
  Defaulted = 3,
  /**
   * Enum Case: Liquidated
   */
  Liquidated = 4
}

/**
 * What the borrower asks for and the worst terms they accept. Signed through the borrower's
 * authorization of `borrow`, so the market cannot change it.
 */
export interface BorrowRequest {
  duration: bigint;
  max_interest: bigint;
  max_premium: bigint;
  max_xlm: bigint;
  min_net: bigint;
  principal: bigint;
  quote_expiry: bigint;
  tier_id: number;
}

/**
 * The 18 public signals of `CreditAuthorizationV3`, in circuit order.
 */
export interface PublicSignalsV3 {
  allowance_usd: bigint;
  borrower_binding: Uint8Array;
  credit_id: Uint8Array;
  domain: Uint8Array;
  duration: bigint;
  epoch: bigint;
  history_version: number;
  market_binding: Uint8Array;
  nonce: Uint8Array;
  nullifier: Uint8Array;
  owner: Uint8Array;
  policy_hash: Uint8Array;
  principal: bigint;
  prior_risk_usd: bigint;
  quote_expiry: bigint;
  request_usd: bigint;
  root: Uint8Array;
  tier_id: number;
}

/**
 * Enum: LiquidationTrigger
 */
export enum LiquidationTrigger {
  /**
   * Enum Case: None
   */
  None = 0,
  /**
   * Enum Case: Overdue
   */
  Overdue = 1,
  /**
   * Enum Case: Price
   */
  Price = 2
}

/**
 * Groth16 proof over BN254 in Soroban uncompressed big-endian layout:
 * - `a`: G1 `be32(X) || be32(Y)` (64 bytes)
 * - `b`: G2 `be32(X_c1) || be32(X_c0) || be32(Y_c1) || be32(Y_c0)` (128 bytes, imaginary first)
 * - `c`: G1 `be32(X) || be32(Y)` (64 bytes)
 */
export interface Groth16Proof {
  a: Uint8Array;
  b: Uint8Array;
  c: Uint8Array;
}
    
    