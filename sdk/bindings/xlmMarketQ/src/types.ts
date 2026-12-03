

    /**
 * Struct: Health
 */
export interface Health {
  debt_price: bigint;
  liquidatable: boolean;
  maintenance_bps: number;
  overdue: boolean;
  /**
   * `floor(collateral value * 10000 / principal value)`, both in the same oracle unit.
   */
  ratio_bps: bigint;
  xlm_price: bigint;
}

/**
 * Loan against native XLM. Prices are the oracle quotes used at origination (USD, oracle decimals).
 */
export interface XlmLoan {
  borrower: string;
  collateral_bps: number;
  collateral_xlm: bigint;
  credit_id: Uint8Array;
  debt_price: bigint;
  due_at: bigint;
  id: bigint;
  interest: bigint;
  opened_at: bigint;
  policy_version: number;
  principal: bigint;
  status: XlmLoanStatus;
  xlm_price: bigint;
}

/**
 * Struct: XlmQuote
 */
export interface XlmQuote {
  collateral_bps: number;
  collateral_xlm: bigint;
  debt_price: bigint;
  duration_seconds: bigint;
  interest: bigint;
  maintenance_bps: number;
  price_timestamp: bigint;
  principal: bigint;
  xlm_price: bigint;
}

/**
 * Codes 1..22 keep the meaning they have in `ZekCapError`; 30.. are specific to this market.
 */
export const MarketError = {
  1 : { message: "Unauthorized" },
  3 : { message: "InvalidAmount" },
  4 : { message: "Overflow" },
  9 : { message: "InactivePolicy" },
  14 : { message: "InsufficientLiquidity" },
  15 : { message: "InvalidState" },
  17 : { message: "InvalidTerms" },
  18 : { message: "Paused" },
  19 : { message: "NotInitialized" },
  21 : { message: "SlippageExceeded" },
  /**
   * The oracle has no price for one of the feeds.
   */
  30 : { message: "OracleUnavailable" },
  /**
   * A price is older than the allowed age, from the future, or the pair is out of step.
   */
  31 : { message: "OracleStale" },
  /**
   * The loan is neither overdue nor below its maintenance ratio.
   */
  32 : { message: "NotLiquidatable" }
}

export interface MarketError {
  message: string;
}

/**
 * Struct: XlmPoolState
 */
export interface XlmPoolState {
  available_liquidity: bigint;
  collateral_asset: string;
  debt_asset: string;
  locked_xlm_total: bigint;
  maintenance_bps: number;
  oracle: string;
  outstanding_principal: bigint;
  paused: boolean;
  total_shares: bigint;
}

/**
 * Enum: XlmLoanStatus
 */
export enum XlmLoanStatus {
  /**
   * Enum Case: Active
   */
  Active = 0,
  /**
   * Enum Case: Repaid
   */
  Repaid = 1,
  /**
   * Overdue and sold.
   */
  Defaulted = 2,
  /**
   * Below maintenance and sold before the due date.
   */
  Liquidated = 3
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

/**
 * Ordered 12 public signals for `CreditAuthorizationV1`:
 * `[root, credit_id, allowance, policy_hash, amount, market_binding, borrower_binding, nonce, nullifier, epoch, domain, owner]`.
 * `owner` is the main wallet binding written into the passport leaf, zero for an unbound demo passport (ADR 0003).
 */
export interface PublicSignals {
  allowance: bigint;
  amount: bigint;
  borrower_binding: Uint8Array;
  credit_id: Uint8Array;
  domain: Uint8Array;
  epoch: bigint;
  market_binding: Uint8Array;
  nonce: Uint8Array;
  nullifier: Uint8Array;
  owner: Uint8Array;
  policy_hash: Uint8Array;
  root: Uint8Array;
}
    
    