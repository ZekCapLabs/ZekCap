use soroban_sdk::{Address, Env, IntoVal};
use zekcap_fixed_point::{checked_add_nonneg, epoch_from_timestamp};
use zekcap_interfaces::{CredentialRegistryClient, PolicyRegistryClient, ZkVerifierClient};
use zekcap_protocol_types::{Groth16Proof, PublicSignals, ZekCapError};
use zekcap_sdk::address_binding;

use crate::storage;

pub struct VerifiedBorrowContext {
    pub root_version: u32,
    pub new_global_exposure: i128,
}

pub fn verify_borrow_authorization(
    env: &Env,
    market: &Address,
    loan_id: u64,
    borrower: &Address,
    amount: i128,
    proof: &Groth16Proof,
    signals: &PublicSignals,
) -> Result<VerifiedBorrowContext, ZekCapError> {
    if storage::is_paused(env) {
        return Err(ZekCapError::Paused);
    }

    // Dual authorization:
    // 1. Registered originating market contract must authorize this call.
    // 2. Borrower must authorize the exact (market, borrower, amount, signals) request
    //    independent of sequential loan_id allocation so concurrent txs don't collide.
    market.require_auth();
    borrower.require_auth_for_args(
        (market.clone(), borrower.clone(), amount, signals.clone()).into_val(env),
    );

    if storage::get_market_state(env, market) != Some(true) {
        return Err(ZekCapError::UnknownMarket);
    }

    // Strict BN254 canonical scalar validation (< R_BE) BEFORE any storage indexing or host conversion
    signals.validate_canonical()?;

    if storage::is_frozen(env, &signals.credit_id) {
        return Err(ZekCapError::CreditFrozen);
    }

    if storage::has_reservation(env, market, loan_id) {
        return Err(ZekCapError::DuplicateLoan);
    }

    if amount <= 0 || signals.amount != amount {
        return Err(ZekCapError::InvalidAmount);
    }

    if signals.nonce.to_array() == [0u8; 32] {
        return Err(ZekCapError::InvalidEncoding);
    }

    let proof_domain = storage::get_proof_domain(env)?;
    if signals.domain != proof_domain {
        return Err(ZekCapError::InvalidProof);
    }

    if signals.market_binding != address_binding(env, market) {
        return Err(ZekCapError::InvalidProof);
    }

    if signals.borrower_binding != address_binding(env, borrower) {
        return Err(ZekCapError::InvalidProof);
    }

    // ADR 0003: a bound passport only works for its main wallet or a wallet the owner linked.
    // A stolen passport file without one of these keys cannot open a loan.
    let unbound = signals.owner.to_array() == [0u8; 32];
    if !unbound
        && signals.owner != signals.borrower_binding
        && !storage::is_wallet_linked(env, &signals.owner, borrower)
    {
        return Err(ZekCapError::WalletNotLinked);
    }

    let current_epoch = epoch_from_timestamp(env.ledger().timestamp());
    if signals.epoch != current_epoch {
        return Err(ZekCapError::StaleEpoch);
    }

    if storage::is_nullifier_used(env, &signals.nullifier) {
        return Err(ZekCapError::Replay);
    }

    // Cross-contract checks: CredentialRegistry + PolicyRegistry
    let cred_reg = storage::get_credential_registry(env)?;
    let cred_client = CredentialRegistryClient::new(env, &cred_reg);
    if !cred_client.is_active(&signals.root, &current_epoch) {
        return Err(ZekCapError::InactiveRoot);
    }
    let root_rec = cred_client
        .try_get_root(&signals.root)
        .map_err(|_| ZekCapError::InactiveRoot)?
        .map_err(|_| ZekCapError::InactiveRoot)?;

    let policy_reg = storage::get_policy_registry(env)?;
    let policy_client = PolicyRegistryClient::new(env, &policy_reg);
    let active_policy = policy_client
        .try_get_active_policy(market)
        .map_err(|_| ZekCapError::InactivePolicy)?
        .map_err(|_| ZekCapError::InactivePolicy)?;
    if !active_policy.active
        || active_policy.market != *market
        || active_policy.hash != signals.policy_hash
    {
        return Err(ZekCapError::InactivePolicy);
    }

    // Verify Groth16 BN254 proof via external zk-verifier contract
    let raw_signals = signals.to_raw_signals(env)?;
    let verifier_addr = storage::get_verifier(env)?;
    let verifier_client = ZkVerifierClient::new(env, &verifier_addr);
    let verified = verifier_client
        .try_verify(proof, &raw_signals)
        .map_err(|_| ZekCapError::InvalidProof)?
        .map_err(|_| ZekCapError::InvalidProof)?;
    if !verified {
        return Err(ZekCapError::InvalidProof);
    }

    if let Some(canon) = storage::get_canonical_allowance(env, &signals.credit_id) {
        if canon.root_version > root_rec.version
            || (canon.root_version == root_rec.version && canon.allowance != signals.allowance)
        {
            return Err(ZekCapError::InvalidState);
        }
    }

    // Aggregate exposure & allowance reduction check
    let current_exposure = storage::get_exposure(env, &signals.credit_id);
    let new_global_exposure = checked_add_nonneg(current_exposure, amount)?;
    if new_global_exposure > signals.allowance {
        return Err(ZekCapError::AllowanceExceeded);
    }

    Ok(VerifiedBorrowContext {
        root_version: root_rec.version,
        new_global_exposure,
    })
}
