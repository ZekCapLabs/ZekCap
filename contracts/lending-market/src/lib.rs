#![no_std]

pub mod loans;
pub mod math;
pub mod pool;
pub mod storage;

#[cfg(feature = "contract")]
use soroban_sdk::{contract, contractimpl};
use soroban_sdk::{contractevent, Address, BytesN, Env};
use zekcap_protocol_types::{Groth16Proof, Loan, PoolState, PublicSignals, ZekCapError};

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct LiquidityDeposited {
    #[topic]
    pub lp: Address,
    pub amount: i128,
    pub shares: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct LiquidityWithdrawn {
    #[topic]
    pub lp: Address,
    pub shares: i128,
    pub amount: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct LoanOpened {
    #[topic]
    pub loan_id: u64,
    #[topic]
    pub borrower: Address,
    pub credit_id: BytesN<32>,
    pub principal: i128,
    pub interest: i128,
    pub collateral: i128,
    pub due_at: u64,
    pub policy_version: u32,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct LoanRepaid {
    #[topic]
    pub loan_id: u64,
    #[topic]
    pub borrower: Address,
    pub principal: i128,
    pub interest: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct LoanDefaulted {
    #[topic]
    pub loan_id: u64,
    #[topic]
    pub borrower: Address,
    pub principal: i128,
    pub collateral_seized: i128,
}

#[cfg(feature = "contract")]
#[contract]
pub struct LendingMarket;

#[cfg(feature = "contract")]
#[contractimpl]
impl LendingMarket {
    pub fn __constructor(
        env: Env,
        admin: Address,
        controller: Address,
        asset: Address,
        policy_registry: Address,
    ) {
        let inst = env.storage().instance();
        inst.set(&storage::DataKey::Admin, &admin);
        inst.set(&storage::DataKey::Controller, &controller);
        inst.set(&storage::DataKey::Asset, &asset);
        inst.set(&storage::DataKey::PolicyRegistry, &policy_registry);
        inst.set(&storage::DataKey::Paused, &false);
        inst.set(&storage::DataKey::NextLoanId, &1u64);
        inst.set(&storage::DataKey::AvailableLiquidity, &0i128);
        inst.set(&storage::DataKey::OutstandingPrincipal, &0i128);
        inst.set(&storage::DataKey::TotalShares, &0i128);
        inst.set(&storage::DataKey::LockedCollateralTotal, &0i128);
        storage::extend_instance(&env);
    }

    pub fn admin(env: Env) -> Result<Address, ZekCapError> {
        storage::get_admin(&env)
    }

    pub fn set_paused(env: Env, paused: bool) -> Result<(), ZekCapError> {
        let admin = storage::get_admin(&env)?;
        admin.require_auth();
        storage::set_paused(&env, paused);
        Ok(())
    }

    pub fn set_controller(env: Env, controller: Address) -> Result<(), ZekCapError> {
        let admin = storage::get_admin(&env)?;
        admin.require_auth();
        if storage::get_outstanding_principal(&env) > 0 {
            return Err(ZekCapError::InvalidState);
        }
        storage::set_controller(&env, &controller);
        Ok(())
    }

    pub fn deposit(
        env: Env,
        lp: Address,
        amount: i128,
        min_shares: i128,
    ) -> Result<i128, ZekCapError> {
        let shares = pool::execute_deposit(&env, &lp, amount, min_shares)?;
        env.events()
            .publish_event(&LiquidityDeposited { lp, amount, shares });
        Ok(shares)
    }

    pub fn withdraw(
        env: Env,
        lp: Address,
        shares: i128,
        min_amount: i128,
    ) -> Result<i128, ZekCapError> {
        let amount = pool::execute_withdraw(&env, &lp, shares, min_amount)?;
        env.events()
            .publish_event(&LiquidityWithdrawn { lp, shares, amount });
        Ok(amount)
    }

    pub fn borrow(
        env: Env,
        borrower: Address,
        amount: i128,
        max_collateral: i128,
        max_interest: i128,
        proof: Groth16Proof,
        signals: PublicSignals,
    ) -> Result<Loan, ZekCapError> {
        let loan = loans::execute_borrow(
            &env,
            &borrower,
            amount,
            max_collateral,
            max_interest,
            &proof,
            &signals,
        )?;
        env.events().publish_event(&LoanOpened {
            loan_id: loan.id,
            borrower,
            credit_id: loan.credit_id.clone(),
            principal: loan.principal,
            interest: loan.interest,
            collateral: loan.collateral,
            due_at: loan.due_at,
            policy_version: loan.policy_version,
        });
        Ok(loan)
    }

    pub fn repay(env: Env, borrower: Address, loan_id: u64) -> Result<Loan, ZekCapError> {
        let loan = loans::execute_repay(&env, &borrower, loan_id)?;
        env.events().publish_event(&LoanRepaid {
            loan_id,
            borrower,
            principal: loan.principal,
            interest: loan.interest,
        });
        Ok(loan)
    }

    pub fn settle_default(env: Env, loan_id: u64) -> Result<Loan, ZekCapError> {
        let loan = loans::execute_settle_default(&env, loan_id)?;
        let (seized, _) =
            math::split_default_settlement(loan.collateral, loan.principal, loan.interest)?;
        env.events().publish_event(&LoanDefaulted {
            loan_id,
            borrower: loan.borrower.clone(),
            principal: loan.principal,
            collateral_seized: seized,
        });
        Ok(loan)
    }

    pub fn claim_surplus(env: Env, borrower: Address) -> Result<i128, ZekCapError> {
        loans::execute_claim_surplus(&env, &borrower)
    }

    pub fn claimable_surplus(env: Env, borrower: Address) -> i128 {
        storage::get_claimable_surplus(&env, &borrower)
    }

    pub fn claimable_surplus_total(env: Env) -> i128 {
        storage::get_claimable_surplus_total(&env)
    }

    pub fn extend_claimable_surplus_ttl(env: Env, borrower: Address) {
        storage::extend_instance(&env);
        storage::extend_claimable_surplus_ttl(&env, &borrower);
    }

    pub fn get_loan(env: Env, loan_id: u64) -> Result<Loan, ZekCapError> {
        storage::get_loan(&env, loan_id)
    }

    pub fn get_pool(env: Env) -> Result<PoolState, ZekCapError> {
        Ok(PoolState {
            asset: storage::get_asset(&env)?,
            available_liquidity: storage::get_available_liquidity(&env),
            outstanding_principal: storage::get_outstanding_principal(&env),
            total_shares: storage::get_total_shares(&env),
            locked_collateral_total: storage::get_locked_collateral_total(&env),
            paused: storage::is_paused(&env),
        })
    }

    pub fn controller(env: Env) -> Result<Address, ZekCapError> {
        storage::get_controller(&env)
    }

    pub fn policy_registry(env: Env) -> Result<Address, ZekCapError> {
        storage::get_policy_registry(&env)
    }

    pub fn get_shares(env: Env, lp: Address) -> i128 {
        storage::get_lp_shares(&env, &lp)
    }

    pub fn next_loan_id(env: Env) -> u64 {
        storage::next_loan_id(&env)
    }

    pub fn extend_ttl(env: Env) {
        storage::extend_instance(&env);
    }

    pub fn extend_loan_ttl(env: Env, loan_id: u64) {
        storage::extend_instance(&env);
        storage::extend_persistent(&env, &storage::DataKey::Loan(loan_id));
    }

    pub fn extend_lp_ttl(env: Env, lp: Address) {
        storage::extend_instance(&env);
        storage::extend_persistent(&env, &storage::DataKey::LpShares(lp));
    }
}

#[cfg(test)]
mod tests;
