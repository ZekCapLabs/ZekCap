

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
 * Immutable versioned lending policy stored on `policy-registry`.
 */
export interface Policy {
  active: boolean;
  apr_bps: number;
  collateral_bps: number;
  duration_seconds: bigint;
  hash: Uint8Array;
  market: string;
  max_dti_bps: number;
  max_principal: bigint;
  min_assets: bigint;
  min_income: bigint;
  version: number;
}

/**
 * Input policy parameters supplied when creating a new versioned policy on `policy-registry`.
 */
export interface PolicyTerms {
  apr_bps: number;
  collateral_bps: number;
  duration_seconds: bigint;
  max_dti_bps: number;
  max_principal: bigint;
  min_assets: bigint;
  min_income: bigint;
}
    
    