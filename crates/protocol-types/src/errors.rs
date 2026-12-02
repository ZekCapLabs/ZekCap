use soroban_sdk::contracterror;

/// Stable numbered protocol error codes shared across ZekCap contracts.
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum ZekCapError {
    Unauthorized = 1,
    AlreadyInitialized = 2,
    InvalidAmount = 3,
    Overflow = 4,
    InvalidProof = 5,
    InvalidEncoding = 6,
    StaleEpoch = 7,
    InactiveRoot = 8,
    InactivePolicy = 9,
    Replay = 10,
    AllowanceExceeded = 11,
    UnknownMarket = 12,
    DuplicateLoan = 13,
    InsufficientLiquidity = 14,
    InvalidState = 15,
    NotDue = 16,
    InvalidTerms = 17,
    Paused = 18,
    NotInitialized = 19,
    InvalidSignalCount = 20,
    SlippageExceeded = 21,
    CreditFrozen = 22,
    /// The borrower is neither the passport's main wallet nor linked to it (ADR 0003).
    WalletNotLinked = 23,
}
