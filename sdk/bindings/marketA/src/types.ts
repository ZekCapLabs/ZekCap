

    /**
 * Loan record persisted in `lending-market`.
 */
export interface Loan {
  borrower: string;
  collateral: bigint;
  credit_id: Uint8Array;
  due_at: bigint;
  id: bigint;
  interest: bigint;
  opened_at: bigint;
  policy_version: number;
  principal: bigint;
  status: LoanStatus;
}

/**
 * Aggregate pool metrics snapshot returned by `lending-market.get_pool()`.
 */
export interface PoolState {
  asset: string;
  available_liquidity: bigint;
  locked_collateral_total: bigint;
  outstanding_principal: bigint;
  paused: boolean;
  total_shares: bigint;
}

/**
 * Lifecycle state of a loan and its corresponding credit reservation.
 */
export enum LoanStatus {
  /**
   * Enum Case: Active
   */
  Active = 0,
  /**
   * Enum Case: Repaid
   */
  Repaid = 1,
  /**
   * Enum Case: Defaulted
   */
  Defaulted = 2
}

/**
 * Stable numbered protocol error codes shared across ZekCap contracts.
 */
export const ZekCapError = {
  1 : { message: "Unauthorized" },
  2 : { message: "AlreadyInitialized" },
  3 : { message: "InvalidAmount" },
  4 : { message: "Overflow" },
  5 : { message: "InvalidProof" },
  6 : { message: "InvalidEncoding" },
  7 : { message: "StaleEpoch" },
  8 : { message: "InactiveRoot" },
  9 : { message: "InactivePolicy" },
  10 : { message: "Replay" },
  11 : { message: "AllowanceExceeded" },
  12 : { message: "UnknownMarket" },
  13 : { message: "DuplicateLoan" },
  14 : { message: "InsufficientLiquidity" },
  15 : { message: "InvalidState" },
  16 : { message: "NotDue" },
  17 : { message: "InvalidTerms" },
  18 : { message: "Paused" },
  19 : { message: "NotInitialized" },
  20 : { message: "InvalidSignalCount" },
  21 : { message: "SlippageExceeded" },
  22 : { message: "CreditFrozen" },
  /**
   * The borrower is neither the passport's main wallet nor linked to it (ADR 0003).
   */
  23 : { message: "WalletNotLinked" }
}

export interface ZekCapError {
  message: string;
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
    
    