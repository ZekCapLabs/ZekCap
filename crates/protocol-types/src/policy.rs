use soroban_sdk::{contracttype, Address, BytesN};

/// Input policy parameters supplied when creating a new versioned policy on `policy-registry`.
#[derive(Clone, Debug, Eq, PartialEq)]
#[contracttype]
pub struct PolicyTerms {
    pub min_income: i128,
    pub max_dti_bps: u32,
    pub min_assets: i128,
    pub collateral_bps: u32,
    pub apr_bps: u32,
    pub duration_seconds: u64,
    pub max_principal: i128,
}

/// Immutable versioned lending policy stored on `policy-registry`.
#[derive(Clone, Debug, Eq, PartialEq)]
#[contracttype]
pub struct Policy {
    pub market: Address,
    pub version: u32,
    pub min_income: i128,
    pub max_dti_bps: u32,
    pub min_assets: i128,
    pub collateral_bps: u32,
    pub apr_bps: u32,
    pub duration_seconds: u64,
    pub max_principal: i128,
    pub hash: BytesN<32>,
    pub active: bool,
}
