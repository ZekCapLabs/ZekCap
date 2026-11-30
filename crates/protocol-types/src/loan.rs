use soroban_sdk::{contracttype, Address, BytesN};

/// Lifecycle state of a loan and its corresponding credit reservation.
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[contracttype]
pub enum LoanStatus {
    Active = 0,
    Repaid = 1,
    Defaulted = 2,
}

/// Loan record persisted in `lending-market`.
#[derive(Clone, Debug, Eq, PartialEq)]
#[contracttype]
pub struct Loan {
    pub id: u64,
    pub borrower: Address,
    pub credit_id: BytesN<32>,
    pub principal: i128,
    pub interest: i128,
    pub collateral: i128,
    pub opened_at: u64,
    pub due_at: u64,
    pub policy_version: u32,
    pub status: LoanStatus,
}

/// Credit exposure reservation persisted in `credit-controller`.
#[derive(Clone, Debug, Eq, PartialEq)]
#[contracttype]
pub struct Reservation {
    pub market: Address,
    pub loan_id: u64,
    pub credit_id: BytesN<32>,
    pub principal: i128,
    pub status: LoanStatus,
}

/// Aggregate pool metrics snapshot returned by `lending-market.get_pool()`.
#[derive(Clone, Debug, Eq, PartialEq)]
#[contracttype]
pub struct PoolState {
    pub asset: Address,
    pub available_liquidity: i128,
    pub outstanding_principal: i128,
    pub total_shares: i128,
    pub locked_collateral_total: i128,
    pub paused: bool,
}

/// Lifecycle state of an issuer Merkle root in `credential-registry`.
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[contracttype]
pub enum RootStatus {
    Active = 0,
    Retired = 1,
    Revoked = 2,
}

/// Issuer Merkle root metadata persisted in `credential-registry`.
#[derive(Clone, Debug, Eq, PartialEq)]
#[contracttype]
pub struct RootRecord {
    pub issuer: Address,
    pub root: BytesN<32>,
    pub version: u32,
    pub valid_from: u64,
    pub valid_until: u64,
    pub status: RootStatus,
}
