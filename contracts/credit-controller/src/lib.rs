#![no_std]

pub mod authorization;
pub mod reservation;
pub mod storage;

#[cfg(feature = "contract")]
use soroban_sdk::{contract, contractimpl};
use soroban_sdk::{contractevent, Address, BytesN, Env, String};
use zekcap_protocol_types::{Groth16Proof, PublicSignals, Reservation, ZekCapError};
use zekcap_sdk::{
    address_binding, credit_domain, proof_domain_from_credit_domain, CIRCUIT_VERSION_V1_NUM,
};

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct WalletLinkChanged {
    #[topic]
    pub owner: Address,
    #[topic]
    pub wallet: Address,
    pub linked: bool,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MarketStatusChanged {
    #[topic]
    pub market: Address,
    pub enabled: bool,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CreditReserved {
    #[topic]
    pub market: Address,
    #[topic]
    pub credit_id: BytesN<32>,
    pub loan_id: u64,
    pub principal: i128,
    pub new_global_exposure: i128,
    pub allowance: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CreditReleased {
    #[topic]
    pub market: Address,
    #[topic]
    pub credit_id: BytesN<32>,
    pub loan_id: u64,
    pub principal: i128,
    pub defaulted: bool,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CreditFreezeChanged {
    #[topic]
    pub credit_id: BytesN<32>,
    pub frozen: bool,
}

#[cfg(feature = "contract")]
#[contract]
pub struct CreditController;

#[cfg(feature = "contract")]
#[contractimpl]
impl CreditController {
    pub fn __constructor(
        env: Env,
        admin: Address,
        credential_registry: Address,
        policy_registry: Address,
        verifier: Address,
    ) {
        let inst = env.storage().instance();
        inst.set(&storage::DataKey::Admin, &admin);
        inst.set(&storage::DataKey::CredentialRegistry, &credential_registry);
        inst.set(&storage::DataKey::PolicyRegistry, &policy_registry);
        inst.set(&storage::DataKey::Verifier, &verifier);
        inst.set(&storage::DataKey::Paused, &false);
        storage::extend_instance(&env);
    }

    /// Derives both domains from this contract's own address, so `ctg wire` can run it with nothing
    /// but the network passphrase, which must hash to the ledger's network id. Running it again is a
    /// no-op; once set, the domains can never change.
    pub fn init_domains(env: Env, network_passphrase: String) -> Result<BytesN<32>, ZekCapError> {
        let admin = storage::get_admin(&env)?;
        admin.require_auth();
        let passphrase = network_passphrase.to_bytes();
        if env.crypto().sha256(&passphrase).to_array() != env.ledger().network_id().to_array() {
            return Err(ZekCapError::InvalidEncoding);
        }
        let mut raw = [0u8; 128];
        let len = passphrase.len() as usize;
        if len > raw.len() {
            return Err(ZekCapError::InvalidEncoding);
        }
        passphrase.copy_into_slice(&mut raw[..len]);
        let credit = credit_domain(&env, &raw[..len], &env.current_contract_address());
        let proof = proof_domain_from_credit_domain(&env, &credit, CIRCUIT_VERSION_V1_NUM)?;

        let inst = env.storage().instance();
        let existing: Option<BytesN<32>> = inst.get(&storage::DataKey::ProofDomain);
        match existing {
            Some(current) if current == proof => {}
            Some(_) => return Err(ZekCapError::AlreadyInitialized),
            None => {
                inst.set(&storage::DataKey::CreditDomain, &credit);
                inst.set(&storage::DataKey::ProofDomain, &proof);
            }
        }
        storage::extend_instance(&env);
        Ok(proof)
    }

    pub fn admin(env: Env) -> Result<Address, ZekCapError> {
        storage::get_admin(&env)
    }

    /// Adds a market once. `ctg wire` repeats this call on every deploy, so it must not turn a
    /// market that was disabled back on; that takes an explicit `enable_market`.
    pub fn register_market(env: Env, market: Address) -> Result<(), ZekCapError> {
        let admin = storage::get_admin(&env)?;
        admin.require_auth();
        if storage::get_market_state(&env, &market).is_some() {
            return Ok(());
        }
        storage::set_market_state(&env, &market, true);
        env.events().publish_event(&MarketStatusChanged {
            market,
            enabled: true,
        });
        Ok(())
    }

    pub fn enable_market(env: Env, market: Address) -> Result<(), ZekCapError> {
        let admin = storage::get_admin(&env)?;
        admin.require_auth();
        if storage::get_market_state(&env, &market).is_none() {
            return Err(ZekCapError::UnknownMarket);
        }
        storage::set_market_state(&env, &market, true);
        env.events().publish_event(&MarketStatusChanged {
            market,
            enabled: true,
        });
        Ok(())
    }

    pub fn disable_market(env: Env, market: Address) -> Result<(), ZekCapError> {
        let admin = storage::get_admin(&env)?;
        admin.require_auth();
        if storage::get_market_state(&env, &market).is_none() {
            return Err(ZekCapError::UnknownMarket);
        }
        storage::set_market_state(&env, &market, false);
        env.events().publish_event(&MarketStatusChanged {
            market,
            enabled: false,
        });
        Ok(())
    }

    pub fn set_paused(env: Env, paused: bool) -> Result<(), ZekCapError> {
        let admin = storage::get_admin(&env)?;
        admin.require_auth();
        storage::set_paused(&env, paused);
        Ok(())
    }

    pub fn set_frozen(env: Env, credit_id: BytesN<32>, frozen: bool) -> Result<(), ZekCapError> {
        let admin = storage::get_admin(&env)?;
        admin.require_auth();
        storage::set_frozen(&env, &credit_id, frozen);
        env.events()
            .publish_event(&CreditFreezeChanged { credit_id, frozen });
        Ok(())
    }

    /// Lets `wallet` borrow under passports whose main wallet is `owner` (ADR 0003). Both sign:
    /// the owner approves, the wallet agrees to be linked. A linked wallet cannot link others.
    pub fn link_wallet(env: Env, owner: Address, wallet: Address) -> Result<(), ZekCapError> {
        if owner == wallet {
            return Err(ZekCapError::InvalidState);
        }
        owner.require_auth();
        wallet.require_auth();
        let binding = address_binding(&env, &owner);
        storage::set_wallet_linked(&env, &binding, &wallet, true);
        env.events().publish_event(&WalletLinkChanged {
            owner,
            wallet,
            linked: true,
        });
        Ok(())
    }

    /// Removes a link. `by` must be the owner or the linked wallet itself. Open loans of the
    /// wallet stay repayable and keep counting against the passport's limit.
    pub fn unlink_wallet(
        env: Env,
        by: Address,
        owner: Address,
        wallet: Address,
    ) -> Result<(), ZekCapError> {
        if by != owner && by != wallet {
            return Err(ZekCapError::Unauthorized);
        }
        by.require_auth();
        let binding = address_binding(&env, &owner);
        if !storage::is_wallet_linked(&env, &binding, &wallet) {
            return Err(ZekCapError::InvalidState);
        }
        storage::set_wallet_linked(&env, &binding, &wallet, false);
        env.events().publish_event(&WalletLinkChanged {
            owner,
            wallet,
            linked: false,
        });
        Ok(())
    }

    pub fn is_wallet_linked(env: Env, owner: Address, wallet: Address) -> bool {
        storage::is_wallet_linked(&env, &address_binding(&env, &owner), &wallet)
    }

    pub fn is_market_enabled(env: Env, market: Address) -> bool {
        storage::get_market_state(&env, &market).unwrap_or(false)
    }

    pub fn authorize_and_reserve(
        env: Env,
        market: Address,
        loan_id: u64,
        borrower: Address,
        amount: i128,
        proof: Groth16Proof,
        signals: PublicSignals,
    ) -> Result<(), ZekCapError> {
        let verified = authorization::verify_borrow_authorization(
            &env, &market, loan_id, &borrower, amount, &proof, &signals,
        )?;
        reservation::commit_reservation(
            &env,
            &market,
            loan_id,
            amount,
            &signals,
            verified.root_version,
            verified.new_global_exposure,
        )?;

        env.events().publish_event(&CreditReserved {
            market,
            credit_id: signals.credit_id,
            loan_id,
            principal: amount,
            new_global_exposure: verified.new_global_exposure,
            allowance: signals.allowance,
        });
        Ok(())
    }

    pub fn release(
        env: Env,
        market: Address,
        loan_id: u64,
        defaulted: bool,
    ) -> Result<(), ZekCapError> {
        let (credit_id, principal) =
            reservation::release_reservation(&env, &market, loan_id, defaulted)?;
        env.events().publish_event(&CreditReleased {
            market,
            credit_id,
            loan_id,
            principal,
            defaulted,
        });
        Ok(())
    }

    pub fn get_canonical_allowance(env: Env, credit_id: BytesN<32>) -> Option<(u32, i128)> {
        storage::get_canonical_allowance(&env, &credit_id)
            .map(|rec| (rec.root_version, rec.allowance))
    }

    pub fn get_exposure(env: Env, credit_id: BytesN<32>) -> i128 {
        storage::get_exposure(&env, &credit_id)
    }

    pub fn get_market_exposure(env: Env, market: Address, credit_id: BytesN<32>) -> i128 {
        storage::get_market_exposure(&env, &market, &credit_id)
    }

    pub fn get_reservation(
        env: Env,
        market: Address,
        loan_id: u64,
    ) -> Result<Reservation, ZekCapError> {
        storage::get_reservation(&env, &market, loan_id)
    }

    pub fn is_nullifier_used(env: Env, nullifier: BytesN<32>) -> bool {
        storage::is_nullifier_used(&env, &nullifier)
    }

    pub fn credential_registry(env: Env) -> Result<Address, ZekCapError> {
        storage::get_credential_registry(&env)
    }

    pub fn policy_registry(env: Env) -> Result<Address, ZekCapError> {
        storage::get_policy_registry(&env)
    }

    pub fn verifier(env: Env) -> Result<Address, ZekCapError> {
        storage::get_verifier(&env)
    }

    pub fn get_proof_domain(env: Env) -> Result<BytesN<32>, ZekCapError> {
        storage::get_proof_domain(&env)
    }

    pub fn get_credit_domain(env: Env) -> Result<BytesN<32>, ZekCapError> {
        storage::get_credit_domain(&env)
    }

    pub fn extend_ttl(env: Env) {
        storage::extend_instance(&env);
    }

    pub fn extend_credit_ttl(
        env: Env,
        market: Address,
        loan_id: u64,
        credit_id: BytesN<32>,
        nullifier: BytesN<32>,
    ) {
        storage::extend_instance(&env);
        storage::extend_persistent(&env, &storage::DataKey::MarketEnabled(market.clone()));
        storage::extend_persistent(&env, &storage::DataKey::Exposure(credit_id.clone()));
        storage::extend_persistent(
            &env,
            &storage::DataKey::MarketExposure(storage::MarketCreditKey {
                market: market.clone(),
                credit_id: credit_id.clone(),
            }),
        );
        storage::extend_persistent(
            &env,
            &storage::DataKey::Reservation(storage::MarketLoanKey { market, loan_id }),
        );
        storage::extend_persistent(&env, &storage::DataKey::ConsumedNullifier(nullifier));
        storage::extend_persistent(
            &env,
            &storage::DataKey::CanonicalAllowance(credit_id.clone()),
        );
        storage::extend_persistent(&env, &storage::DataKey::Frozen(credit_id));
    }
}

#[cfg(test)]
mod tests;
