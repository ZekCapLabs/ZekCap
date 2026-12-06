#![no_std]
//! One authority over every V3 market (spec 3 and 7): accepts `CreditAuthorizationV3` proofs,
//! keeps the repayment history per credit ID, books exposure in USD micros and blocks borrowing on
//! overdue or unresolved debt. History only changes through authenticated market settlements;
//! there is no admin setter for it.

pub mod storage;

#[cfg(feature = "contract")]
use soroban_sdk::{contract, contractimpl};
use soroban_sdk::{contractevent, Address, BytesN, Env, IntoVal, Map, String, Vec};
use zekcap_fixed_point::epoch_from_timestamp;
use zekcap_fixed_point::v3::{simple_interest, usd_ceil, usd_floor};
use zekcap_interfaces::v3::{
    AssetRegistryClient, LegacyControllerClient, OracleRouterClient, TierPolicyRegistryClient,
    ZkVerifierV3Client,
};
use zekcap_interfaces::CredentialRegistryClient;
use zekcap_protocol_types::v3::{
    BorrowRequest, CreditHistory, PublicSignalsV3, ReservationStatus, ReservationV3, TierPolicy,
    V3Error, MAX_ACTIVE_LOANS, USD,
};
use zekcap_protocol_types::Groth16Proof;
use zekcap_sdk::{address_binding, proof_domain_from_credit_domain, CIRCUIT_VERSION_V3_NUM};

use storage::{
    active, bump_instance, history, inst, pget, premove, pset, remove_active, reservation,
    save_reservation, AllowanceRecord, CreditAssetKey, Key, LinkKey, LoanKey, MarketInfo,
};

/// Anti-farming defaults (spec 3.1): a qualifying loan is at least $100 and stays open 7 days.
pub const MIN_QUALIFYING_USD: i128 = 100 * USD;
pub const MIN_QUALIFYING_HOLD: u64 = 7 * 86_400;
/// Quotes older than an hour are never accepted, whatever the borrower signed.
pub const MAX_QUOTE_HORIZON: u64 = 3_600;

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CreditReservedV3 {
    #[topic]
    pub market: Address,
    #[topic]
    pub credit_id: BytesN<32>,
    pub loan_id: u64,
    pub tier_id: u32,
    pub principal: i128,
    pub booked_usd: i128,
    pub risk_after_usd: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct HistoryUpdated {
    #[topic]
    pub credit_id: BytesN<32>,
    pub version: u32,
    pub qualified_principal_usd: i128,
    pub qualifying_count: u32,
    pub late_count: u32,
    pub default_count: u32,
    pub liquidation_count: u32,
    pub unresolved_defaults: u32,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct WalletLinkChangedV3 {
    #[topic]
    pub owner: Address,
    #[topic]
    pub wallet: Address,
    pub linked: bool,
}

fn emit_history(env: &Env, credit_id: &BytesN<32>, h: &CreditHistory) {
    env.events().publish_event(&HistoryUpdated {
        credit_id: credit_id.clone(),
        version: h.version,
        qualified_principal_usd: h.qualified_principal_usd,
        qualifying_count: h.qualifying_count,
        late_count: h.late_count,
        default_count: h.default_count,
        liquidation_count: h.liquidation_count,
        unresolved_defaults: h.unresolved_defaults,
    });
}

fn admin(env: &Env) -> Result<Address, V3Error> {
    inst(env, &Key::Admin)
}

fn market_info(env: &Env, market: &Address) -> Result<MarketInfo, V3Error> {
    pget(env, &Key::Market(market.clone())).ok_or(V3Error::UnknownMarket)
}

/// History-based tier gate (spec 2): volume strictly above, count at least; tiers with a history
/// rule also need a clean record.
pub fn history_allows(h: &CreditHistory, p: &TierPolicy) -> Result<(), V3Error> {
    let t = &p.terms;
    if t.min_count == 0 && t.min_volume_usd == 0 {
        return Ok(());
    }
    if h.late_count > 0 || h.default_count > 0 || h.liquidation_count > 0 {
        return Err(V3Error::PastDelinquency);
    }
    if h.qualified_principal_usd > t.min_volume_usd && h.qualifying_count >= t.min_count {
        Ok(())
    } else {
        Err(V3Error::TierLocked)
    }
}

/// Existing risk of a credit ID in USD micros: for each open loan the larger of its booked value
/// and a fresh mark of principal plus interest, plus legacy V1 exposure. Never lowered by a price
/// drop. Also enforces the overdue block and the active loan cap.
fn existing_risk(env: &Env, credit_id: &BytesN<32>, now: u64) -> Result<(i128, u32), V3Error> {
    let router = OracleRouterClient::new(env, &inst::<Address>(env, &Key::OracleRouter)?);
    let mut prices: Map<Address, i128> = Map::new(env);
    let mut total: i128 = 0;
    let list = active(env, credit_id);
    for k in list.iter() {
        let r = reservation(env, &k.market, k.loan_id)?;
        // A loan past due or under liquidation blocks every new loan (spec 7 and 9.1).
        if now > r.due_at || env.storage().persistent().has(&Key::Liquidating(k.clone())) {
            return Err(V3Error::OverdueExposure);
        }
        let price = match prices.get(r.asset.clone()) {
            Some(p) => p,
            None => {
                let p = router
                    .try_price(&r.asset)
                    .map_err(|_| V3Error::OracleUnavailable)?
                    .map_err(|_| V3Error::OracleUnavailable)?
                    .micros;
                prices.set(r.asset.clone(), p);
                p
            }
        };
        let info = market_info(env, &r.market)?;
        let mark = usd_ceil(r.principal + r.interest, price, info.decimals)?;
        total = total
            .checked_add(r.booked_usd.max(mark))
            .ok_or(V3Error::Overflow)?;
    }
    let legacy: Address = inst(env, &Key::Legacy)?;
    let legacy_units = LegacyControllerClient::new(env, &legacy).get_exposure(credit_id);
    // V1 ZUSD/tUSDC base units are 7-decimal USD test units: micros = ceil(units / 10).
    let legacy_usd = (legacy_units + 9) / 10;
    total = total.checked_add(legacy_usd).ok_or(V3Error::Overflow)?;
    Ok((total, list.len()))
}

#[cfg(feature = "contract")]
#[contract]
pub struct CreditControllerV3;

#[cfg(feature = "contract")]
#[contractimpl]
impl CreditControllerV3 {
    #[allow(clippy::too_many_arguments)]
    pub fn __constructor(
        env: Env,
        admin: Address,
        credential_registry: Address,
        tier_registry: Address,
        verifier: Address,
        oracle_router: Address,
        asset_registry: Address,
        legacy_controller: Address,
    ) {
        let s = env.storage().instance();
        s.set(&Key::Admin, &admin);
        s.set(&Key::CredentialRegistry, &credential_registry);
        s.set(&Key::TierRegistry, &tier_registry);
        s.set(&Key::Verifier, &verifier);
        s.set(&Key::OracleRouter, &oracle_router);
        s.set(&Key::AssetRegistry, &asset_registry);
        s.set(&Key::Legacy, &legacy_controller);
        s.set(&Key::Paused, &false);
        bump_instance(&env);
    }

    /// Takes the credit domain from the V1 controller, so credit IDs and therefore history and
    /// exposure stay the same across versions, and derives the V3 proof domain from it. The
    /// passphrase must hash to this ledger's network id. Repeating it is a no-op.
    pub fn init_domains(env: Env, network_passphrase: String) -> Result<BytesN<32>, V3Error> {
        admin(&env)?.require_auth();
        if env
            .crypto()
            .sha256(&network_passphrase.to_bytes())
            .to_array()
            != env.ledger().network_id().to_array()
        {
            return Err(V3Error::InvalidEncoding);
        }
        let legacy: Address = inst(&env, &Key::Legacy)?;
        let credit = LegacyControllerClient::new(&env, &legacy).get_credit_domain();
        let proof = proof_domain_from_credit_domain(&env, &credit, CIRCUIT_VERSION_V3_NUM)
            .map_err(|_| V3Error::InvalidEncoding)?;
        let s = env.storage().instance();
        match s.get::<_, BytesN<32>>(&Key::ProofDomain) {
            Some(cur) if cur == proof => {}
            Some(_) => return Err(V3Error::AlreadyInitialized),
            None => {
                s.set(&Key::CreditDomain, &credit);
                s.set(&Key::ProofDomain, &proof);
            }
        }
        bump_instance(&env);
        Ok(proof)
    }

    /// Registers a market for one debt asset. Repeating it with the same asset is a no-op and never
    /// re-enables a disabled market.
    pub fn register_market(env: Env, market: Address, asset: Address) -> Result<(), V3Error> {
        admin(&env)?.require_auth();
        if let Some(info) = pget::<MarketInfo>(&env, &Key::Market(market.clone())) {
            return if info.asset == asset {
                Ok(())
            } else {
                Err(V3Error::AlreadyInitialized)
            };
        }
        let registry: Address = inst(&env, &Key::AssetRegistry)?;
        let cfg = AssetRegistryClient::new(&env, &registry)
            .try_get_asset(&asset)
            .map_err(|_| V3Error::UnknownAsset)?
            .map_err(|_| V3Error::UnknownAsset)?;
        pset(
            &env,
            &Key::Market(market),
            &MarketInfo {
                asset,
                decimals: cfg.decimals,
                enabled: true,
            },
        );
        bump_instance(&env);
        Ok(())
    }

    /// Blocks new loans on a market; repayments and settlements of its open loans still work.
    pub fn set_market_enabled(env: Env, market: Address, enabled: bool) -> Result<(), V3Error> {
        admin(&env)?.require_auth();
        let mut info = market_info(&env, &market)?;
        info.enabled = enabled;
        pset(&env, &Key::Market(market), &info);
        bump_instance(&env);
        Ok(())
    }

    pub fn set_paused(env: Env, paused: bool) -> Result<(), V3Error> {
        admin(&env)?.require_auth();
        env.storage().instance().set(&Key::Paused, &paused);
        bump_instance(&env);
        Ok(())
    }

    /// Lets `wallet` borrow under passports whose main wallet is `owner` (ADR 0003). Both sign.
    pub fn link_wallet(env: Env, owner: Address, wallet: Address) -> Result<(), V3Error> {
        if owner == wallet {
            return Err(V3Error::InvalidState);
        }
        owner.require_auth();
        wallet.require_auth();
        let k = Key::Link(LinkKey {
            owner: address_binding(&env, &owner),
            wallet: wallet.clone(),
        });
        pset(&env, &k, &true);
        bump_instance(&env);
        env.events().publish_event(&WalletLinkChangedV3 {
            owner,
            wallet,
            linked: true,
        });
        Ok(())
    }

    pub fn unlink_wallet(
        env: Env,
        by: Address,
        owner: Address,
        wallet: Address,
    ) -> Result<(), V3Error> {
        if by != owner && by != wallet {
            return Err(V3Error::Unauthorized);
        }
        by.require_auth();
        let k = Key::Link(LinkKey {
            owner: address_binding(&env, &owner),
            wallet: wallet.clone(),
        });
        if pget::<bool>(&env, &k) != Some(true) {
            return Err(V3Error::InvalidState);
        }
        premove(&env, &k);
        bump_instance(&env);
        env.events().publish_event(&WalletLinkChangedV3 {
            owner,
            wallet,
            linked: false,
        });
        Ok(())
    }

    pub fn is_wallet_linked(env: Env, owner: Address, wallet: Address) -> bool {
        pget::<bool>(
            &env,
            &Key::Link(LinkKey {
                owner: address_binding(&env, &owner),
                wallet,
            }),
        ) == Some(true)
    }

    /// Checks one V3 borrow request end to end and books it. Called by the market inside the
    /// borrower's transaction; any failure later in that transaction reverts the booking too.
    pub fn authorize_and_reserve(
        env: Env,
        market: Address,
        loan_id: u64,
        borrower: Address,
        request: BorrowRequest,
        proof: Groth16Proof,
        signals: PublicSignalsV3,
    ) -> Result<ReservationV3, V3Error> {
        if env.storage().instance().get(&Key::Paused).unwrap_or(false) {
            return Err(V3Error::Paused);
        }
        market.require_auth();
        borrower.require_auth_for_args(
            (
                market.clone(),
                borrower.clone(),
                request.clone(),
                signals.clone(),
            )
                .into_val(&env),
        );
        let info = market_info(&env, &market)?;
        if !info.enabled {
            return Err(V3Error::UnknownMarket);
        }
        let reg = AssetRegistryClient::new(&env, &inst::<Address>(&env, &Key::AssetRegistry)?);
        let cfg = reg
            .try_get_asset(&info.asset)
            .map_err(|_| V3Error::UnknownAsset)?
            .map_err(|_| V3Error::UnknownAsset)?;
        if !cfg.borrow_enabled {
            return Err(V3Error::AssetDisabled);
        }
        if cfg.decimals != info.decimals {
            return Err(V3Error::InvalidTerms);
        }
        if request.principal < cfg.min_loan || request.principal > cfg.max_loan {
            return Err(V3Error::InvalidAmount);
        }
        signals.validate_canonical()?;
        let lk = Key::Reservation(LoanKey {
            market: market.clone(),
            loan_id,
        });
        if env.storage().persistent().has(&lk) {
            return Err(V3Error::DuplicateLoan);
        }
        if pget::<bool>(&env, &Key::Nullifier(signals.nullifier.clone())).is_some() {
            return Err(V3Error::Replay);
        }

        // Bindings: network, controller and circuit version; this market; this signer.
        if signals.domain != inst::<BytesN<32>>(&env, &Key::ProofDomain)? {
            return Err(V3Error::InvalidProof);
        }
        let borrower_binding = address_binding(&env, &borrower);
        if signals.market_binding != address_binding(&env, &market)
            || signals.borrower_binding != borrower_binding
        {
            return Err(V3Error::InvalidProof);
        }
        let unbound = signals.owner.to_array() == [0u8; 32];
        if !unbound
            && signals.owner != borrower_binding
            && pget::<bool>(
                &env,
                &Key::Link(LinkKey {
                    owner: signals.owner.clone(),
                    wallet: borrower.clone(),
                }),
            ) != Some(true)
        {
            return Err(V3Error::WalletNotLinked);
        }

        // The signed request and the proof describe the same loan.
        if request.tier_id != signals.tier_id
            || request.principal != signals.principal
            || request.duration != signals.duration
            || request.quote_expiry != signals.quote_expiry
        {
            return Err(V3Error::InvalidProof);
        }
        let now = env.ledger().timestamp();
        let epoch = epoch_from_timestamp(now);
        if signals.epoch != epoch {
            return Err(V3Error::StaleEpoch);
        }
        if signals.quote_expiry < now || signals.quote_expiry > now + MAX_QUOTE_HORIZON {
            return Err(V3Error::QuoteExpired);
        }

        // Credential root and tier policy.
        let cred =
            CredentialRegistryClient::new(&env, &inst::<Address>(&env, &Key::CredentialRegistry)?);
        if !cred.is_active(&signals.root, &epoch) {
            return Err(V3Error::InactiveRoot);
        }
        let root_rec = cred
            .try_get_root(&signals.root)
            .map_err(|_| V3Error::InactiveRoot)?
            .map_err(|_| V3Error::InactiveRoot)?;
        let tiers =
            TierPolicyRegistryClient::new(&env, &inst::<Address>(&env, &Key::TierRegistry)?);
        let policy = tiers
            .try_get_active(&market, &signals.tier_id)
            .map_err(|_| V3Error::InactivePolicy)?
            .map_err(|_| V3Error::InactivePolicy)?;
        if policy.hash != signals.policy_hash {
            return Err(V3Error::InactivePolicy);
        }
        let t = &policy.terms;
        if request.duration < t.min_duration || request.duration > t.max_duration {
            return Err(V3Error::InvalidTerms);
        }

        // History: the stored record, never the witness.
        let credit_id = signals.credit_id.clone();
        let mut h = history(&env, &credit_id);
        if signals.history_version != h.version {
            return Err(V3Error::StaleHistory);
        }
        if h.unresolved_defaults > 0 {
            return Err(V3Error::UnresolvedDefault);
        }
        history_allows(&h, &policy)?;

        // Exposure in USD micros.
        let (prior, open) = existing_risk(&env, &credit_id, now)?;
        if open >= MAX_ACTIVE_LOANS {
            return Err(V3Error::TooManyLoans);
        }
        let router = OracleRouterClient::new(&env, &inst::<Address>(&env, &Key::OracleRouter)?);
        let price = router
            .try_price(&info.asset)
            .map_err(|_| V3Error::OracleUnavailable)?
            .map_err(|_| V3Error::OracleUnavailable)?
            .micros;
        let interest = simple_interest(request.principal, t.apr_bps, request.duration)?;
        let booked = usd_ceil(request.principal + interest, price, info.decimals)?;
        let principal_usd_ceil = usd_ceil(request.principal, price, info.decimals)?;
        if principal_usd_ceil > t.max_loan_usd {
            return Err(V3Error::InvalidTerms);
        }
        if booked > signals.request_usd || prior > signals.prior_risk_usd {
            return Err(V3Error::RiskBoundExceeded);
        }
        if let Some(rec) = pget::<AllowanceRecord>(&env, &Key::Allowance(credit_id.clone())) {
            if rec.root_version > root_rec.version
                || (rec.root_version == root_rec.version
                    && rec.allowance_usd != signals.allowance_usd)
            {
                return Err(V3Error::InvalidState);
            }
        }
        let risk_after = prior.checked_add(booked).ok_or(V3Error::Overflow)?;
        if risk_after > signals.allowance_usd {
            return Err(V3Error::AllowanceExceeded);
        }

        // The proof itself.
        let raw = signals.to_raw_signals(&env)?;
        let verifier = ZkVerifierV3Client::new(&env, &inst::<Address>(&env, &Key::Verifier)?);
        let ok = verifier
            .try_verify(&proof, &raw)
            .map_err(|_| V3Error::InvalidProof)?
            .map_err(|_| V3Error::InvalidProof)?;
        if !ok {
            return Err(V3Error::InvalidProof);
        }

        // Book it.
        let principal_usd_floor = usd_floor(request.principal, price, info.decimals)?;
        let eligible_key = Key::EligibleOpen(CreditAssetKey {
            credit_id: credit_id.clone(),
            asset: info.asset.clone(),
        });
        let count_eligible = !env.storage().persistent().has(&eligible_key)
            && principal_usd_floor >= MIN_QUALIFYING_USD
            && request.duration >= MIN_QUALIFYING_HOLD;
        if count_eligible {
            pset(&env, &eligible_key, &loan_id);
        }
        let r = ReservationV3 {
            market: market.clone(),
            loan_id,
            credit_id: credit_id.clone(),
            borrower,
            asset: info.asset,
            tier_id: signals.tier_id,
            principal: request.principal,
            interest,
            booked_usd: booked,
            principal_usd_floor,
            opened_at: now,
            due_at: now.checked_add(request.duration).ok_or(V3Error::Overflow)?,
            policy_version: policy.version,
            count_eligible,
            status: ReservationStatus::Active,
            shortfall: 0,
        };
        save_reservation(&env, &r);
        pset(&env, &Key::Nullifier(signals.nullifier.clone()), &true);
        let mut list = active(&env, &credit_id);
        list.push_back(LoanKey {
            market: market.clone(),
            loan_id,
        });
        pset(&env, &Key::Active(credit_id.clone()), &list);
        pset(
            &env,
            &Key::Allowance(credit_id.clone()),
            &AllowanceRecord {
                root_version: root_rec.version,
                allowance_usd: signals.allowance_usd,
            },
        );
        if h.created_at == 0 {
            h.created_at = now;
        }
        h.active_count += 1;
        h.version += 1;
        pset(&env, &Key::History(credit_id.clone()), &h);
        bump_instance(&env);
        env.events().publish_event(&CreditReservedV3 {
            market,
            credit_id,
            loan_id,
            tier_id: r.tier_id,
            principal: r.principal,
            booked_usd: booked,
            risk_after_usd: risk_after,
        });
        Ok(r)
    }

    /// Market-only, once per loan, inside the transaction that moved the full repayment. On time
    /// means at or before `due_at` by ledger time.
    pub fn record_repayment(
        env: Env,
        market: Address,
        loan_id: u64,
    ) -> Result<ReservationV3, V3Error> {
        market.require_auth();
        let mut r = reservation(&env, &market, loan_id)?;
        if r.status != ReservationStatus::Active {
            return Err(V3Error::InvalidState);
        }
        let now = env.ledger().timestamp();
        let on_time = now <= r.due_at;
        let qualifying = on_time && r.count_eligible && now - r.opened_at >= MIN_QUALIFYING_HOLD;
        let mut h = history(&env, &r.credit_id);
        h.total_closed += 1;
        h.lifetime_repaid_usd = h
            .lifetime_repaid_usd
            .checked_add(r.principal_usd_floor)
            .ok_or(V3Error::Overflow)?;
        if on_time {
            if qualifying {
                h.qualified_principal_usd = h
                    .qualified_principal_usd
                    .checked_add(r.principal_usd_floor)
                    .ok_or(V3Error::Overflow)?;
                h.qualifying_count += 1;
            }
        } else {
            h.late_count += 1;
        }
        h.last_repaid_at = now;
        h.active_count -= 1;
        h.version += 1;
        r.status = if on_time {
            ReservationStatus::Repaid
        } else {
            ReservationStatus::RepaidLate
        };
        close(&env, &r, &h);
        Ok(r)
    }

    /// Market-only, once per loan, after the collateral sale. A remaining principal shortfall keeps
    /// the credit ID blocked until `record_recovery` brings it to zero.
    pub fn record_sale(
        env: Env,
        market: Address,
        loan_id: u64,
        overdue: bool,
        shortfall: i128,
    ) -> Result<ReservationV3, V3Error> {
        market.require_auth();
        if shortfall < 0 {
            return Err(V3Error::InvalidAmount);
        }
        let mut r = reservation(&env, &market, loan_id)?;
        if r.status != ReservationStatus::Active || shortfall > r.principal {
            return Err(V3Error::InvalidState);
        }
        let mut h = history(&env, &r.credit_id);
        if overdue {
            h.default_count += 1;
            r.status = ReservationStatus::Defaulted;
        } else {
            h.liquidation_count += 1;
            r.status = ReservationStatus::Liquidated;
        }
        if shortfall > 0 {
            h.unresolved_defaults += 1;
        }
        r.shortfall = shortfall;
        h.active_count -= 1;
        h.version += 1;
        close(&env, &r, &h);
        Ok(r)
    }

    /// Market-only. Marks an open loan as being liquidated, or clears the mark after a cure.
    pub fn set_liquidating(
        env: Env,
        market: Address,
        loan_id: u64,
        on: bool,
    ) -> Result<(), V3Error> {
        market.require_auth();
        let r = reservation(&env, &market, loan_id)?;
        if r.status != ReservationStatus::Active {
            return Err(V3Error::InvalidState);
        }
        let k = Key::Liquidating(LoanKey { market, loan_id });
        if on {
            pset(&env, &k, &true);
        } else {
            premove(&env, &k);
        }
        bump_instance(&env);
        Ok(())
    }

    /// Market-only. Records an actual recovery payment against a sold loan's shortfall.
    pub fn record_recovery(
        env: Env,
        market: Address,
        loan_id: u64,
        amount: i128,
    ) -> Result<ReservationV3, V3Error> {
        market.require_auth();
        let mut r = reservation(&env, &market, loan_id)?;
        if !matches!(
            r.status,
            ReservationStatus::Defaulted | ReservationStatus::Liquidated
        ) || amount <= 0
            || amount > r.shortfall
        {
            return Err(V3Error::InvalidState);
        }
        r.shortfall -= amount;
        save_reservation(&env, &r);
        if r.shortfall == 0 {
            let mut h = history(&env, &r.credit_id);
            h.unresolved_defaults -= 1;
            h.version += 1;
            pset(&env, &Key::History(r.credit_id.clone()), &h);
            emit_history(&env, &r.credit_id, &h);
        }
        bump_instance(&env);
        Ok(r)
    }

    pub fn get_history(env: Env, credit_id: BytesN<32>) -> CreditHistory {
        history(&env, &credit_id)
    }

    pub fn get_reservation(
        env: Env,
        market: Address,
        loan_id: u64,
    ) -> Result<ReservationV3, V3Error> {
        reservation(&env, &market, loan_id)
    }

    pub fn get_active_loans(env: Env, credit_id: BytesN<32>) -> Vec<ReservationV3> {
        let mut out = Vec::new(&env);
        for k in active(&env, &credit_id).iter() {
            if let Ok(r) = reservation(&env, &k.market, k.loan_id) {
                out.push_back(r);
            }
        }
        out
    }

    /// Current risk in USD micros (booked or marked, whichever is larger, plus V1 exposure). This
    /// is the bound a new proof's `prior_risk_usd` must cover.
    pub fn get_risk_usd(env: Env, credit_id: BytesN<32>) -> Result<i128, V3Error> {
        Ok(existing_risk(&env, &credit_id, env.ledger().timestamp())?.0)
    }

    /// Highest tier of `market` the stored history unlocks, before passport and capacity checks.
    pub fn max_history_tier(env: Env, credit_id: BytesN<32>, market: Address) -> u32 {
        let h = history(&env, &credit_id);
        let Ok(reg) = inst::<Address>(&env, &Key::TierRegistry) else {
            return 0;
        };
        let tiers = TierPolicyRegistryClient::new(&env, &reg);
        let mut best = 0;
        for tier in 0..5u32 {
            if let Ok(Ok(p)) = tiers.try_get_active(&market, &tier) {
                if history_allows(&h, &p).is_ok() {
                    best = tier;
                }
            }
        }
        best
    }

    pub fn is_nullifier_used(env: Env, nullifier: BytesN<32>) -> bool {
        pget::<bool>(&env, &Key::Nullifier(nullifier)).is_some()
    }

    pub fn get_market(env: Env, market: Address) -> Result<MarketInfo, V3Error> {
        market_info(&env, &market)
    }

    pub fn get_proof_domain(env: Env) -> Result<BytesN<32>, V3Error> {
        inst(&env, &Key::ProofDomain)
    }

    pub fn get_credit_domain(env: Env) -> Result<BytesN<32>, V3Error> {
        inst(&env, &Key::CreditDomain)
    }

    pub fn admin(env: Env) -> Result<Address, V3Error> {
        admin(&env)
    }

    pub fn extend_ttl(env: Env) {
        bump_instance(&env);
    }

    pub fn extend_credit_ttl(env: Env, credit_id: BytesN<32>) {
        let store = env.storage().persistent();
        for k in [
            Key::History(credit_id.clone()),
            Key::Active(credit_id.clone()),
            Key::Allowance(credit_id),
        ] {
            if store.has(&k) {
                store.extend_ttl(&k, storage::TTL_THRESHOLD, storage::PERSISTENT_EXTEND_TO);
            }
        }
        bump_instance(&env);
    }

    pub fn extend_reservation_ttl(env: Env, market: Address, loan_id: u64) {
        let store = env.storage().persistent();
        let lk = LoanKey { market, loan_id };
        for k in [Key::Reservation(lk.clone()), Key::Liquidating(lk)] {
            if store.has(&k) {
                store.extend_ttl(&k, storage::TTL_THRESHOLD, storage::PERSISTENT_EXTEND_TO);
            }
        }
        bump_instance(&env);
    }

    pub fn extend_market_ttl(env: Env, market: Address) {
        let k = Key::Market(market);
        if env.storage().persistent().has(&k) {
            env.storage().persistent().extend_ttl(
                &k,
                storage::TTL_THRESHOLD,
                storage::PERSISTENT_EXTEND_TO,
            );
        }
        bump_instance(&env);
    }

    pub fn extend_nullifier_ttl(env: Env, nullifier: BytesN<32>) {
        let k = Key::Nullifier(nullifier);
        if env.storage().persistent().has(&k) {
            env.storage().persistent().extend_ttl(
                &k,
                storage::TTL_THRESHOLD,
                storage::PERSISTENT_EXTEND_TO,
            );
        }
        bump_instance(&env);
    }

    pub fn extend_link_ttl(env: Env, owner: Address, wallet: Address) {
        let k = Key::Link(LinkKey {
            owner: address_binding(&env, &owner),
            wallet,
        });
        if env.storage().persistent().has(&k) {
            env.storage().persistent().extend_ttl(
                &k,
                storage::TTL_THRESHOLD,
                storage::PERSISTENT_EXTEND_TO,
            );
        }
        bump_instance(&env);
    }
}

fn close(env: &Env, r: &ReservationV3, h: &CreditHistory) {
    save_reservation(env, r);
    premove(
        env,
        &Key::Liquidating(LoanKey {
            market: r.market.clone(),
            loan_id: r.loan_id,
        }),
    );
    remove_active(env, &r.credit_id, &r.market, r.loan_id);
    let ek = Key::EligibleOpen(CreditAssetKey {
        credit_id: r.credit_id.clone(),
        asset: r.asset.clone(),
    });
    if pget::<u64>(env, &ek) == Some(r.loan_id) && r.count_eligible {
        premove(env, &ek);
    }
    pset(env, &Key::History(r.credit_id.clone()), h);
    bump_instance(env);
    emit_history(env, &r.credit_id, h);
}

#[cfg(test)]
mod tests;
