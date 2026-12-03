//! Cross-contract clients for V3 (ADR 0005). Call graph is acyclic:
//! market -> controller -> {registries, verifier, oracle router, legacy controller};
//! market -> vault -> token; market -> oracle router -> Reflector.

use soroban_sdk::{contractclient, Address, BytesN, Env, Symbol, Vec};
use zekcap_protocol_types::v3::{
    AssetConfig, BorrowRequest, CreditHistory, PublicSignalsV3, ReservationV3, SaleOutcome,
    TierPolicy, UsdPrice, V3Error,
};
use zekcap_protocol_types::Groth16Proof;

#[contractclient(name = "AssetRegistryClient")]
pub trait AssetRegistryInterface {
    fn get_asset(env: Env, token: Address) -> Result<AssetConfig, V3Error>;
    fn assets(env: Env) -> Vec<Address>;
}

#[contractclient(name = "OracleRouterClient")]
pub trait OracleRouterInterface {
    fn price(env: Env, token: Address) -> Result<UsdPrice, V3Error>;
    fn pair(env: Env, collateral: Address, debt: Address) -> Result<(UsdPrice, UsdPrice), V3Error>;
}

#[contractclient(name = "TierPolicyRegistryClient")]
pub trait TierPolicyRegistryInterface {
    fn get_active(env: Env, market: Address, tier_id: u32) -> Result<TierPolicy, V3Error>;
    fn get_policy(
        env: Env,
        market: Address,
        tier_id: u32,
        version: u32,
    ) -> Result<TierPolicy, V3Error>;
}

#[contractclient(name = "ZkVerifierV3Client")]
pub trait ZkVerifierV3Interface {
    fn vk_metadata(env: Env) -> (BytesN<32>, BytesN<32>, u32);
    fn verify(env: Env, proof: Groth16Proof, pub_signals: Vec<BytesN<32>>)
        -> Result<bool, V3Error>;
}

/// The subset of the V1 controller V3 reads: the shared credit domain, legacy exposure and wallet
/// links (ADR 0003).
#[contractclient(name = "LegacyControllerClient")]
pub trait LegacyControllerInterface {
    fn get_credit_domain(env: Env) -> BytesN<32>;
    fn get_exposure(env: Env, credit_id: BytesN<32>) -> i128;
    fn is_wallet_linked(env: Env, owner: Address, wallet: Address) -> bool;
}

#[contractclient(name = "CreditControllerV3Client")]
pub trait CreditControllerV3Interface {
    fn authorize_and_reserve(
        env: Env,
        market: Address,
        loan_id: u64,
        borrower: Address,
        request: BorrowRequest,
        proof: Groth16Proof,
        signals: PublicSignalsV3,
    ) -> Result<ReservationV3, V3Error>;
    fn record_repayment(env: Env, market: Address, loan_id: u64) -> Result<ReservationV3, V3Error>;
    fn record_sale(
        env: Env,
        market: Address,
        loan_id: u64,
        overdue: bool,
        shortfall: i128,
    ) -> Result<ReservationV3, V3Error>;
    fn record_recovery(
        env: Env,
        market: Address,
        loan_id: u64,
        amount: i128,
    ) -> Result<ReservationV3, V3Error>;
    fn set_liquidating(env: Env, market: Address, loan_id: u64, on: bool) -> Result<(), V3Error>;
    fn get_history(env: Env, credit_id: BytesN<32>) -> CreditHistory;
}

#[contractclient(name = "LendingVaultClient")]
pub trait LendingVaultInterface {
    fn fund_loan(
        env: Env,
        loan_id: u64,
        borrower: Address,
        principal: i128,
        reserve: i128,
        premium: i128,
    ) -> Result<(), V3Error>;
    fn receive_repayment(
        env: Env,
        loan_id: u64,
        payer: Address,
        principal: i128,
        interest: i128,
    ) -> Result<(), V3Error>;
    fn settle_sale(
        env: Env,
        loan_id: u64,
        buyer: Address,
        bid: i128,
        principal: i128,
        interest: i128,
        borrower: Address,
    ) -> Result<SaleOutcome, V3Error>;
    fn receive_recovery(
        env: Env,
        loan_id: u64,
        payer: Address,
        amount: i128,
    ) -> Result<i128, V3Error>;
    fn asset(env: Env) -> Result<Address, V3Error>;
}

/// Reflector SEP-40 subset used by the router.
#[soroban_sdk::contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum ReflectorAsset {
    Stellar(Address),
    Other(Symbol),
}

#[soroban_sdk::contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ReflectorPriceData {
    pub price: i128,
    pub timestamp: u64,
}

#[contractclient(name = "ReflectorClient")]
pub trait ReflectorInterface {
    fn decimals(env: Env) -> u32;
    fn resolution(env: Env) -> u32;
    fn lastprice(env: Env, asset: ReflectorAsset) -> Option<ReflectorPriceData>;
}
