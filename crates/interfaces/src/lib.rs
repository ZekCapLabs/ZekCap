#![no_std]

use soroban_sdk::{contractclient, Address, BytesN, Env, Vec};
use zekcap_protocol_types::{
    Groth16Proof, Loan, Policy, PolicyTerms, PoolState, PublicSignals, Reservation, RootRecord,
    ZekCapError,
};

#[contractclient(name = "CredentialRegistryClient")]
pub trait CredentialRegistryInterface {
    fn admin(env: Env) -> Result<Address, ZekCapError>;
    fn is_issuer(env: Env, issuer: Address) -> bool;
    fn set_issuer(env: Env, issuer: Address, enabled: bool) -> Result<(), ZekCapError>;
    fn set_paused(env: Env, paused: bool) -> Result<(), ZekCapError>;
    fn is_paused(env: Env) -> bool;
    fn publish_root(
        env: Env,
        issuer: Address,
        root: BytesN<32>,
        version: u32,
        valid_from: u64,
        valid_until: u64,
    ) -> Result<(), ZekCapError>;
    fn rotate_root(
        env: Env,
        issuer: Address,
        new_root: BytesN<32>,
        version: u32,
        valid_from: u64,
        valid_until: u64,
    ) -> Result<(), ZekCapError>;
    fn revoke_root(env: Env, caller: Address, root: BytesN<32>) -> Result<(), ZekCapError>;
    fn is_active(env: Env, root: BytesN<32>, epoch: u64) -> bool;
    fn get_root(env: Env, root: BytesN<32>) -> Result<RootRecord, ZekCapError>;
    fn active_root(env: Env) -> Result<RootRecord, ZekCapError>;
    fn extend_ttl(env: Env);
}

#[contractclient(name = "PolicyRegistryClient")]
pub trait PolicyRegistryInterface {
    fn admin(env: Env) -> Result<Address, ZekCapError>;
    fn get_market_owner(env: Env, market: Address) -> Result<Address, ZekCapError>;
    fn register_market_owner(env: Env, market: Address, owner: Address) -> Result<(), ZekCapError>;
    fn publish_policy(env: Env, market: Address, terms: PolicyTerms)
        -> Result<Policy, ZekCapError>;
    fn activate_policy(env: Env, market: Address, version: u32) -> Result<Policy, ZekCapError>;
    fn get_active_policy(env: Env, market: Address) -> Result<Policy, ZekCapError>;
    fn get_policy(env: Env, market: Address, version: u32) -> Result<Policy, ZekCapError>;
    fn extend_ttl(env: Env);
}

#[contractclient(name = "ZkVerifierClient")]
pub trait ZkVerifierInterface {
    fn admin(env: Env) -> Result<Address, ZekCapError>;
    fn vk_metadata(env: Env) -> (BytesN<32>, BytesN<32>, u32);
    fn verify(
        env: Env,
        proof: Groth16Proof,
        pub_signals: Vec<BytesN<32>>,
    ) -> Result<bool, ZekCapError>;
    fn extend_ttl(env: Env);
}

#[contractclient(name = "CreditControllerClient")]
pub trait CreditControllerInterface {
    fn admin(env: Env) -> Result<Address, ZekCapError>;
    fn configure_domains(
        env: Env,
        credit_domain: BytesN<32>,
        proof_domain: BytesN<32>,
    ) -> Result<(), ZekCapError>;
    fn register_market(env: Env, market: Address) -> Result<(), ZekCapError>;
    fn disable_market(env: Env, market: Address) -> Result<(), ZekCapError>;
    fn set_paused(env: Env, paused: bool) -> Result<(), ZekCapError>;
    fn set_frozen(env: Env, credit_id: BytesN<32>, frozen: bool) -> Result<(), ZekCapError>;
    fn is_market_enabled(env: Env, market: Address) -> bool;
    fn authorize_and_reserve(
        env: Env,
        market: Address,
        loan_id: u64,
        borrower: Address,
        amount: i128,
        proof: Groth16Proof,
        signals: PublicSignals,
    ) -> Result<(), ZekCapError>;
    fn release(env: Env, market: Address, loan_id: u64, defaulted: bool)
        -> Result<(), ZekCapError>;
    fn get_canonical_allowance(env: Env, credit_id: BytesN<32>) -> Option<(u32, i128)>;
    fn get_exposure(env: Env, credit_id: BytesN<32>) -> i128;
    fn get_market_exposure(env: Env, market: Address, credit_id: BytesN<32>) -> i128;
    fn get_reservation(env: Env, market: Address, loan_id: u64)
        -> Result<Reservation, ZekCapError>;
    fn is_nullifier_used(env: Env, nullifier: BytesN<32>) -> bool;
    fn get_proof_domain(env: Env) -> Result<BytesN<32>, ZekCapError>;
    fn get_credit_domain(env: Env) -> Result<BytesN<32>, ZekCapError>;
    fn extend_ttl(env: Env);
}

#[contractclient(name = "LendingMarketClient")]
pub trait LendingMarketInterface {
    fn admin(env: Env) -> Result<Address, ZekCapError>;
    fn set_paused(env: Env, paused: bool) -> Result<(), ZekCapError>;
    fn set_controller(env: Env, controller: Address) -> Result<(), ZekCapError>;
    fn deposit(env: Env, lp: Address, amount: i128, min_shares: i128) -> Result<i128, ZekCapError>;
    fn withdraw(env: Env, lp: Address, shares: i128, min_amount: i128)
        -> Result<i128, ZekCapError>;
    fn borrow(
        env: Env,
        borrower: Address,
        amount: i128,
        max_collateral: i128,
        max_interest: i128,
        proof: Groth16Proof,
        signals: PublicSignals,
    ) -> Result<Loan, ZekCapError>;
    fn repay(env: Env, borrower: Address, loan_id: u64) -> Result<Loan, ZekCapError>;
    fn settle_default(env: Env, loan_id: u64) -> Result<Loan, ZekCapError>;
    fn claim_surplus(env: Env, borrower: Address) -> Result<i128, ZekCapError>;
    fn claimable_surplus(env: Env, borrower: Address) -> i128;
    fn claimable_surplus_total(env: Env) -> i128;
    fn get_loan(env: Env, loan_id: u64) -> Result<Loan, ZekCapError>;
    fn get_pool(env: Env) -> Result<PoolState, ZekCapError>;
    fn get_shares(env: Env, lp: Address) -> i128;
    fn next_loan_id(env: Env) -> u64;
    fn extend_ttl(env: Env);
}
pub mod v3;
