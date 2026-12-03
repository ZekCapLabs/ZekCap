

    /**
 * Struct: MarketInfo
 */
export interface MarketInfo {
  asset: string;
  decimals: number;
  enabled: boolean;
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
 * On-chain repayment record of a credit ID, shared by every V3 market.
 */
export interface CreditHistory {
  active_count: number;
  created_at: bigint;
  default_count: number;
  last_repaid_at: bigint;
  late_count: number;
  lifetime_repaid_usd: bigint;
  liquidation_count: number;
  qualified_principal_usd: bigint;
  qualifying_count: number;
  total_closed: number;
  unresolved_defaults: number;
  version: number;
}

/**
 * Struct: ReservationV3
 */
export interface ReservationV3 {
  asset: string;
  /**
   * USD micros of principal plus interest at origination, rounded up (limit use).
   */
  booked_usd: bigint;
  borrower: string;
  count_eligible: boolean;
  credit_id: Uint8Array;
  due_at: bigint;
  interest: bigint;
  loan_id: bigint;
  market: string;
  opened_at: bigint;
  policy_version: number;
  principal: bigint;
  /**
   * USD micros of principal at origination, rounded down (history use).
   */
  principal_usd_floor: bigint;
  /**
   * Principal loss still owed to the vault after a sale, in debt base units.
   */
  shortfall: bigint;
  status: ReservationStatus;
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
 * Enum: ReservationStatus
 */
export enum ReservationStatus {
  /**
   * Enum Case: Active
   */
  Active = 0,
  /**
   * Enum Case: Repaid
   */
  Repaid = 1,
  /**
   * Enum Case: RepaidLate
   */
  RepaidLate = 2,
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
    
    