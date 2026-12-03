#![no_std]
//! Lends one debt token (tUSDC on Testnet) against native XLM, priced by a SEP-40 oracle.
//! Every loan still needs the ZekCap passport proof through the shared CreditController.
//! See ADR 0004.

pub mod math;
pub mod oracle;
pub mod storage;
pub mod types;

#[cfg(feature = "contract")]
use soroban_sdk::{contract, contractimpl};
use soroban_sdk::{contractevent, token::TokenClient, Address, BytesN, Env};
use zekcap_fixed_point::{
    checked_add_nonneg, checked_sub_nonneg, compute_deposit_shares_floor,
    compute_withdraw_amount_floor,
};
use zekcap_interfaces::{CreditControllerClient, PolicyRegistryClient};
use zekcap_protocol_types::{Groth16Proof, Policy, PublicSignals};

pub use types::{Health, MarketError, XlmLoan, XlmLoanStatus, XlmPoolState, XlmQuote};

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct XlmLoanOpened {
    #[topic]
    pub loan_id: u64,
    #[topic]
    pub borrower: Address,
    pub credit_id: BytesN<32>,
    pub principal: i128,
    pub interest: i128,
    pub collateral_xlm: i128,
    pub xlm_price: i128,
    pub debt_price: i128,
    pub due_at: u64,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct XlmLoanRepaid {
    #[topic]
    pub loan_id: u64,
    #[topic]
    pub borrower: Address,
    pub paid: i128,
    pub collateral_returned: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CollateralAdded {
    #[topic]
    pub loan_id: u64,
    pub amount: i128,
    pub collateral_xlm: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct XlmLoanLiquidated {
    #[topic]
    pub loan_id: u64,
    #[topic]
    pub buyer: Address,
    pub overdue: bool,
    pub collateral_sold: i128,
    pub bid: i128,
    pub to_pool: i128,
    pub surplus: i128,
    pub principal_loss: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct XlmLiquidityChanged {
    #[topic]
    pub lp: Address,
    pub deposited: i128,
    pub withdrawn: i128,
    pub shares: i128,
}

fn active_policy(env: &Env) -> Result<Policy, MarketError> {
    let market = env.current_contract_address();
    let reg = storage::get_policy_registry(env)?;
    let policy = PolicyRegistryClient::new(env, &reg)
        .try_get_active_policy(&market)
        .map_err(|_| MarketError::InactivePolicy)?
        .map_err(|_| MarketError::InactivePolicy)?;
    if !policy.active || policy.market != market {
        return Err(MarketError::InactivePolicy);
    }
    Ok(policy)
}

fn nav(env: &Env) -> Result<i128, MarketError> {
    Ok(checked_add_nonneg(
        storage::available(env),
        storage::outstanding(env),
    )?)
}

#[cfg(feature = "contract")]
#[contract]
pub struct XlmMarket;

#[cfg(feature = "contract")]
#[contractimpl]
impl XlmMarket {
    /// `maintenance_bps` is the health ratio below which anyone may liquidate.
    #[allow(clippy::too_many_arguments)]
    pub fn __constructor(
        env: Env,
        admin: Address,
        controller: Address,
        policy_registry: Address,
        debt_asset: Address,
        collateral_asset: Address,
        oracle: Address,
        maintenance_bps: u32,
    ) {
        let inst = env.storage().instance();
        inst.set(&storage::DataKey::Admin, &admin);
        inst.set(&storage::DataKey::Controller, &controller);
        inst.set(&storage::DataKey::PolicyRegistry, &policy_registry);
        inst.set(&storage::DataKey::DebtAsset, &debt_asset);
        inst.set(&storage::DataKey::CollateralAsset, &collateral_asset);
        inst.set(&storage::DataKey::Oracle, &oracle);
        inst.set(&storage::DataKey::MaintenanceBps, &maintenance_bps);
        storage::extend_instance(&env);
    }

    pub fn set_paused(env: Env, paused: bool) -> Result<(), MarketError> {
        storage::get_admin(&env)?.require_auth();
        storage::set_paused(&env, paused);
        Ok(())
    }

    pub fn deposit(
        env: Env,
        lp: Address,
        amount: i128,
        min_shares: i128,
    ) -> Result<i128, MarketError> {
        if storage::is_paused(&env) {
            return Err(MarketError::Paused);
        }
        lp.require_auth();
        if amount <= 0 || min_shares < 0 {
            return Err(MarketError::InvalidAmount);
        }
        let total = storage::total_shares(&env);
        let pool_nav = nav(&env)?;
        let minted = if total == 0 {
            if pool_nav != 0 {
                return Err(MarketError::InvalidState);
            }
            amount
        } else {
            compute_deposit_shares_floor(amount, total, pool_nav)?
        };
        if minted <= 0 {
            return Err(MarketError::InvalidAmount);
        }
        if minted < min_shares {
            return Err(MarketError::SlippageExceeded);
        }
        storage::set_available(&env, checked_add_nonneg(storage::available(&env), amount)?);
        storage::set_total_shares(&env, checked_add_nonneg(total, minted)?);
        storage::set_lp_shares(
            &env,
            &lp,
            checked_add_nonneg(storage::lp_shares(&env, &lp), minted)?,
        );
        storage::extend_instance(&env);
        TokenClient::new(&env, &storage::get_debt_asset(&env)?).transfer(
            &lp,
            env.current_contract_address(),
            &amount,
        );
        env.events().publish_event(&XlmLiquidityChanged {
            lp,
            deposited: amount,
            withdrawn: 0,
            shares: minted,
        });
        Ok(minted)
    }

    /// Open while paused. Never pays out of locked XLM or lent principal.
    pub fn withdraw(
        env: Env,
        lp: Address,
        shares: i128,
        min_amount: i128,
    ) -> Result<i128, MarketError> {
        lp.require_auth();
        if shares <= 0 || min_amount < 0 {
            return Err(MarketError::InvalidAmount);
        }
        let new_lp = checked_sub_nonneg(
            storage::lp_shares(&env, &lp),
            shares,
            zekcap_protocol_types::ZekCapError::InvalidAmount,
        )?;
        let total = storage::total_shares(&env);
        let payout = compute_withdraw_amount_floor(shares, total, nav(&env)?)?;
        if payout <= 0 {
            return Err(MarketError::InvalidAmount);
        }
        if payout < min_amount {
            return Err(MarketError::SlippageExceeded);
        }
        let new_avail = checked_sub_nonneg(
            storage::available(&env),
            payout,
            zekcap_protocol_types::ZekCapError::InsufficientLiquidity,
        )?;
        storage::set_lp_shares(&env, &lp, new_lp);
        storage::set_total_shares(&env, total - shares);
        storage::set_available(&env, new_avail);
        storage::extend_instance(&env);
        TokenClient::new(&env, &storage::get_debt_asset(&env)?).transfer(
            &env.current_contract_address(),
            &lp,
            &payout,
        );
        env.events().publish_event(&XlmLiquidityChanged {
            lp,
            deposited: 0,
            withdrawn: payout,
            shares,
        });
        Ok(payout)
    }

    /// Read-only quote at the current oracle price. It is not a reservation.
    pub fn quote(env: Env, amount: i128) -> Result<XlmQuote, MarketError> {
        let policy = active_policy(&env)?;
        let prices = oracle::fresh_prices(&env, &storage::get_oracle(&env)?)?;
        Ok(XlmQuote {
            principal: amount,
            interest: math::interest(amount, policy.apr_bps, policy.duration_seconds)?,
            collateral_xlm: math::collateral_xlm(
                amount,
                policy.collateral_bps,
                prices.xlm,
                prices.debt,
            )?,
            collateral_bps: policy.collateral_bps,
            maintenance_bps: storage::get_maintenance_bps(&env),
            duration_seconds: policy.duration_seconds,
            xlm_price: prices.xlm,
            debt_price: prices.debt,
            price_timestamp: prices.timestamp,
        })
    }

    /// Locks XLM, checks the passport proof through the controller, sends the debt token.
    /// Terms are recomputed at execution and bounded by the borrower's limits.
    pub fn borrow(
        env: Env,
        borrower: Address,
        amount: i128,
        max_collateral_xlm: i128,
        max_interest: i128,
        proof: Groth16Proof,
        signals: PublicSignals,
    ) -> Result<XlmLoan, MarketError> {
        if storage::is_paused(&env) {
            return Err(MarketError::Paused);
        }
        borrower.require_auth();
        if amount <= 0 || max_collateral_xlm <= 0 || max_interest < 0 {
            return Err(MarketError::InvalidAmount);
        }
        let new_avail = checked_sub_nonneg(
            storage::available(&env),
            amount,
            zekcap_protocol_types::ZekCapError::InsufficientLiquidity,
        )?;
        let policy = active_policy(&env)?;
        if amount > policy.max_principal {
            return Err(MarketError::InactivePolicy);
        }
        let prices = oracle::fresh_prices(&env, &storage::get_oracle(&env)?)?;
        let collateral =
            math::collateral_xlm(amount, policy.collateral_bps, prices.xlm, prices.debt)?;
        let interest = math::interest(amount, policy.apr_bps, policy.duration_seconds)?;
        if collateral > max_collateral_xlm || interest > max_interest {
            return Err(MarketError::SlippageExceeded);
        }

        let id = storage::take_next_loan_id(&env)?;
        let now = env.ledger().timestamp();
        let loan = XlmLoan {
            id,
            borrower: borrower.clone(),
            credit_id: signals.credit_id.clone(),
            principal: amount,
            interest,
            collateral_xlm: collateral,
            opened_at: now,
            due_at: now
                .checked_add(policy.duration_seconds)
                .ok_or(MarketError::Overflow)?,
            policy_version: policy.version,
            collateral_bps: policy.collateral_bps,
            xlm_price: prices.xlm,
            debt_price: prices.debt,
            status: XlmLoanStatus::Active,
        };
        storage::set_available(&env, new_avail);
        storage::set_outstanding(
            &env,
            checked_add_nonneg(storage::outstanding(&env), amount)?,
        );
        storage::set_locked_xlm(
            &env,
            checked_add_nonneg(storage::locked_xlm(&env), collateral)?,
        );
        storage::save_loan(&env, &loan);
        storage::extend_instance(&env);

        let market = env.current_contract_address();
        CreditControllerClient::new(&env, &storage::get_controller(&env)?)
            .authorize_and_reserve(&market, &id, &borrower, &amount, &proof, &signals);
        TokenClient::new(&env, &storage::get_collateral_asset(&env)?).transfer(
            &borrower,
            &market,
            &collateral,
        );
        TokenClient::new(&env, &storage::get_debt_asset(&env)?)
            .transfer(&market, &borrower, &amount);

        env.events().publish_event(&XlmLoanOpened {
            loan_id: id,
            borrower,
            credit_id: loan.credit_id.clone(),
            principal: amount,
            interest,
            collateral_xlm: collateral,
            xlm_price: prices.xlm,
            debt_price: prices.debt,
            due_at: loan.due_at,
        });
        Ok(loan)
    }

    /// Full repayment of principal plus fixed interest. Needs no oracle and works while paused.
    pub fn repay(env: Env, borrower: Address, loan_id: u64) -> Result<XlmLoan, MarketError> {
        borrower.require_auth();
        let mut loan = storage::get_loan(&env, loan_id)?;
        if loan.status != XlmLoanStatus::Active {
            return Err(MarketError::InvalidState);
        }
        if loan.borrower != borrower {
            return Err(MarketError::Unauthorized);
        }
        let due = checked_add_nonneg(loan.principal, loan.interest)?;
        storage::set_available(&env, checked_add_nonneg(storage::available(&env), due)?);
        storage::set_outstanding(
            &env,
            checked_sub_nonneg(
                storage::outstanding(&env),
                loan.principal,
                zekcap_protocol_types::ZekCapError::InvalidState,
            )?,
        );
        storage::set_locked_xlm(
            &env,
            checked_sub_nonneg(
                storage::locked_xlm(&env),
                loan.collateral_xlm,
                zekcap_protocol_types::ZekCapError::InvalidState,
            )?,
        );
        loan.status = XlmLoanStatus::Repaid;
        storage::save_loan(&env, &loan);
        storage::extend_instance(&env);

        let market = env.current_contract_address();
        TokenClient::new(&env, &storage::get_debt_asset(&env)?).transfer(&borrower, &market, &due);
        TokenClient::new(&env, &storage::get_collateral_asset(&env)?).transfer(
            &market,
            &borrower,
            &loan.collateral_xlm,
        );
        CreditControllerClient::new(&env, &storage::get_controller(&env)?)
            .release(&market, &loan_id, &false);
        env.events().publish_event(&XlmLoanRepaid {
            loan_id,
            borrower,
            paid: due,
            collateral_returned: loan.collateral_xlm,
        });
        Ok(loan)
    }

    /// Adds XLM to an active loan to move it away from liquidation.
    pub fn add_collateral(
        env: Env,
        borrower: Address,
        loan_id: u64,
        amount: i128,
    ) -> Result<XlmLoan, MarketError> {
        borrower.require_auth();
        if amount <= 0 {
            return Err(MarketError::InvalidAmount);
        }
        let mut loan = storage::get_loan(&env, loan_id)?;
        if loan.status != XlmLoanStatus::Active {
            return Err(MarketError::InvalidState);
        }
        if loan.borrower != borrower {
            return Err(MarketError::Unauthorized);
        }
        loan.collateral_xlm = checked_add_nonneg(loan.collateral_xlm, amount)?;
        storage::set_locked_xlm(&env, checked_add_nonneg(storage::locked_xlm(&env), amount)?);
        storage::save_loan(&env, &loan);
        storage::extend_instance(&env);
        TokenClient::new(&env, &storage::get_collateral_asset(&env)?).transfer(
            &borrower,
            env.current_contract_address(),
            &amount,
        );
        env.events().publish_event(&CollateralAdded {
            loan_id,
            amount,
            collateral_xlm: loan.collateral_xlm,
        });
        Ok(loan)
    }

    pub fn health(env: Env, loan_id: u64) -> Result<Health, MarketError> {
        let loan = storage::get_loan(&env, loan_id)?;
        if loan.status != XlmLoanStatus::Active {
            return Err(MarketError::InvalidState);
        }
        let prices = oracle::fresh_prices(&env, &storage::get_oracle(&env)?)?;
        let ratio = math::health_bps(loan.collateral_xlm, loan.principal, prices.xlm, prices.debt)?;
        let maintenance = storage::get_maintenance_bps(&env);
        let overdue = env.ledger().timestamp() > loan.due_at;
        Ok(Health {
            ratio_bps: ratio,
            maintenance_bps: maintenance,
            overdue,
            liquidatable: overdue || ratio < maintenance as i128,
            xlm_price: prices.xlm,
            debt_price: prices.debt,
        })
    }

    /// Permissionless sale of the whole XLM lot when the loan is overdue or below maintenance.
    /// The buyer pays the oracle value minus 5% in the debt token; the pool takes principal and
    /// interest first, the rest goes to the borrower. A shortfall is booked as a pool loss.
    pub fn liquidate(
        env: Env,
        buyer: Address,
        loan_id: u64,
        max_payment: i128,
    ) -> Result<XlmLoan, MarketError> {
        buyer.require_auth();
        let mut loan = storage::get_loan(&env, loan_id)?;
        if loan.status != XlmLoanStatus::Active {
            return Err(MarketError::InvalidState);
        }
        let prices = oracle::fresh_prices(&env, &storage::get_oracle(&env)?)?;
        let ratio = math::health_bps(loan.collateral_xlm, loan.principal, prices.xlm, prices.debt)?;
        let overdue = env.ledger().timestamp() > loan.due_at;
        if !overdue && ratio >= storage::get_maintenance_bps(&env) as i128 {
            return Err(MarketError::NotLiquidatable);
        }
        let bid = math::liquidation_bid(loan.collateral_xlm, prices.xlm, prices.debt)?;
        if bid <= 0 {
            return Err(MarketError::InvalidAmount);
        }
        if bid > max_payment {
            return Err(MarketError::SlippageExceeded);
        }
        let (to_pool, surplus, loss) = math::waterfall(bid, loan.principal, loan.interest)?;

        storage::set_available(&env, checked_add_nonneg(storage::available(&env), to_pool)?);
        storage::set_outstanding(
            &env,
            checked_sub_nonneg(
                storage::outstanding(&env),
                loan.principal,
                zekcap_protocol_types::ZekCapError::InvalidState,
            )?,
        );
        storage::set_locked_xlm(
            &env,
            checked_sub_nonneg(
                storage::locked_xlm(&env),
                loan.collateral_xlm,
                zekcap_protocol_types::ZekCapError::InvalidState,
            )?,
        );
        loan.status = if overdue {
            XlmLoanStatus::Defaulted
        } else {
            XlmLoanStatus::Liquidated
        };
        storage::save_loan(&env, &loan);

        let market = env.current_contract_address();
        let debt = TokenClient::new(&env, &storage::get_debt_asset(&env)?);
        debt.transfer(&buyer, &market, &bid);
        TokenClient::new(&env, &storage::get_collateral_asset(&env)?).transfer(
            &market,
            &buyer,
            &loan.collateral_xlm,
        );
        if surplus > 0 {
            // A borrower whose trustline was removed must not block the sale: keep it claimable.
            let pushed = debt
                .try_transfer(&market, &loan.borrower, &surplus)
                .is_ok_and(|r| r.is_ok());
            if !pushed {
                storage::set_claimable(
                    &env,
                    &loan.borrower,
                    checked_add_nonneg(storage::claimable(&env, &loan.borrower), surplus)?,
                );
                storage::set_claimable_total(
                    &env,
                    checked_add_nonneg(storage::claimable_total(&env), surplus)?,
                );
            }
        }
        storage::extend_instance(&env);
        // Only a principal shortfall counts as a default and freezes the credit ID.
        CreditControllerClient::new(&env, &storage::get_controller(&env)?).release(
            &market,
            &loan_id,
            &(loss > 0),
        );

        env.events().publish_event(&XlmLoanLiquidated {
            loan_id,
            buyer,
            overdue,
            collateral_sold: loan.collateral_xlm,
            bid,
            to_pool,
            surplus,
            principal_loss: loss,
        });
        Ok(loan)
    }

    pub fn claim_surplus(env: Env, borrower: Address) -> Result<i128, MarketError> {
        borrower.require_auth();
        let amount = storage::claimable(&env, &borrower);
        if amount <= 0 {
            return Err(MarketError::InvalidState);
        }
        storage::set_claimable(&env, &borrower, 0);
        storage::set_claimable_total(&env, storage::claimable_total(&env) - amount);
        TokenClient::new(&env, &storage::get_debt_asset(&env)?).transfer(
            &env.current_contract_address(),
            &borrower,
            &amount,
        );
        Ok(amount)
    }

    pub fn get_loan(env: Env, loan_id: u64) -> Result<XlmLoan, MarketError> {
        storage::get_loan(&env, loan_id)
    }

    pub fn get_pool(env: Env) -> Result<XlmPoolState, MarketError> {
        Ok(XlmPoolState {
            debt_asset: storage::get_debt_asset(&env)?,
            collateral_asset: storage::get_collateral_asset(&env)?,
            oracle: storage::get_oracle(&env)?,
            available_liquidity: storage::available(&env),
            outstanding_principal: storage::outstanding(&env),
            total_shares: storage::total_shares(&env),
            locked_xlm_total: storage::locked_xlm(&env),
            maintenance_bps: storage::get_maintenance_bps(&env),
            paused: storage::is_paused(&env),
        })
    }

    pub fn get_shares(env: Env, lp: Address) -> i128 {
        storage::lp_shares(&env, &lp)
    }

    pub fn next_loan_id(env: Env) -> u64 {
        storage::next_loan_id(&env)
    }

    pub fn claimable_surplus(env: Env, borrower: Address) -> i128 {
        storage::claimable(&env, &borrower)
    }

    pub fn admin(env: Env) -> Result<Address, MarketError> {
        storage::get_admin(&env)
    }

    pub fn controller(env: Env) -> Result<Address, MarketError> {
        storage::get_controller(&env)
    }

    pub fn policy_registry(env: Env) -> Result<Address, MarketError> {
        storage::get_policy_registry(&env)
    }

    pub fn oracle(env: Env) -> Result<Address, MarketError> {
        storage::get_oracle(&env)
    }

    pub fn extend_ttl(env: Env) {
        storage::extend_instance(&env);
    }
}

#[cfg(test)]
mod tests;
