#![no_std]
//! One debt token, two segregated tranches (spec 8). Senior (Lend) funds the gross principal and
//! earns loan interest; junior (Cover) reserves first-loss capital for 90% and 70% loans and earns
//! the guarantee premium. A reservation restricts junior cash, it is not a second asset.

#[cfg(feature = "contract")]
use soroban_sdk::{contract, contractimpl};
use soroban_sdk::{contractevent, contracttype, token, Address, Env};
use zekcap_fixed_point::v3::{assets_for_shares, shares_for_deposit};
use zekcap_protocol_types::v3::{SaleOutcome, Tranche, V3Error, VaultState};

const TTL_THRESHOLD: u32 = 120_960;
const INSTANCE_EXTEND_TO: u32 = 518_400;
const PERSISTENT_EXTEND_TO: u32 = 2_592_000;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[contracttype]
#[repr(u32)]
pub enum FundingStatus {
    Active = 0,
    Repaid = 1,
    Sold = 2,
    Recovered = 3,
}

#[derive(Clone, Debug, Eq, PartialEq)]
#[contracttype]
pub struct Funding {
    pub loan_id: u64,
    pub principal: i128,
    pub reserve: i128,
    pub premium: i128,
    pub status: FundingStatus,
    /// Uncompensated principal after a sale, senior part first.
    pub owed_senior: i128,
    pub owed_junior: i128,
}

#[derive(Clone)]
#[contracttype]
pub struct PositionKey {
    pub owner: Address,
    pub tranche: Tranche,
}

#[derive(Clone)]
#[contracttype]
enum Key {
    Admin,
    Asset,
    Market,
    State,
    DepositsPaused,
    ClaimableTotal,
    Position(PositionKey),
    Funding(u64),
    Claimable(Address),
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct VaultDeposited {
    #[topic]
    pub owner: Address,
    pub tranche: Tranche,
    pub amount: i128,
    pub shares: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct VaultRedeemed {
    #[topic]
    pub owner: Address,
    pub tranche: Tranche,
    pub shares: i128,
    pub amount: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct GuaranteeReserved {
    #[topic]
    pub loan_id: u64,
    pub reserve: i128,
    pub premium: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct GuaranteeReleased {
    #[topic]
    pub loan_id: u64,
    pub released: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct GuaranteePaid {
    #[topic]
    pub loan_id: u64,
    pub junior_payout: i128,
    pub senior_loss: i128,
}

fn inst<T: soroban_sdk::TryFromVal<Env, soroban_sdk::Val>>(
    env: &Env,
    k: &Key,
) -> Result<T, V3Error> {
    env.storage()
        .instance()
        .get(k)
        .ok_or(V3Error::NotInitialized)
}

fn state(env: &Env) -> VaultState {
    env.storage()
        .instance()
        .get(&Key::State)
        .unwrap_or_default()
}

fn save_state(env: &Env, s: &VaultState) {
    env.storage().instance().set(&Key::State, s);
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, INSTANCE_EXTEND_TO);
}

fn add(a: i128, b: i128) -> Result<i128, V3Error> {
    a.checked_add(b).ok_or(V3Error::Overflow)
}

fn sub(a: i128, b: i128) -> Result<i128, V3Error> {
    let r = a.checked_sub(b).ok_or(V3Error::Overflow)?;
    if r < 0 {
        return Err(V3Error::InvalidState);
    }
    Ok(r)
}

fn pget<T: soroban_sdk::TryFromVal<Env, soroban_sdk::Val>>(env: &Env, k: &Key) -> Option<T> {
    let v = env.storage().persistent().get(k);
    if v.is_some() {
        env.storage()
            .persistent()
            .extend_ttl(k, TTL_THRESHOLD, PERSISTENT_EXTEND_TO);
    }
    v
}

fn pset<T: soroban_sdk::IntoVal<Env, soroban_sdk::Val>>(env: &Env, k: &Key, v: &T) {
    env.storage().persistent().set(k, v);
    env.storage()
        .persistent()
        .extend_ttl(k, TTL_THRESHOLD, PERSISTENT_EXTEND_TO);
}

fn market_auth(env: &Env) -> Result<(), V3Error> {
    let m: Address = inst(env, &Key::Market)?;
    m.require_auth();
    Ok(())
}

pub fn senior_nav(s: &VaultState) -> i128 {
    s.senior_cash + s.senior_receivable
}

pub fn junior_nav(s: &VaultState) -> i128 {
    s.junior_cash
}

fn tranche_view(s: &VaultState, t: Tranche) -> (i128, i128, i128) {
    // (nav, supply, free cash)
    match t {
        Tranche::Senior => (senior_nav(s), s.senior_shares, s.senior_cash),
        Tranche::Junior => (
            junior_nav(s),
            s.junior_shares,
            s.junior_cash - s.junior_reserved,
        ),
    }
}

#[cfg(feature = "contract")]
#[contract]
pub struct LendingVault;

#[cfg(feature = "contract")]
#[contractimpl]
impl LendingVault {
    pub fn __constructor(env: Env, admin: Address, asset: Address) {
        let s = env.storage().instance();
        s.set(&Key::Admin, &admin);
        s.set(&Key::Asset, &asset);
        s.set(&Key::State, &VaultState::default());
        s.set(&Key::DepositsPaused, &false);
        s.set(&Key::ClaimableTotal, &0i128);
        s.extend_ttl(TTL_THRESHOLD, INSTANCE_EXTEND_TO);
    }

    /// Binds the one market allowed to fund and settle loans. Set once by `ctg wire`; repeating
    /// the same market is a no-op, a different market is refused.
    pub fn set_market(env: Env, market: Address) -> Result<(), V3Error> {
        let admin: Address = inst(&env, &Key::Admin)?;
        admin.require_auth();
        match env.storage().instance().get::<_, Address>(&Key::Market) {
            Some(m) if m == market => Ok(()),
            Some(_) => Err(V3Error::AlreadyInitialized),
            None => {
                env.storage().instance().set(&Key::Market, &market);
                Self::extend_ttl(env.clone());
                Ok(())
            }
        }
    }

    pub fn set_deposits_paused(env: Env, paused: bool) -> Result<(), V3Error> {
        let admin: Address = inst(&env, &Key::Admin)?;
        admin.require_auth();
        env.storage().instance().set(&Key::DepositsPaused, &paused);
        Self::extend_ttl(env);
        Ok(())
    }

    pub fn deposit(
        env: Env,
        owner: Address,
        tranche: Tranche,
        amount: i128,
        min_shares: i128,
    ) -> Result<i128, V3Error> {
        owner.require_auth();
        if amount <= 0 {
            return Err(V3Error::InvalidAmount);
        }
        if env
            .storage()
            .instance()
            .get(&Key::DepositsPaused)
            .unwrap_or(false)
        {
            return Err(V3Error::Paused);
        }
        let mut s = state(&env);
        let (nav, supply, _) = tranche_view(&s, tranche);
        if supply > 0 && nav == 0 {
            return Err(V3Error::Insolvent);
        }
        let shares = shares_for_deposit(amount, supply, nav)?;
        if shares <= 0 {
            return Err(V3Error::ZeroShares);
        }
        if shares < min_shares {
            return Err(V3Error::SlippageExceeded);
        }
        let asset: Address = inst(&env, &Key::Asset)?;
        token::Client::new(&env, &asset).transfer(&owner, env.current_contract_address(), &amount);
        match tranche {
            Tranche::Senior => {
                s.senior_cash = add(s.senior_cash, amount)?;
                s.senior_shares = add(s.senior_shares, shares)?;
            }
            Tranche::Junior => {
                s.junior_cash = add(s.junior_cash, amount)?;
                s.junior_shares = add(s.junior_shares, shares)?;
            }
        }
        let pk = Key::Position(PositionKey {
            owner: owner.clone(),
            tranche,
        });
        let held: i128 = pget(&env, &pk).unwrap_or(0);
        pset(&env, &pk, &add(held, shares)?);
        save_state(&env, &s);
        env.events().publish_event(&VaultDeposited {
            owner,
            tranche,
            amount,
            shares,
        });
        Ok(shares)
    }

    /// Pays only from free cash: never reserved junior cash, never principal still lent out.
    pub fn redeem(
        env: Env,
        owner: Address,
        tranche: Tranche,
        shares: i128,
        min_assets: i128,
    ) -> Result<i128, V3Error> {
        owner.require_auth();
        if shares <= 0 {
            return Err(V3Error::InvalidAmount);
        }
        let pk = Key::Position(PositionKey {
            owner: owner.clone(),
            tranche,
        });
        let held: i128 = pget(&env, &pk).unwrap_or(0);
        if shares > held {
            return Err(V3Error::InvalidAmount);
        }
        let mut s = state(&env);
        let (nav, supply, free) = tranche_view(&s, tranche);
        let amount = assets_for_shares(shares, supply, nav)?;
        if amount <= 0 {
            return Err(V3Error::ZeroShares);
        }
        if amount > free {
            return Err(V3Error::WithdrawalIlliquid);
        }
        if amount < min_assets {
            return Err(V3Error::SlippageExceeded);
        }
        match tranche {
            Tranche::Senior => {
                s.senior_cash = sub(s.senior_cash, amount)?;
                s.senior_shares = sub(s.senior_shares, shares)?;
            }
            Tranche::Junior => {
                s.junior_cash = sub(s.junior_cash, amount)?;
                s.junior_shares = sub(s.junior_shares, shares)?;
            }
        }
        pset(&env, &pk, &sub(held, shares)?);
        save_state(&env, &s);
        let asset: Address = inst(&env, &Key::Asset)?;
        token::Client::new(&env, &asset).transfer(&env.current_contract_address(), &owner, &amount);
        env.events().publish_event(&VaultRedeemed {
            owner,
            tranche,
            shares,
            amount,
        });
        Ok(amount)
    }

    /// Market-only. Lends `principal` from senior cash, reserves `reserve` of free junior cash,
    /// withholds `premium` for the junior tranche and sends `principal - premium` to the borrower.
    pub fn fund_loan(
        env: Env,
        loan_id: u64,
        borrower: Address,
        principal: i128,
        reserve: i128,
        premium: i128,
    ) -> Result<(), V3Error> {
        market_auth(&env)?;
        if principal <= 0
            || reserve < 0
            || premium < 0
            || premium >= principal
            || (reserve == 0 && premium != 0)
        {
            return Err(V3Error::InvalidAmount);
        }
        if pget::<Funding>(&env, &Key::Funding(loan_id)).is_some() {
            return Err(V3Error::DuplicateLoan);
        }
        let mut s = state(&env);
        if s.senior_cash < principal {
            return Err(V3Error::InsufficientSeniorLiquidity);
        }
        // Free junior cash is checked before the premium arrives: a premium never backs its own loan.
        if s.junior_cash - s.junior_reserved < reserve {
            return Err(V3Error::InsufficientReserve);
        }
        s.senior_cash = sub(s.senior_cash, principal)?;
        s.senior_receivable = add(s.senior_receivable, principal)?;
        s.junior_reserved = add(s.junior_reserved, reserve)?;
        s.junior_cash = add(s.junior_cash, premium)?;
        s.premiums_received = add(s.premiums_received, premium)?;
        s.active_loans += 1;
        pset(
            &env,
            &Key::Funding(loan_id),
            &Funding {
                loan_id,
                principal,
                reserve,
                premium,
                status: FundingStatus::Active,
                owed_senior: 0,
                owed_junior: 0,
            },
        );
        save_state(&env, &s);
        let asset: Address = inst(&env, &Key::Asset)?;
        token::Client::new(&env, &asset).transfer(
            &env.current_contract_address(),
            &borrower,
            &(principal - premium),
        );
        if reserve > 0 {
            env.events().publish_event(&GuaranteeReserved {
                loan_id,
                reserve,
                premium,
            });
        }
        Ok(())
    }

    /// Market-only. Takes `principal + interest` from the payer and releases the whole reserve.
    pub fn receive_repayment(
        env: Env,
        loan_id: u64,
        payer: Address,
        principal: i128,
        interest: i128,
    ) -> Result<(), V3Error> {
        market_auth(&env)?;
        let mut f: Funding = pget(&env, &Key::Funding(loan_id)).ok_or(V3Error::InvalidState)?;
        if f.status != FundingStatus::Active || f.principal != principal || interest < 0 {
            return Err(V3Error::InvalidState);
        }
        let asset: Address = inst(&env, &Key::Asset)?;
        token::Client::new(&env, &asset).transfer(
            &payer,
            env.current_contract_address(),
            &add(principal, interest)?,
        );
        let mut s = state(&env);
        s.senior_receivable = sub(s.senior_receivable, principal)?;
        s.senior_cash = add(s.senior_cash, add(principal, interest)?)?;
        s.interest_received = add(s.interest_received, interest)?;
        s.junior_reserved = sub(s.junior_reserved, f.reserve)?;
        s.active_loans -= 1;
        f.status = FundingStatus::Repaid;
        pset(&env, &Key::Funding(loan_id), &f);
        save_state(&env, &s);
        if f.reserve > 0 {
            env.events().publish_event(&GuaranteeReleased {
                loan_id,
                released: f.reserve,
            });
        }
        Ok(())
    }

    /// Market-only. The buyer pays `bid`; principal first, then the junior payout covers the
    /// principal gap up to the reserve, then interest, then the borrower gets the surplus.
    #[allow(clippy::too_many_arguments)]
    pub fn settle_sale(
        env: Env,
        loan_id: u64,
        buyer: Address,
        bid: i128,
        principal: i128,
        interest: i128,
        borrower: Address,
    ) -> Result<SaleOutcome, V3Error> {
        market_auth(&env)?;
        let mut f: Funding = pget(&env, &Key::Funding(loan_id)).ok_or(V3Error::InvalidState)?;
        if f.status != FundingStatus::Active || f.principal != principal || bid <= 0 || interest < 0
        {
            return Err(V3Error::InvalidState);
        }
        let asset: Address = inst(&env, &Key::Asset)?;
        let tok = token::Client::new(&env, &asset);
        tok.transfer(&buyer, env.current_contract_address(), &bid);

        let recovered_principal = bid.min(principal);
        let rest = bid - recovered_principal;
        let recovered_interest = rest.min(interest);
        let surplus = rest - recovered_interest;
        let gap = principal - recovered_principal;
        let junior_payout = gap.min(f.reserve);
        let senior_loss = gap - junior_payout;

        let mut s = state(&env);
        s.senior_receivable = sub(s.senior_receivable, principal)?;
        s.senior_cash = add(
            s.senior_cash,
            recovered_principal + junior_payout + recovered_interest,
        )?;
        s.junior_cash = sub(s.junior_cash, junior_payout)?;
        s.junior_reserved = sub(s.junior_reserved, f.reserve)?;
        s.interest_received = add(s.interest_received, recovered_interest)?;
        s.senior_loss = add(s.senior_loss, senior_loss)?;
        s.junior_loss = add(s.junior_loss, junior_payout)?;
        s.active_loans -= 1;
        f.status = if gap > 0 {
            FundingStatus::Sold
        } else {
            FundingStatus::Recovered
        };
        f.owed_senior = senior_loss;
        f.owed_junior = junior_payout;
        pset(&env, &Key::Funding(loan_id), &f);
        save_state(&env, &s);

        if surplus > 0 {
            // A borrower without a trustline must not block the sale: the surplus waits for them.
            if !tok
                .try_transfer(&env.current_contract_address(), &borrower, &surplus)
                .is_ok_and(|r| r.is_ok())
            {
                let ck = Key::Claimable(borrower.clone());
                let c: i128 = pget(&env, &ck).unwrap_or(0);
                pset(&env, &ck, &add(c, surplus)?);
                let t: i128 = env
                    .storage()
                    .instance()
                    .get(&Key::ClaimableTotal)
                    .unwrap_or(0);
                env.storage()
                    .instance()
                    .set(&Key::ClaimableTotal, &add(t, surplus)?);
            }
        }
        if f.reserve > 0 {
            env.events().publish_event(&GuaranteePaid {
                loan_id,
                junior_payout,
                senior_loss,
            });
            if f.reserve > junior_payout {
                env.events().publish_event(&GuaranteeReleased {
                    loan_id,
                    released: f.reserve - junior_payout,
                });
            }
        }
        Ok(SaleOutcome {
            recovered_principal,
            recovered_interest,
            junior_payout,
            senior_loss,
            surplus,
            shortfall: gap,
        })
    }

    /// Market-only. A recovery payment after a sale: senior residual first, then the junior payout.
    /// Returns what is still owed.
    pub fn receive_recovery(
        env: Env,
        loan_id: u64,
        payer: Address,
        amount: i128,
    ) -> Result<i128, V3Error> {
        market_auth(&env)?;
        let mut f: Funding = pget(&env, &Key::Funding(loan_id)).ok_or(V3Error::InvalidState)?;
        let owed = f.owed_senior + f.owed_junior;
        if f.status != FundingStatus::Sold || amount <= 0 || amount > owed {
            return Err(V3Error::InvalidAmount);
        }
        let asset: Address = inst(&env, &Key::Asset)?;
        token::Client::new(&env, &asset).transfer(&payer, env.current_contract_address(), &amount);
        let to_senior = amount.min(f.owed_senior);
        let to_junior = amount - to_senior;
        let mut s = state(&env);
        s.senior_cash = add(s.senior_cash, to_senior)?;
        s.senior_loss = sub(s.senior_loss, to_senior)?;
        s.junior_cash = add(s.junior_cash, to_junior)?;
        s.junior_loss = sub(s.junior_loss, to_junior)?;
        f.owed_senior -= to_senior;
        f.owed_junior -= to_junior;
        if f.owed_senior + f.owed_junior == 0 {
            f.status = FundingStatus::Recovered;
        }
        pset(&env, &Key::Funding(loan_id), &f);
        save_state(&env, &s);
        Ok(f.owed_senior + f.owed_junior)
    }

    pub fn claim_surplus(env: Env, borrower: Address) -> Result<i128, V3Error> {
        borrower.require_auth();
        let ck = Key::Claimable(borrower.clone());
        let c: i128 = pget(&env, &ck).unwrap_or(0);
        if c == 0 {
            return Ok(0);
        }
        pset(&env, &ck, &0i128);
        let t: i128 = env
            .storage()
            .instance()
            .get(&Key::ClaimableTotal)
            .unwrap_or(0);
        env.storage()
            .instance()
            .set(&Key::ClaimableTotal, &sub(t, c)?);
        let asset: Address = inst(&env, &Key::Asset)?;
        token::Client::new(&env, &asset).transfer(&env.current_contract_address(), &borrower, &c);
        Self::extend_ttl(env);
        Ok(c)
    }

    pub fn get_state(env: Env) -> VaultState {
        state(&env)
    }

    pub fn get_funding(env: Env, loan_id: u64) -> Result<Funding, V3Error> {
        pget(&env, &Key::Funding(loan_id)).ok_or(V3Error::InvalidState)
    }

    pub fn get_position(env: Env, owner: Address, tranche: Tranche) -> i128 {
        pget(&env, &Key::Position(PositionKey { owner, tranche })).unwrap_or(0)
    }

    /// Asset value of a share amount at the current tranche NAV (floor).
    pub fn preview_redeem(env: Env, tranche: Tranche, shares: i128) -> Result<i128, V3Error> {
        let s = state(&env);
        let (nav, supply, _) = tranche_view(&s, tranche);
        assets_for_shares(shares, supply, nav)
    }

    pub fn preview_deposit(env: Env, tranche: Tranche, amount: i128) -> Result<i128, V3Error> {
        let s = state(&env);
        let (nav, supply, _) = tranche_view(&s, tranche);
        shares_for_deposit(amount, supply, nav)
    }

    /// Token balance above what the tranches and pending surplus account for. Never priced into
    /// shares.
    pub fn quarantined(env: Env) -> Result<i128, V3Error> {
        let asset: Address = inst(&env, &Key::Asset)?;
        let bal = token::Client::new(&env, &asset).balance(&env.current_contract_address());
        let s = state(&env);
        let t: i128 = env
            .storage()
            .instance()
            .get(&Key::ClaimableTotal)
            .unwrap_or(0);
        Ok(bal - s.senior_cash - s.junior_cash - t)
    }

    pub fn claimable_surplus(env: Env, borrower: Address) -> i128 {
        pget(&env, &Key::Claimable(borrower)).unwrap_or(0)
    }

    pub fn asset(env: Env) -> Result<Address, V3Error> {
        inst(&env, &Key::Asset)
    }

    pub fn market(env: Env) -> Result<Address, V3Error> {
        inst(&env, &Key::Market)
    }

    pub fn admin(env: Env) -> Result<Address, V3Error> {
        inst(&env, &Key::Admin)
    }

    pub fn extend_ttl(env: Env) {
        env.storage()
            .instance()
            .extend_ttl(TTL_THRESHOLD, INSTANCE_EXTEND_TO);
    }

    pub fn extend_position_ttl(env: Env, owner: Address, tranche: Tranche) {
        let pk = Key::Position(PositionKey { owner, tranche });
        if env.storage().persistent().has(&pk) {
            env.storage()
                .persistent()
                .extend_ttl(&pk, TTL_THRESHOLD, PERSISTENT_EXTEND_TO);
        }
        Self::extend_ttl(env);
    }

    pub fn extend_funding_ttl(env: Env, loan_id: u64) {
        let fk = Key::Funding(loan_id);
        if env.storage().persistent().has(&fk) {
            env.storage()
                .persistent()
                .extend_ttl(&fk, TTL_THRESHOLD, PERSISTENT_EXTEND_TO);
        }
        Self::extend_ttl(env);
    }

    pub fn extend_claimable_ttl(env: Env, borrower: Address) {
        let ck = Key::Claimable(borrower);
        if env.storage().persistent().has(&ck) {
            env.storage()
                .persistent()
                .extend_ttl(&ck, TTL_THRESHOLD, PERSISTENT_EXTEND_TO);
        }
        Self::extend_ttl(env);
    }
}

#[cfg(test)]
mod tests;
