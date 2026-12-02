

    /**
 * Issuer Merkle root metadata persisted in `credential-registry`.
 */
export interface RootRecord {
  issuer: string;
  root: Uint8Array;
  status: RootStatus;
  valid_from: bigint;
  valid_until: bigint;
  version: number;
}

/**
 * Lifecycle state of an issuer Merkle root in `credential-registry`.
 */
export enum RootStatus {
  /**
   * Enum Case: Active
   */
  Active = 0,
  /**
   * Enum Case: Retired
   */
  Retired = 1,
  /**
   * Enum Case: Revoked
   */
  Revoked = 2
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
    
    