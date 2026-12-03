use soroban_sdk::{contracttype, Address, BytesN, Env, IntoVal, TryFromVal, Val, Vec};
use zekcap_protocol_types::v3::{CreditHistory, ReservationV3, V3Error};

pub const TTL_THRESHOLD: u32 = 120_960;
pub const INSTANCE_EXTEND_TO: u32 = 518_400;
pub const PERSISTENT_EXTEND_TO: u32 = 2_592_000;

#[derive(Clone, Debug, Eq, PartialEq)]
#[contracttype]
pub struct MarketInfo {
    pub asset: Address,
    pub decimals: u32,
    pub enabled: bool,
}

#[derive(Clone)]
#[contracttype]
pub struct LoanKey {
    pub market: Address,
    pub loan_id: u64,
}

#[derive(Clone)]
#[contracttype]
pub struct CreditAssetKey {
    pub credit_id: BytesN<32>,
    pub asset: Address,
}

#[derive(Clone)]
#[contracttype]
pub struct LinkKey {
    pub owner: BytesN<32>,
    pub wallet: Address,
}

#[derive(Clone, Debug, Eq, PartialEq)]
#[contracttype]
pub struct AllowanceRecord {
    pub root_version: u32,
    pub allowance_usd: i128,
}

#[derive(Clone)]
#[contracttype]
pub enum Key {
    Admin,
    CredentialRegistry,
    TierRegistry,
    Verifier,
    OracleRouter,
    AssetRegistry,
    Legacy,
    CreditDomain,
    ProofDomain,
    Paused,
    Market(Address),
    History(BytesN<32>),
    Active(BytesN<32>),
    Reservation(LoanKey),
    Nullifier(BytesN<32>),
    Allowance(BytesN<32>),
    EligibleOpen(CreditAssetKey),
    Link(LinkKey),
    Liquidating(LoanKey),
}

pub fn bump_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, INSTANCE_EXTEND_TO);
}

pub fn inst<T: TryFromVal<Env, Val>>(env: &Env, k: &Key) -> Result<T, V3Error> {
    env.storage()
        .instance()
        .get(k)
        .ok_or(V3Error::NotInitialized)
}

pub fn pget<T: TryFromVal<Env, Val>>(env: &Env, k: &Key) -> Option<T> {
    let v = env.storage().persistent().get(k);
    if v.is_some() {
        env.storage()
            .persistent()
            .extend_ttl(k, TTL_THRESHOLD, PERSISTENT_EXTEND_TO);
    }
    v
}

pub fn pset<T: IntoVal<Env, Val>>(env: &Env, k: &Key, v: &T) {
    env.storage().persistent().set(k, v);
    env.storage()
        .persistent()
        .extend_ttl(k, TTL_THRESHOLD, PERSISTENT_EXTEND_TO);
}

pub fn premove(env: &Env, k: &Key) {
    env.storage().persistent().remove(k);
}

pub fn history(env: &Env, credit_id: &BytesN<32>) -> CreditHistory {
    pget(env, &Key::History(credit_id.clone())).unwrap_or_default()
}

pub fn active(env: &Env, credit_id: &BytesN<32>) -> Vec<LoanKey> {
    pget(env, &Key::Active(credit_id.clone())).unwrap_or(Vec::new(env))
}

pub fn reservation(env: &Env, market: &Address, loan_id: u64) -> Result<ReservationV3, V3Error> {
    pget(
        env,
        &Key::Reservation(LoanKey {
            market: market.clone(),
            loan_id,
        }),
    )
    .ok_or(V3Error::InvalidState)
}

pub fn save_reservation(env: &Env, r: &ReservationV3) {
    pset(
        env,
        &Key::Reservation(LoanKey {
            market: r.market.clone(),
            loan_id: r.loan_id,
        }),
        r,
    );
}

pub fn remove_active(env: &Env, credit_id: &BytesN<32>, market: &Address, loan_id: u64) {
    let list = active(env, credit_id);
    let mut out = Vec::new(env);
    for k in list.iter() {
        if !(k.market == *market && k.loan_id == loan_id) {
            out.push_back(k);
        }
    }
    pset(env, &Key::Active(credit_id.clone()), &out);
}
