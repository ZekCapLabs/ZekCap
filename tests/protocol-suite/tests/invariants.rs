use std::collections::{BTreeMap, BTreeSet};
use std::println;
use std::vec::Vec;

use zekcap_fixed_point::{
    checked_add_nonneg, checked_sub_nonneg, compute_collateral_ceil, compute_deposit_shares_floor,
    compute_interest_ceil, compute_withdraw_amount_floor,
};
use zekcap_protocol_types::{LoanStatus, ZekCapError};

struct Rng(u64);

impl Rng {
    fn next_u64(&mut self) -> u64 {
        let mut x = self.0;
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        self.0 = x;
        x
    }

    fn range(&mut self, max: u64) -> usize {
        (self.next_u64() % max) as usize
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct RefLoan {
    id: u64,
    market: usize,
    borrower: usize,
    principal: i128,
    interest: i128,
    collateral: i128,
    due_at: u64,
    policy_version: u32,
    status: LoanStatus,
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct RefReservation {
    market: usize,
    loan_id: u64,
    borrower: usize,
    principal: i128,
    status: LoanStatus,
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct RefMarket {
    id: usize,
    enabled_in_controller: bool,
    paused: bool,
    policy_version: u32,
    apr_bps: u32,
    collateral_bps: u32,
    duration: u64,
    max_principal: i128,
    next_loan_id: u64,
    available_liquidity: i128,
    outstanding_principal: i128,
    total_shares: i128,
    locked_collateral_total: i128,
    sac_balance: i128,
    lp_shares: [i128; 3],
    loans: BTreeMap<u64, RefLoan>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct RefProtocol {
    now: u64,
    active_root_version: u32,
    root_revoked: bool,
    allowances: [i128; 3],
    exposure: [i128; 3],
    market_exposure: [[i128; 3]; 2],
    frozen: [bool; 3],
    consumed_nullifiers: BTreeSet<u64>,
    reservations: BTreeMap<(usize, u64), RefReservation>,
    markets: [RefMarket; 2],
}

impl RefProtocol {
    fn new() -> Self {
        Self {
            now: 1_796_083_200,
            active_root_version: 1,
            root_revoked: false,
            allowances: [10_000_000_000, 25_000_000_000, 50_000_000_000],
            exposure: [0; 3],
            market_exposure: [[0; 3]; 2],
            frozen: [false; 3],
            consumed_nullifiers: BTreeSet::new(),
            reservations: BTreeMap::new(),
            markets: [
                RefMarket {
                    id: 0,
                    enabled_in_controller: true,
                    paused: false,
                    policy_version: 1,
                    apr_bps: 500,
                    collateral_bps: 13_000,
                    duration: 7_776_000,
                    max_principal: 100_000_000_000,
                    next_loan_id: 1,
                    available_liquidity: 0,
                    outstanding_principal: 0,
                    total_shares: 0,
                    locked_collateral_total: 0,
                    sac_balance: 0,
                    lp_shares: [0; 3],
                    loans: BTreeMap::new(),
                },
                RefMarket {
                    id: 1,
                    enabled_in_controller: true,
                    paused: false,
                    policy_version: 1,
                    apr_bps: 800,
                    collateral_bps: 15_000,
                    duration: 15_552_000,
                    max_principal: 100_000_000_000,
                    next_loan_id: 1,
                    available_liquidity: 0,
                    outstanding_principal: 0,
                    total_shares: 0,
                    locked_collateral_total: 0,
                    sac_balance: 0,
                    lp_shares: [0; 3],
                    loans: BTreeMap::new(),
                },
            ],
        }
    }

    fn deposit(&mut self, m_idx: usize, lp: usize, amount: i128) -> Result<(), ZekCapError> {
        let snap = self.clone();
        let res = (|| {
            let m = &mut self.markets[m_idx];
            if m.paused {
                return Err(ZekCapError::Paused);
            }
            if amount <= 0 {
                return Err(ZekCapError::InvalidAmount);
            }
            let nav = checked_add_nonneg(m.available_liquidity, m.outstanding_principal)?;
            let minted = if m.total_shares == 0 {
                if nav != 0 {
                    return Err(ZekCapError::InvalidState);
                }
                amount
            } else {
                compute_deposit_shares_floor(amount, m.total_shares, nav)?
            };
            if minted <= 0 {
                return Err(ZekCapError::InvalidAmount);
            }
            m.available_liquidity = checked_add_nonneg(m.available_liquidity, amount)?;
            m.total_shares = checked_add_nonneg(m.total_shares, minted)?;
            m.lp_shares[lp] = checked_add_nonneg(m.lp_shares[lp], minted)?;
            m.sac_balance = checked_add_nonneg(m.sac_balance, amount)?;
            Ok(())
        })();
        if res.is_err() {
            *self = snap;
        }
        res
    }

    fn withdraw(&mut self, m_idx: usize, lp: usize, shares: i128) -> Result<(), ZekCapError> {
        let snap = self.clone();
        let res = (|| {
            let m = &mut self.markets[m_idx];
            if shares <= 0 {
                return Err(ZekCapError::InvalidAmount);
            }
            m.lp_shares[lp] =
                checked_sub_nonneg(m.lp_shares[lp], shares, ZekCapError::InvalidAmount)?;
            let nav = checked_add_nonneg(m.available_liquidity, m.outstanding_principal)?;
            let payout = compute_withdraw_amount_floor(shares, m.total_shares, nav)?;
            if payout <= 0 {
                return Err(ZekCapError::InvalidAmount);
            }
            m.available_liquidity = checked_sub_nonneg(
                m.available_liquidity,
                payout,
                ZekCapError::InsufficientLiquidity,
            )?;
            m.total_shares = checked_sub_nonneg(m.total_shares, shares, ZekCapError::InvalidState)?;
            m.sac_balance =
                checked_sub_nonneg(m.sac_balance, payout, ZekCapError::InsufficientLiquidity)?;
            Ok(())
        })();
        if res.is_err() {
            *self = snap;
        }
        res
    }

    fn borrow(
        &mut self,
        m_idx: usize,
        borrower: usize,
        amount: i128,
        nullifier: u64,
        root_ver: u32,
        pol_ver: u32,
    ) -> Result<(), ZekCapError> {
        let snap = self.clone();
        let res = (|| {
            let m = &self.markets[m_idx];
            if m.paused {
                return Err(ZekCapError::Paused);
            }
            if amount <= 0 {
                return Err(ZekCapError::InvalidAmount);
            }
            if m.available_liquidity < amount {
                return Err(ZekCapError::InsufficientLiquidity);
            }
            if !m.enabled_in_controller {
                return Err(ZekCapError::UnknownMarket);
            }
            if self.frozen[borrower] {
                return Err(ZekCapError::CreditFrozen);
            }
            if self.root_revoked || root_ver != self.active_root_version {
                return Err(ZekCapError::InactiveRoot);
            }
            if pol_ver != m.policy_version || amount > m.max_principal {
                return Err(ZekCapError::InactivePolicy);
            }
            if self.consumed_nullifiers.contains(&nullifier) {
                return Err(ZekCapError::Replay);
            }
            let new_exp = checked_add_nonneg(self.exposure[borrower], amount)?;
            if new_exp > self.allowances[borrower] {
                return Err(ZekCapError::AllowanceExceeded);
            }

            let interest = compute_interest_ceil(amount, m.apr_bps, m.duration)?;
            let collateral = compute_collateral_ceil(amount, m.collateral_bps)?;
            let loan_id = m.next_loan_id;
            if self.reservations.contains_key(&(m_idx, loan_id)) {
                return Err(ZekCapError::DuplicateLoan);
            }

            // Apply atomic state transitions
            self.consumed_nullifiers.insert(nullifier);
            self.exposure[borrower] = new_exp;
            self.market_exposure[m_idx][borrower] += amount;
            self.reservations.insert(
                (m_idx, loan_id),
                RefReservation {
                    market: m_idx,
                    loan_id,
                    borrower,
                    principal: amount,
                    status: LoanStatus::Active,
                },
            );

            let m_mut = &mut self.markets[m_idx];
            m_mut.next_loan_id += 1;
            m_mut.available_liquidity -= amount;
            m_mut.outstanding_principal += amount;
            m_mut.locked_collateral_total += collateral;
            // Collateral flows in, principal flows out
            m_mut.sac_balance = m_mut.sac_balance + collateral - amount;
            m_mut.loans.insert(
                loan_id,
                RefLoan {
                    id: loan_id,
                    market: m_idx,
                    borrower,
                    principal: amount,
                    interest,
                    collateral,
                    due_at: self.now + m_mut.duration,
                    policy_version: m_mut.policy_version,
                    status: LoanStatus::Active,
                },
            );
            Ok(())
        })();
        if res.is_err() {
            assert_eq!(self, &snap, "Invariant #9 violated on failed borrow");
            *self = snap;
        }
        res
    }

    fn repay(&mut self, m_idx: usize, loan_id: u64) -> Result<(), ZekCapError> {
        let snap = self.clone();
        let res = (|| {
            let m = &mut self.markets[m_idx];
            let loan = m.loans.get_mut(&loan_id).ok_or(ZekCapError::InvalidState)?;
            if loan.status != LoanStatus::Active {
                return Err(ZekCapError::InvalidState);
            }
            let principal = loan.principal;
            let interest = loan.interest;
            let collateral = loan.collateral;
            let borrower = loan.borrower;
            loan.status = LoanStatus::Repaid;

            m.outstanding_principal -= principal;
            m.available_liquidity += principal + interest;
            m.locked_collateral_total -= collateral;
            m.sac_balance = m.sac_balance + principal + interest - collateral;

            let res_rec = self
                .reservations
                .get_mut(&(m_idx, loan_id))
                .ok_or(ZekCapError::InvalidState)?;
            if res_rec.status != LoanStatus::Active {
                return Err(ZekCapError::InvalidState);
            }
            res_rec.status = LoanStatus::Repaid;
            self.exposure[borrower] -= principal;
            self.market_exposure[m_idx][borrower] -= principal;
            Ok(())
        })();
        if res.is_err() {
            *self = snap;
        }
        res
    }

    fn settle_default(&mut self, m_idx: usize, loan_id: u64) -> Result<(), ZekCapError> {
        let snap = self.clone();
        let res = (|| {
            let m = &mut self.markets[m_idx];
            let loan = m.loans.get_mut(&loan_id).ok_or(ZekCapError::InvalidState)?;
            if loan.status != LoanStatus::Active {
                return Err(ZekCapError::InvalidState);
            }
            if self.now < loan.due_at {
                return Err(ZekCapError::NotDue);
            }
            let principal = loan.principal;
            let interest = loan.interest;
            let collateral = loan.collateral;
            let borrower = loan.borrower;
            let total_debt = principal + interest;
            let seized = if collateral >= total_debt {
                total_debt
            } else {
                collateral
            };
            let surplus = collateral - seized;
            loan.status = LoanStatus::Defaulted;

            m.outstanding_principal -= principal;
            m.available_liquidity += seized;
            m.locked_collateral_total -= collateral;
            m.sac_balance -= surplus;

            let res_rec = self
                .reservations
                .get_mut(&(m_idx, loan_id))
                .ok_or(ZekCapError::InvalidState)?;
            res_rec.status = LoanStatus::Defaulted;
            self.exposure[borrower] -= principal;
            self.market_exposure[m_idx][borrower] -= principal;
            self.frozen[borrower] = true;
            Ok(())
        })();
        if res.is_err() {
            *self = snap;
        }
        res
    }

    fn assert_all_10_invariants(&self, prev_terminal_loans: &[(usize, RefLoan)]) {
        // 1. controller.exposure == sum(active_reservations.principal) == sum(market_exposures)
        for b in 0..3 {
            let active_res_sum: i128 = self
                .reservations
                .values()
                .filter(|r| r.borrower == b && r.status == LoanStatus::Active)
                .map(|r| r.principal)
                .sum();
            let market_exp_sum = self.market_exposure[0][b] + self.market_exposure[1][b];
            assert_eq!(self.exposure[b], active_res_sum);
            assert_eq!(self.exposure[b], market_exp_sum);
        }

        // 4. Terminal loans (Repaid, Defaulted) are strictly immutable
        for (m_idx, prev_loan) in prev_terminal_loans {
            let cur = &self.markets[*m_idx].loans[&prev_loan.id];
            assert_eq!(cur, prev_loan);
        }

        // 5..8 Market accounting & custody conservation invariants
        for m in &self.markets {
            let active_collateral_sum: i128 = m
                .loans
                .values()
                .filter(|l| l.status == LoanStatus::Active)
                .map(|l| l.collateral)
                .sum();
            let active_principal_sum: i128 = m
                .loans
                .values()
                .filter(|l| l.status == LoanStatus::Active)
                .map(|l| l.principal)
                .sum();
            let lp_sum: i128 = m.lp_shares.iter().sum();

            assert_eq!(m.locked_collateral_total, active_collateral_sum);
            assert_eq!(m.outstanding_principal, active_principal_sum);
            assert_eq!(m.total_shares, lp_sum);
            assert!(
                m.sac_balance >= m.available_liquidity + m.locked_collateral_total,
                "SAC balance underflowed pool custody!"
            );
        }
    }
}

#[test]
fn ten_thousand_step_stateful_property_invariant_model() {
    let seed: u64 = 0x5A45_4B43_4150_3236;
    let mut rng = Rng(seed);
    let mut proto = RefProtocol::new();
    let mut next_nullifier: u64 = 1000;
    let mut terminal_snapshots: Vec<(usize, RefLoan)> = Vec::new();
    let mut active_loan_terms_on_upgrade: Vec<(usize, u64, i128, i128, u32)> = Vec::new();

    for step in 0..10_000 {
        let op = rng.range(12);
        let m_idx = rng.range(2);
        let actor = rng.range(3);

        match op {
            0..=1 => {
                // Deposit (including adversarial zero/negative/unpaused/paused cases)
                let amt = ((rng.next_u64() % 50_000) as i128) * 100_000;
                let _ = proto.deposit(m_idx, actor, amt);
            }
            2 => {
                // Withdraw partial or excess
                let lp_sh = proto.markets[m_idx].lp_shares[actor];
                let shares = if lp_sh > 0 {
                    1 + (rng.next_u64() as i128 % (lp_sh * 2).max(1))
                } else {
                    1_000_000
                };
                let _ = proto.withdraw(m_idx, actor, shares);
            }
            3..=5 => {
                // Borrow (including replay nullifier, wrong version, over-allowance, disabled market)
                let amt = (1 + (rng.next_u64() % 4_000) as i128) * 10_000_000;
                let pick_consumed = rng.range(8) == 0 && !proto.consumed_nullifiers.is_empty();
                let nul = if pick_consumed {
                    let nth = rng.range(proto.consumed_nullifiers.len() as u64);
                    *proto.consumed_nullifiers.iter().nth(nth).unwrap()
                } else {
                    next_nullifier += 1;
                    next_nullifier
                };
                let was_consumed = proto.consumed_nullifiers.contains(&nul);
                let old_exposure = proto.exposure[actor];
                let allowance = proto.allowances[actor];
                let r = proto.borrow(
                    m_idx,
                    actor,
                    amt,
                    nul,
                    proto.active_root_version,
                    proto.markets[m_idx].policy_version,
                );
                if r.is_ok() {
                    // Invariant #2 & #3
                    assert!(old_exposure + amt <= allowance);
                    assert!(!was_consumed);
                } else if was_consumed {
                    assert!(proto.consumed_nullifiers.contains(&nul));
                }
            }
            6 => {
                // Repay existing loan (including occasional terminal double-repay attempt)
                let keys: Vec<u64> = proto.markets[m_idx].loans.keys().copied().collect();
                if !keys.is_empty() {
                    let k = keys[rng.range(keys.len() as u64)];
                    let before_status = proto.markets[m_idx].loans[&k].status;
                    let r = proto.repay(m_idx, k);
                    if r.is_ok() {
                        assert_eq!(before_status, LoanStatus::Active);
                        terminal_snapshots.push((m_idx, proto.markets[m_idx].loans[&k].clone()));
                    }
                }
            }
            7 => {
                // Advance time or attempt default settlement (both early and past-due)
                if rng.range(2) == 0 {
                    proto.now += 4_000_000;
                }
                let keys: Vec<u64> = proto.markets[m_idx].loans.keys().copied().collect();
                if !keys.is_empty() {
                    let k = keys[rng.range(keys.len() as u64)];
                    let r = proto.settle_default(m_idx, k);
                    if r.is_ok() {
                        terminal_snapshots.push((m_idx, proto.markets[m_idx].loans[&k].clone()));
                    }
                }
            }
            8 => {
                // Direct unsolicited SAC token donation must never break custody or pool NAV
                proto.markets[m_idx].sac_balance += 5_000_000_000;
            }
            9 => {
                // Policy upgrade (Invariant #10: active loan terms unchanged)
                for (id, loan) in &proto.markets[m_idx].loans {
                    if loan.status == LoanStatus::Active {
                        active_loan_terms_on_upgrade.push((
                            m_idx,
                            *id,
                            loan.interest,
                            loan.collateral,
                            loan.policy_version,
                        ));
                    }
                }
                let m = &mut proto.markets[m_idx];
                m.policy_version += 1;
                m.apr_bps = (m.apr_bps + 100).min(2000);
                m.collateral_bps = (m.collateral_bps + 500).min(25_000);

                for (tm, tid, tint, tcol, tver) in &active_loan_terms_on_upgrade {
                    let cur = &proto.markets[*tm].loans[tid];
                    assert_eq!(cur.interest, *tint);
                    assert_eq!(cur.collateral, *tcol);
                    assert_eq!(cur.policy_version, *tver);
                }
            }
            10 => {
                // Allowance reduction or root rotation or freeze toggle
                match rng.range(3) {
                    0 => proto.allowances[actor] = 4_000_000_000, // can fall below active exposure safely
                    1 => proto.active_root_version += 1,
                    _ => proto.frozen[actor] = false,
                }
            }
            _ => {
                // Market enable/disable & pause toggle
                if rng.range(2) == 0 {
                    proto.markets[m_idx].enabled_in_controller =
                        !proto.markets[m_idx].enabled_in_controller;
                } else {
                    proto.markets[m_idx].paused = !proto.markets[m_idx].paused;
                }
            }
        }

        proto.assert_all_10_invariants(&terminal_snapshots);
        if step == 9_999 {
            println!("Verified all 10 invariants across 10,000 steps (seed=0x{seed:x})");
        }
    }
}

#[test]
fn soroban_env_live_contracts_randomized_invariant_run_60_ops() {
    use credential_registry::{CredentialRegistry, CredentialRegistryClient};
    use credit_controller::{CreditController, CreditControllerClient};
    use lending_market::{LendingMarket, LendingMarketClient};
    use policy_registry::{PolicyRegistry, PolicyRegistryClient};
    use soroban_sdk::{
        testutils::{Address as _, Ledger},
        token::{StellarAssetClient, TokenClient},
        Address, Env,
    };
    use zekcap_sdk::{credit_domain, proof_domain, CIRCUIT_VERSION_V1_NUM};
    use zekcap_test_utils::{
        borrower_contract_address, canonical_addresses, policy_a_v1_terms, policy_b_v1_terms,
        vector_borrow_c_2500_b, vector_borrow_c_3000_a, vector_borrow_c_5000_b,
        vector_borrow_c_5000_b_fresh, DEMO_EXPIRY_EPOCH, DEMO_LEDGER_TS, DEMO_PASSPHRASE,
    };
    use zk_verifier::ZkVerifier;

    let env = Env::default();
    env.ledger().set_timestamp(DEMO_LEDGER_TS);
    env.cost_estimate().budget().reset_unlimited();
    env.mock_all_auths();

    let admin = Address::generate(&env);
    let lps = [Address::generate(&env), Address::generate(&env)];
    let sac_admin = Address::generate(&env);
    let (issuer, _, controller_id, market_a, market_b) = canonical_addresses(&env);
    let borrower = borrower_contract_address(&env);

    let sac = env.register_stellar_asset_contract_v2(sac_admin);
    let sac_id = sac.address();
    let mint = StellarAssetClient::new(&env, &sac_id);
    for lp in &lps {
        mint.mint(lp, &1_000_000_000_000);
    }
    mint.mint(&borrower, &1_000_000_000_000);

    let cred_id = env.register(CredentialRegistry, (admin.clone(),));
    let pol_id = env.register(PolicyRegistry, (admin.clone(),));
    let ver_id = env.register(ZkVerifier, ());
    let c_dom = credit_domain(&env, DEMO_PASSPHRASE, &controller_id);
    let p_dom = proof_domain(
        &env,
        CIRCUIT_VERSION_V1_NUM,
        DEMO_PASSPHRASE,
        &controller_id,
    );
    env.register_at(
        &controller_id,
        CreditController,
        (admin.clone(), cred_id.clone(), pol_id.clone(), ver_id),
    );
    env.register_at(
        &market_a,
        LendingMarket,
        (
            admin.clone(),
            controller_id.clone(),
            sac_id.clone(),
            pol_id.clone(),
        ),
    );
    env.register_at(
        &market_b,
        LendingMarket,
        (
            admin.clone(),
            controller_id.clone(),
            sac_id.clone(),
            pol_id.clone(),
        ),
    );

    let (p_3k, s_3k, _) = vector_borrow_c_3000_a(&env);
    let (p_25, s_25, _) = vector_borrow_c_2500_b(&env);
    let (p_5k, s_5k, _) = vector_borrow_c_5000_b(&env);
    let (p_5k2, s_5k2, _) = vector_borrow_c_5000_b_fresh(&env);

    let cred = CredentialRegistryClient::new(&env, &cred_id);
    cred.set_issuer(&issuer, &true);
    cred.publish_root(&issuer, &s_3k.root, &1, &1000, &DEMO_EXPIRY_EPOCH);

    let pol = PolicyRegistryClient::new(&env, &pol_id);
    pol.publish_policy(&market_a, &policy_a_v1_terms());
    pol.activate_policy(&market_a, &1);
    pol.publish_policy(&market_b, &policy_b_v1_terms());
    pol.activate_policy(&market_b, &1);

    let ctrl = CreditControllerClient::new(&env, &controller_id);
    zekcap_test_utils::use_testnet_network_id(&env);
    assert_eq!(
        ctrl.init_domains(&zekcap_test_utils::demo_passphrase(&env)),
        p_dom
    );
    let _ = &c_dom;
    ctrl.register_market(&market_a);
    ctrl.register_market(&market_b);

    let ma = LendingMarketClient::new(&env, &market_a);
    let mb = LendingMarketClient::new(&env, &market_b);
    let token = TokenClient::new(&env, &sac_id);

    let mut rng = Rng(0x5A45_4B43_4150_454E);
    let proof_pool = [
        (0usize, &p_3k, &s_3k, 30_000_000_000i128),
        (1usize, &p_25, &s_25, 25_000_000_000i128),
        (1usize, &p_5k, &s_5k, 50_000_000_000i128),
        (1usize, &p_5k2, &s_5k2, 50_000_000_000i128),
    ];

    for step in 0..60 {
        let op = rng.range(7);
        let lp_idx = rng.range(2);
        match op {
            0 => {
                let m = if rng.range(2) == 0 { &ma } else { &mb };
                let amt = 50_000_000_000 + ((rng.next_u64() % 50_000_000_000) as i128);
                let _ = m.try_deposit(&lps[lp_idx], &amt, &0);
            }
            1 => {
                let m = if rng.range(2) == 0 { &ma } else { &mb };
                let sh = m.get_shares(&lps[lp_idx]);
                if sh > 0 {
                    let w = (sh / 2).max(1);
                    let _ = m.try_withdraw(&lps[lp_idx], &w, &0);
                }
            }
            2..=3 => {
                let idx = rng.range(proof_pool.len() as u64);
                let (m_i, prf, sig, amt) = proof_pool[idx];
                let m = if m_i == 0 { &ma } else { &mb };
                let _ = m.try_borrow(&borrower, &amt, &90_000_000_000, &15_000_000_000, prf, sig);
            }
            4 => {
                let (m, m_next) = if rng.range(2) == 0 {
                    (&ma, ma.next_loan_id())
                } else {
                    (&mb, mb.next_loan_id())
                };
                if m_next > 1 {
                    let lid = 1 + (rng.next_u64() % (m_next - 1));
                    let _ = m.try_repay(&borrower, &lid);
                }
            }
            5 => {
                let (m, m_next) = if rng.range(2) == 0 {
                    (&ma, ma.next_loan_id())
                } else {
                    (&mb, mb.next_loan_id())
                };
                if m_next > 1 {
                    let lid = 1 + (rng.next_u64() % (m_next - 1));
                    let _ = m.try_settle_default(&lid);
                }
            }
            _ => {
                // Donate directly to SAC address
                let target = if rng.range(2) == 0 {
                    &market_a
                } else {
                    &market_b
                };
                token.transfer(&borrower, target, &1_000_000_000);
            }
        }

        // Assert live Soroban contract invariants after every single tx
        let pa = ma.get_pool();
        let pb = mb.get_pool();
        assert!(token.balance(&market_a) >= pa.available_liquidity + pa.locked_collateral_total);
        assert!(token.balance(&market_b) >= pb.available_liquidity + pb.locked_collateral_total);
        assert_eq!(
            pa.total_shares,
            ma.get_shares(&lps[0]) + ma.get_shares(&lps[1])
        );
        assert_eq!(
            pb.total_shares,
            mb.get_shares(&lps[0]) + mb.get_shares(&lps[1])
        );

        let mut active_col_a = 0i128;
        let mut active_prin_a = 0i128;
        for lid in 1..ma.next_loan_id() {
            let l = ma.get_loan(&lid);
            if l.status == LoanStatus::Active {
                active_col_a += l.collateral;
                active_prin_a += l.principal;
            }
        }
        assert_eq!(pa.locked_collateral_total, active_col_a);
        assert_eq!(pa.outstanding_principal, active_prin_a);

        let mut active_col_b = 0i128;
        let mut active_prin_b = 0i128;
        for lid in 1..mb.next_loan_id() {
            let l = mb.get_loan(&lid);
            if l.status == LoanStatus::Active {
                active_col_b += l.collateral;
                active_prin_b += l.principal;
            }
        }
        assert_eq!(pb.locked_collateral_total, active_col_b);
        assert_eq!(pb.outstanding_principal, active_prin_b);

        assert_eq!(
            ctrl.get_exposure(&s_3k.credit_id),
            ctrl.get_market_exposure(&market_a, &s_3k.credit_id)
                + ctrl.get_market_exposure(&market_b, &s_3k.credit_id)
        );
        assert_eq!(
            ctrl.get_exposure(&s_3k.credit_id),
            active_prin_a + active_prin_b
        );
        if step == 59 {
            println!(
                "Verified live Soroban multi-contract invariants across 60 randomized operations."
            );
        }
    }
}
