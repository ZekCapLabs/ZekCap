#![no_std]
//! One debt asset against native XLM collateral (spec 9, ADR 0005). The market holds the XLM and
//! the loan records; the paired `lending-vault` holds the debt token; `credit-controller-v3`
//! decides who may borrow. Repayment needs no oracle; sales and price triggers need fresh prices.

#[cfg(feature = "contract")]
use soroban_sdk::{contract, contractimpl};
use soroban_sdk::{contractevent, contracttype, token, Address, Env, Vec};
use zekcap_fixed_point::v3::{
    health_bps, liquidation_bid, required_xlm, reserve, simple_interest, usd_ceil, usd_floor,
};
use zekcap_interfaces::v3::{
    CreditControllerV3Client, LendingVaultClient, OracleRouterClient, TierPolicyRegistryClient,
};
use zekcap_protocol_types::v3::{
    BorrowRequest, HealthV3, LiquidationTrigger, LoanState, LoanV3, PublicSignalsV3, QuoteV3,
    TierPolicy, UsdPrice, V3Error,
};
use zekcap_protocol_types::Groth16Proof;

const TTL_THRESHOLD: u32 = 120_960;
const INSTANCE_EXTEND_TO: u32 = 518_400;
const PERSISTENT_EXTEND_TO: u32 = 2_592_000;
pub const XLM_DECIMALS: u32 = 7;
pub const MAX_DISCOUNT_BPS: u32 = 1_000;
/// Per-borrower index cap; reads are paginated.
pub const MAX_LOANS_PER_BORROWER: u32 = 200;

#[derive(Clone, Debug, Eq, PartialEq)]
#[contracttype]
pub struct MarketConfig {
    pub admin: Address,
    pub controller: Address,
    pub vault: Address,
    pub oracle_router: Address,
    pub tier_registry: Address,
    pub xlm: Address,
    pub debt: Address,
    pub debt_decimals: u32,
    pub discount_bps: u32,
    pub cure_seconds: u64,
}

/// Principal still owed after a sale. Kept apart from the loan record, which never changes once
/// terminal (spec 9).
#[derive(Clone, Debug, Eq, PartialEq)]
#[contracttype]
pub struct RecoveryClaim {
    pub loan_id: u64,
    pub owed: i128,
    pub paid: i128,
}

#[derive(Clone)]
#[contracttype]
enum Key {
    Config,
    Paused,
    NextLoanId,
    LockedXlm,
    Loan(u64),
    BorrowerLoans(Address),
    Recovery(u64),
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct LoanOpenedV3 {
    #[topic]
    pub borrower: Address,
    pub loan_id: u64,
    pub tier_id: u32,
    pub principal: i128,
    pub interest: i128,
    pub premium: i128,
    pub reserve: i128,
    pub locked_xlm: i128,
    pub due_at: u64,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct LoanRepaidV3 {
    #[topic]
    pub borrower: Address,
    pub loan_id: u64,
    pub payer: Address,
    pub amount: i128,
    pub late: bool,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CollateralAdded {
    pub loan_id: u64,
    pub amount: i128,
    pub locked_xlm: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct LiquidationStarted {
    pub loan_id: u64,
    pub trigger: LiquidationTrigger,
    pub health_bps: i128,
    pub sale_after: u64,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct LiquidationCancelled {
    pub loan_id: u64,
    pub health_bps: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct LoanSoldV3 {
    #[topic]
    pub buyer: Address,
    pub loan_id: u64,
    pub bid: i128,
    pub locked_xlm: i128,
    pub junior_payout: i128,
    pub senior_loss: i128,
    pub surplus: i128,
    pub shortfall: i128,
    pub overdue: bool,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RecoveryPaid {
    pub loan_id: u64,
    pub amount: i128,
    pub shortfall: i128,
}

fn bump(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, INSTANCE_EXTEND_TO);
}

fn config(env: &Env) -> Result<MarketConfig, V3Error> {
    env.storage()
        .instance()
        .get(&Key::Config)
        .ok_or(V3Error::NotInitialized)
}

fn is_discoverable_obligation(env: &Env, loan_id: u64) -> bool {
    let Some(existing) = env
        .storage()
        .persistent()
        .get::<_, LoanV3>(&Key::Loan(loan_id))
    else {
        return false;
    };
    if matches!(existing.state, LoanState::Active | LoanState::Liquidating) {
        return true;
    }
    existing.shortfall > 0
        && env
            .storage()
            .persistent()
            .get::<_, RecoveryClaim>(&Key::Recovery(loan_id))
            .map(|rec| rec.owed > 0)
            .unwrap_or(false)
}

fn load(env: &Env, id: u64) -> Result<LoanV3, V3Error> {
    let k = Key::Loan(id);
    let l: LoanV3 = env
        .storage()
        .persistent()
        .get(&k)
        .ok_or(V3Error::InvalidState)?;
    env.storage()
        .persistent()
        .extend_ttl(&k, TTL_THRESHOLD, PERSISTENT_EXTEND_TO);
    Ok(l)
}

fn save(env: &Env, l: &LoanV3) {
    let k = Key::Loan(l.id);
    env.storage().persistent().set(&k, l);
    env.storage()
        .persistent()
        .extend_ttl(&k, TTL_THRESHOLD, PERSISTENT_EXTEND_TO);
}

fn locked_total(env: &Env) -> i128 {
    env.storage().instance().get(&Key::LockedXlm).unwrap_or(0)
}

fn set_locked_total(env: &Env, v: i128) {
    env.storage().instance().set(&Key::LockedXlm, &v);
}

fn prices(env: &Env, c: &MarketConfig) -> Result<(UsdPrice, UsdPrice), V3Error> {
    // Keep the router's typed reason (stale, skew) so the UI can show it.
    match OracleRouterClient::new(env, &c.oracle_router).try_pair(&c.xlm, &c.debt) {
        Ok(Ok(v)) => Ok(v),
        Err(Ok(e)) => Err(e),
        _ => Err(V3Error::OracleUnavailable),
    }
}

fn active_policy(env: &Env, c: &MarketConfig, tier_id: u32) -> Result<TierPolicy, V3Error> {
    TierPolicyRegistryClient::new(env, &c.tier_registry)
        .try_get_active(&env.current_contract_address(), &tier_id)
        .map_err(|_| V3Error::InactivePolicy)?
        .map_err(|_| V3Error::InactivePolicy)
}

fn build_quote(
    env: &Env,
    c: &MarketConfig,
    tier_id: u32,
    principal: i128,
    duration: u64,
) -> Result<QuoteV3, V3Error> {
    if principal <= 0 {
        return Err(V3Error::InvalidAmount);
    }
    let p = active_policy(env, c, tier_id)?;
    let t = &p.terms;
    if duration < t.min_duration || duration > t.max_duration {
        return Err(V3Error::InvalidTerms);
    }
    let (px, pa) = prices(env, c)?;
    let required = required_xlm(
        principal,
        pa.micros,
        c.debt_decimals,
        px.micros,
        XLM_DECIMALS,
        t.collateral_bps,
    )?;
    let res = reserve(principal, t.collateral_bps)?;
    let interest = simple_interest(principal, t.apr_bps, duration)?;
    let premium = simple_interest(res, t.guarantee_apr_bps, duration)?;
    if premium >= principal {
        return Err(V3Error::InvalidTerms);
    }
    Ok(QuoteV3 {
        tier_id,
        principal,
        duration,
        required_xlm: required,
        reserve: res,
        interest,
        premium,
        net: principal - premium,
        total_due: principal + interest,
        request_usd: usd_ceil(principal + interest, pa.micros, c.debt_decimals)?,
        collateral_bps: t.collateral_bps,
        maintenance_bps: t.maintenance_bps,
        policy_version: p.version,
        policy_hash: p.hash,
        xlm_price: px.micros,
        debt_price: pa.micros,
        price_timestamp: px.timestamp.min(pa.timestamp),
    })
}

fn health_of(
    env: &Env,
    c: &MarketConfig,
    l: &LoanV3,
    px: i128,
    pa: i128,
) -> Result<HealthV3, V3Error> {
    let collateral_usd = usd_floor(l.locked_xlm, px, XLM_DECIMALS)?;
    let principal_usd = usd_ceil(l.principal, pa, c.debt_decimals)?;
    let total_due_usd = usd_ceil(l.principal + l.interest, pa, c.debt_decimals)?;
    let h = health_bps(collateral_usd, principal_usd)?;
    let overdue = env.ledger().timestamp() > l.due_at;
    Ok(HealthV3 {
        collateral_usd,
        principal_usd,
        total_due_usd,
        health_bps: h,
        maintenance_bps: l.maintenance_bps,
        liquidatable: overdue || h < l.maintenance_bps as i128,
        overdue,
    })
}

fn xlm_out(env: &Env, c: &MarketConfig, to: &Address, amount: i128) {
    if amount > 0 {
        token::Client::new(env, &c.xlm).transfer(&env.current_contract_address(), to, &amount);
    }
}

#[cfg(feature = "contract")]
#[contract]
pub struct LendingMarketV3;

#[cfg(feature = "contract")]
#[contractimpl]
impl LendingMarketV3 {
    #[allow(clippy::too_many_arguments)]
    pub fn __constructor(
        env: Env,
        admin: Address,
        controller: Address,
        vault: Address,
        oracle_router: Address,
        tier_registry: Address,
        xlm: Address,
        debt: Address,
        debt_decimals: u32,
        discount_bps: u32,
        cure_seconds: u64,
    ) -> Result<(), V3Error> {
        if discount_bps == 0
            || discount_bps > MAX_DISCOUNT_BPS
            || debt_decimals > 18
            || cure_seconds > 86_400
        {
            return Err(V3Error::InvalidTerms);
        }
        let c = MarketConfig {
            admin,
            controller,
            vault,
            oracle_router,
            tier_registry,
            xlm,
            debt,
            debt_decimals,
            discount_bps,
            cure_seconds,
        };
        env.storage().instance().set(&Key::Config, &c);
        env.storage().instance().set(&Key::Paused, &false);
        env.storage().instance().set(&Key::NextLoanId, &1u64);
        bump(&env);
        Ok(())
    }

    /// Stops new loans only. Repayment, top-ups, liquidation and recovery keep working.
    pub fn set_paused(env: Env, paused: bool) -> Result<(), V3Error> {
        config(&env)?.admin.require_auth();
        env.storage().instance().set(&Key::Paused, &paused);
        bump(&env);
        Ok(())
    }

    /// Read-only. A quote is neither a reservation nor an approval; `borrow` recomputes it.
    pub fn quote(
        env: Env,
        tier_id: u32,
        principal: i128,
        duration: u64,
    ) -> Result<QuoteV3, V3Error> {
        build_quote(&env, &config(&env)?, tier_id, principal, duration)
    }

    pub fn borrow(
        env: Env,
        borrower: Address,
        request: BorrowRequest,
        proof: Groth16Proof,
        signals: PublicSignalsV3,
    ) -> Result<LoanV3, V3Error> {
        if env.storage().instance().get(&Key::Paused).unwrap_or(false) {
            return Err(V3Error::Paused);
        }
        borrower.require_auth();
        let c = config(&env)?;
        let now = env.ledger().timestamp();
        if request.quote_expiry < now {
            return Err(V3Error::QuoteExpired);
        }
        let q = build_quote(
            &env,
            &c,
            request.tier_id,
            request.principal,
            request.duration,
        )?;
        if q.required_xlm > request.max_xlm
            || q.interest > request.max_interest
            || q.premium > request.max_premium
            || q.net < request.min_net
        {
            return Err(V3Error::SlippageExceeded);
        }
        let id: u64 = env.storage().instance().get(&Key::NextLoanId).unwrap_or(1);
        env.storage().instance().set(&Key::NextLoanId, &(id + 1));

        let me = env.current_contract_address();
        let r = CreditControllerV3Client::new(&env, &c.controller)
            .authorize_and_reserve(&me, &id, &borrower, &request, &proof, &signals);
        if r.interest != q.interest || r.policy_version != q.policy_version {
            return Err(V3Error::InvalidTerms);
        }
        token::Client::new(&env, &c.xlm).transfer(&borrower, &me, &q.required_xlm);
        LendingVaultClient::new(&env, &c.vault).fund_loan(
            &id,
            &borrower,
            &q.principal,
            &q.reserve,
            &q.premium,
        );

        let l = LoanV3 {
            id,
            credit_id: r.credit_id,
            borrower: borrower.clone(),
            tier_id: q.tier_id,
            principal: q.principal,
            interest: q.interest,
            premium: q.premium,
            net_received: q.net,
            reserve: q.reserve,
            locked_xlm: q.required_xlm,
            collateral_bps: q.collateral_bps,
            maintenance_bps: q.maintenance_bps,
            origination_debt_price: q.debt_price,
            origination_xlm_price: q.xlm_price,
            booked_usd: r.booked_usd,
            opened_at: now,
            due_at: r.due_at,
            policy_version: q.policy_version,
            state: LoanState::Active,
            trigger: LiquidationTrigger::None,
            liquidation_started_at: 0,
            settled_at: 0,
            recovered: 0,
            senior_loss: 0,
            junior_loss: 0,
            shortfall: 0,
        };
        save(&env, &l);
        set_locked_total(&env, locked_total(&env) + q.required_xlm);
        let bk = Key::BorrowerLoans(borrower.clone());
        let mut ids: Vec<u64> = env
            .storage()
            .persistent()
            .get(&bk)
            .unwrap_or(Vec::new(&env));
        if ids.len() >= MAX_LOANS_PER_BORROWER {
            // Only trim settled obligations that carry no open recovery claim.
            let evict_idx = (0..ids.len())
                .find(|&i| !is_discoverable_obligation(&env, ids.get(i).unwrap()))
                .ok_or(V3Error::TooManyLoans)?;
            ids.remove(evict_idx);
        }
        if !ids.contains(id) {
            ids.push_back(id);
        }
        env.storage().persistent().set(&bk, &ids);
        env.storage()
            .persistent()
            .extend_ttl(&bk, TTL_THRESHOLD, PERSISTENT_EXTEND_TO);
        bump(&env);
        env.events().publish_event(&LoanOpenedV3 {
            borrower,
            loan_id: id,
            tier_id: l.tier_id,
            principal: l.principal,
            interest: l.interest,
            premium: l.premium,
            reserve: l.reserve,
            locked_xlm: l.locked_xlm,
            due_at: l.due_at,
        });
        Ok(l)
    }

    /// Full repayment of principal plus fixed interest, by the borrower or any payer who signs.
    /// Works until the collateral is sold; the XLM always goes back to the borrower.
    pub fn repay(env: Env, payer: Address, loan_id: u64) -> Result<LoanV3, V3Error> {
        payer.require_auth();
        let c = config(&env)?;
        let mut l = load(&env, loan_id)?;
        if !matches!(l.state, LoanState::Active | LoanState::Liquidating) {
            return Err(V3Error::InvalidState);
        }
        LendingVaultClient::new(&env, &c.vault).receive_repayment(
            &loan_id,
            &payer,
            &l.principal,
            &l.interest,
        );
        CreditControllerV3Client::new(&env, &c.controller)
            .record_repayment(&env.current_contract_address(), &loan_id);
        let now = env.ledger().timestamp();
        let late = now > l.due_at;
        let xlm = l.locked_xlm;
        l.state = LoanState::Repaid;
        l.settled_at = now;
        l.recovered = l.principal + l.interest;
        save(&env, &l);
        set_locked_total(&env, locked_total(&env) - xlm);
        xlm_out(&env, &c, &l.borrower, xlm);
        bump(&env);
        env.events().publish_event(&LoanRepaidV3 {
            borrower: l.borrower.clone(),
            loan_id,
            payer,
            amount: l.principal + l.interest,
            late,
        });
        Ok(l)
    }

    /// More XLM against an open loan. Earns no history credit.
    pub fn add_collateral(env: Env, loan_id: u64, amount: i128) -> Result<LoanV3, V3Error> {
        if amount <= 0 {
            return Err(V3Error::InvalidAmount);
        }
        let c = config(&env)?;
        let mut l = load(&env, loan_id)?;
        if !matches!(l.state, LoanState::Active | LoanState::Liquidating) {
            return Err(V3Error::InvalidState);
        }
        l.borrower.require_auth();
        token::Client::new(&env, &c.xlm).transfer(
            &l.borrower,
            env.current_contract_address(),
            &amount,
        );
        l.locked_xlm = l.locked_xlm.checked_add(amount).ok_or(V3Error::Overflow)?;
        save(&env, &l);
        set_locked_total(&env, locked_total(&env) + amount);
        bump(&env);
        env.events().publish_event(&CollateralAdded {
            loan_id,
            amount,
            locked_xlm: l.locked_xlm,
        });
        Ok(l)
    }

    pub fn health(env: Env, loan_id: u64) -> Result<HealthV3, V3Error> {
        let c = config(&env)?;
        let l = load(&env, loan_id)?;
        let (px, pa) = prices(&env, &c)?;
        health_of(&env, &c, &l, px.micros, pa.micros)
    }

    /// Permissionless. Past due needs no oracle and the sale may follow at once; below maintenance
    /// needs a fresh price and opens a cure window.
    pub fn start_liquidation(env: Env, loan_id: u64) -> Result<LoanV3, V3Error> {
        let c = config(&env)?;
        let mut l = load(&env, loan_id)?;
        if l.state != LoanState::Active {
            return Err(V3Error::InvalidState);
        }
        let now = env.ledger().timestamp();
        let (trigger, h, sale_after) = if now > l.due_at {
            (LiquidationTrigger::Overdue, 0, now)
        } else {
            let (px, pa) = prices(&env, &c)?;
            let hv = health_of(&env, &c, &l, px.micros, pa.micros)?;
            if !hv.liquidatable {
                return Err(V3Error::NotLiquidatable);
            }
            (
                LiquidationTrigger::Price,
                hv.health_bps,
                now + c.cure_seconds,
            )
        };
        l.state = LoanState::Liquidating;
        l.trigger = trigger;
        l.liquidation_started_at = now;
        save(&env, &l);
        CreditControllerV3Client::new(&env, &c.controller).set_liquidating(
            &env.current_contract_address(),
            &loan_id,
            &true,
        );
        bump(&env);
        env.events().publish_event(&LiquidationStarted {
            loan_id,
            trigger,
            health_bps: h,
            sale_after,
        });
        Ok(l)
    }

    /// Permissionless. Returns a price-triggered loan to `Active` when it is not past due and is
    /// back at or above maintenance at a fresh price.
    pub fn cancel_liquidation(env: Env, loan_id: u64) -> Result<LoanV3, V3Error> {
        let c = config(&env)?;
        let mut l = load(&env, loan_id)?;
        if l.state != LoanState::Liquidating {
            return Err(V3Error::InvalidState);
        }
        let (px, pa) = prices(&env, &c)?;
        let h = health_of(&env, &c, &l, px.micros, pa.micros)?;
        if h.liquidatable {
            return Err(V3Error::InvalidState);
        }
        l.state = LoanState::Active;
        l.trigger = LiquidationTrigger::None;
        l.liquidation_started_at = 0;
        save(&env, &l);
        CreditControllerV3Client::new(&env, &c.controller).set_liquidating(
            &env.current_contract_address(),
            &loan_id,
            &false,
        );
        bump(&env);
        env.events().publish_event(&LiquidationCancelled {
            loan_id,
            health_bps: h.health_bps,
        });
        Ok(l)
    }

    /// Permissionless sale of the whole XLM lot at the oracle price minus the discount. The buyer
    /// pays in the debt token into the vault first; then the XLM moves.
    pub fn settle_liquidation(
        env: Env,
        buyer: Address,
        loan_id: u64,
        max_payment: i128,
        min_xlm: i128,
    ) -> Result<LoanV3, V3Error> {
        buyer.require_auth();
        let c = config(&env)?;
        let mut l = load(&env, loan_id)?;
        if l.state != LoanState::Liquidating {
            return Err(V3Error::InvalidState);
        }
        let now = env.ledger().timestamp();
        let overdue = now > l.due_at;
        let (px, pa) = prices(&env, &c)?;
        if !overdue {
            if now < l.liquidation_started_at + c.cure_seconds {
                return Err(V3Error::CurePeriod);
            }
            if !health_of(&env, &c, &l, px.micros, pa.micros)?.liquidatable {
                return Err(V3Error::NotLiquidatable);
            }
        }
        let bid = liquidation_bid(
            l.locked_xlm,
            px.micros,
            XLM_DECIMALS,
            pa.micros,
            c.debt_decimals,
            c.discount_bps,
        )?;
        if bid <= 0 {
            return Err(V3Error::DustBid);
        }
        if bid > max_payment || l.locked_xlm < min_xlm {
            return Err(V3Error::SlippageExceeded);
        }
        let out = LendingVaultClient::new(&env, &c.vault).settle_sale(
            &loan_id,
            &buyer,
            &bid,
            &l.principal,
            &l.interest,
            &l.borrower,
        );
        let me = env.current_contract_address();
        CreditControllerV3Client::new(&env, &c.controller).record_sale(
            &me,
            &loan_id,
            &overdue,
            &out.shortfall,
        );
        let xlm = l.locked_xlm;
        l.state = if overdue {
            LoanState::Defaulted
        } else {
            LoanState::Liquidated
        };
        l.settled_at = now;
        l.recovered = out.recovered_principal + out.recovered_interest;
        l.senior_loss = out.senior_loss;
        l.junior_loss = out.junior_payout;
        l.shortfall = out.shortfall;
        save(&env, &l);
        if out.shortfall > 0 {
            let k = Key::Recovery(loan_id);
            env.storage().persistent().set(
                &k,
                &RecoveryClaim {
                    loan_id,
                    owed: out.shortfall,
                    paid: 0,
                },
            );
            env.storage()
                .persistent()
                .extend_ttl(&k, TTL_THRESHOLD, PERSISTENT_EXTEND_TO);
        }
        set_locked_total(&env, locked_total(&env) - xlm);
        xlm_out(&env, &c, &buyer, xlm);
        bump(&env);
        env.events().publish_event(&LoanSoldV3 {
            buyer,
            loan_id,
            bid,
            locked_xlm: xlm,
            junior_payout: out.junior_payout,
            senior_loss: out.senior_loss,
            surplus: out.surplus,
            shortfall: out.shortfall,
            overdue,
        });
        Ok(l)
    }

    /// A real payment against the principal still owed after a sale. Clears the borrower's
    /// default block in the controller once the shortfall reaches zero.
    pub fn resolve_default(
        env: Env,
        payer: Address,
        loan_id: u64,
        amount: i128,
    ) -> Result<RecoveryClaim, V3Error> {
        payer.require_auth();
        let c = config(&env)?;
        let k = Key::Recovery(loan_id);
        let mut claim: RecoveryClaim = env
            .storage()
            .persistent()
            .get(&k)
            .ok_or(V3Error::InvalidState)?;
        if amount <= 0 || amount > claim.owed {
            return Err(V3Error::InvalidAmount);
        }
        let left =
            LendingVaultClient::new(&env, &c.vault).receive_recovery(&loan_id, &payer, &amount);
        CreditControllerV3Client::new(&env, &c.controller).record_recovery(
            &env.current_contract_address(),
            &loan_id,
            &amount,
        );
        claim.owed = left;
        claim.paid += amount;
        env.storage().persistent().set(&k, &claim);
        env.storage()
            .persistent()
            .extend_ttl(&k, TTL_THRESHOLD, PERSISTENT_EXTEND_TO);
        bump(&env);
        env.events().publish_event(&RecoveryPaid {
            loan_id,
            amount,
            shortfall: left,
        });
        Ok(claim)
    }

    pub fn get_recovery(env: Env, loan_id: u64) -> Option<RecoveryClaim> {
        env.storage().persistent().get(&Key::Recovery(loan_id))
    }

    pub fn get_loan(env: Env, loan_id: u64) -> Result<LoanV3, V3Error> {
        load(&env, loan_id)
    }

    pub fn get_loans_of(env: Env, borrower: Address, start: u32, limit: u32) -> Vec<LoanV3> {
        let ids: Vec<u64> = env
            .storage()
            .persistent()
            .get(&Key::BorrowerLoans(borrower))
            .unwrap_or(Vec::new(&env));
        let mut out = Vec::new(&env);
        let end = ids.len().min(start.saturating_add(limit.min(50)));
        for i in start..end {
            if let Ok(l) = load(&env, ids.get(i).unwrap()) {
                out.push_back(l);
            }
        }
        out
    }

    pub fn get_config(env: Env) -> Result<MarketConfig, V3Error> {
        config(&env)
    }

    pub fn locked_xlm(env: Env) -> i128 {
        locked_total(&env)
    }

    pub fn next_loan_id(env: Env) -> u64 {
        env.storage().instance().get(&Key::NextLoanId).unwrap_or(1)
    }

    pub fn is_paused(env: Env) -> bool {
        env.storage().instance().get(&Key::Paused).unwrap_or(false)
    }

    pub fn extend_ttl(env: Env) {
        bump(&env);
    }

    pub fn extend_loan_ttl(env: Env, loan_id: u64) {
        let store = env.storage().persistent();
        for k in [Key::Loan(loan_id), Key::Recovery(loan_id)] {
            if store.has(&k) {
                store.extend_ttl(&k, TTL_THRESHOLD, PERSISTENT_EXTEND_TO);
            }
        }
        bump(&env);
    }

    pub fn extend_borrower_ttl(env: Env, borrower: Address) {
        let bk = Key::BorrowerLoans(borrower);
        if env.storage().persistent().has(&bk) {
            env.storage()
                .persistent()
                .extend_ttl(&bk, TTL_THRESHOLD, PERSISTENT_EXTEND_TO);
        }
        bump(&env);
    }
}

/// Liquidation sale bid preview for a loan at given prices (UI helper, same math as the sale).
pub fn preview_bid(
    locked_xlm: i128,
    xlm_price: i128,
    debt_price: i128,
    debt_decimals: u32,
    discount_bps: u32,
) -> Result<i128, V3Error> {
    liquidation_bid(
        locked_xlm,
        xlm_price,
        XLM_DECIMALS,
        debt_price,
        debt_decimals,
        discount_bps,
    )
}

#[cfg(test)]
mod tests;
