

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
    
    