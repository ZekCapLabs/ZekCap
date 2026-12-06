//! Shared H00 synthetic V3 fixture:
//! - 2 independent borrowers (`alice`, `bob`)
//! - 2 wallets for Alice (`alice_main`, `alice_alt`) plus an unrelated `stranger`
//! - Distinct `issuer` and protocol `admin`, plus `lp_senior`, `lp_junior`, and `buyer`
//! - 2 V3 markets (`market_usdc`, `market_eurc`) backed by separate vaults (`vault_usdc`, `vault_eurc`)
//! - 2 debt assets (`tUSDC`, `tEURC`) and native `XLM` SAC with controllable `MockReflector` & clock.

use asset_registry::{AssetRegistry, AssetRegistryClient};
use credential_registry::{CredentialRegistry, CredentialRegistryClient};
use credit_controller_v3::{CreditControllerV3, CreditControllerV3Client};
use lending_market_v3::{LendingMarketV3, LendingMarketV3Client};
use lending_vault::{LendingVault, LendingVaultClient};
use oracle_router::{OracleRouter, OracleRouterClient};
use soroban_sdk::testutils::{Address as _, Ledger};
use soroban_sdk::token::{StellarAssetClient, TokenClient};
use soroban_sdk::{contract, contractimpl, Address, Bytes, BytesN, Env, Map, String, Symbol, Vec};
use tier_policy_registry::{TierPolicyRegistry, TierPolicyRegistryClient};
use zekcap_fixed_point::epoch_from_timestamp;
use zekcap_interfaces::v3::{ReflectorAsset, ReflectorPriceData};
use zekcap_protocol_types::v3::{
    AssetConfig, BorrowRequest, PublicSignalsV3, TierTerms, Tranche, V3Error, USD,
};
use zekcap_protocol_types::Groth16Proof;
use zekcap_sdk::address_binding;
use zekcap_test_utils::v3::{tier_terms, V3_CREDIT_DOMAIN_HEX, V3_LEDGER_TS};

pub const PASSPHRASE: &str = "Test SDF Network ; September 2015";
pub const UNIT: i128 = 10_000_000;
pub const DAY: u64 = 86_400;

#[contract]
pub struct MockReflector;

#[contractimpl]
impl MockReflector {
    pub fn set(env: Env, feed: Symbol, price: i128, timestamp: u64) {
        let mut m: Map<Symbol, ReflectorPriceData> = env
            .storage()
            .instance()
            .get(&0u32)
            .unwrap_or(Map::new(&env));
        m.set(feed, ReflectorPriceData { price, timestamp });
        env.storage().instance().set(&0u32, &m);
    }

    pub fn lastprice(env: Env, asset: ReflectorAsset) -> Option<ReflectorPriceData> {
        let m: Map<Symbol, ReflectorPriceData> = env.storage().instance().get(&0u32)?;
        match asset {
            ReflectorAsset::Other(s) => m.get(s),
            ReflectorAsset::Stellar(_) => None,
        }
    }
}

#[contract]
pub struct MockLegacy;

#[contractimpl]
impl MockLegacy {
    pub fn set_credit_domain(env: Env, domain: BytesN<32>) {
        env.storage().instance().set(&0u32, &domain);
    }

    pub fn set_exposure(env: Env, credit_id: BytesN<32>, units: i128) {
        env.storage().instance().set(&credit_id, &units);
    }

    pub fn get_credit_domain(env: Env) -> BytesN<32> {
        env.storage().instance().get(&0u32).unwrap_or_else(|| {
            let mut out = [0u8; 32];
            for (i, byte) in out.iter_mut().enumerate() {
                let hi = V3_CREDIT_DOMAIN_HEX.as_bytes()[2 * i];
                let lo = V3_CREDIT_DOMAIN_HEX.as_bytes()[2 * i + 1];
                let nib = |c: u8| match c {
                    b'0'..=b'9' => c - b'0',
                    b'a'..=b'f' => c - b'a' + 10,
                    _ => c - b'A' + 10,
                };
                *byte = (nib(hi) << 4) | nib(lo);
            }
            BytesN::from_array(&env, &out)
        })
    }

    pub fn get_exposure(env: Env, credit_id: BytesN<32>) -> i128 {
        env.storage().instance().get(&credit_id).unwrap_or(0)
    }

    pub fn is_wallet_linked(_env: Env, _owner: Address, _wallet: Address) -> bool {
        false
    }
}

/// Stand-in verifier accepting canonical 18-signal arrays when testing controller/market/vault state
/// paths where policy terms or arbitrary borrowers change dynamically without regenerating a zkey.
#[contract]
pub struct MockV3Verifier;

#[contractimpl]
impl MockV3Verifier {
    pub fn set_accept(env: Env, accept: bool) {
        env.storage().instance().set(&0u32, &accept);
    }

    pub fn verify(
        env: Env,
        _proof: Groth16Proof,
        signals: Vec<BytesN<32>>,
    ) -> Result<bool, V3Error> {
        if signals.len() != 18 {
            return Err(V3Error::InvalidEncoding);
        }
        Ok(env.storage().instance().get(&0u32).unwrap_or(true))
    }

    pub fn vk_metadata(env: Env) -> (BytesN<32>, BytesN<32>, u32) {
        (
            BytesN::from_array(&env, &[0; 32]),
            BytesN::from_array(&env, &[0; 32]),
            18,
        )
    }
}

pub struct V3MarketPair {
    pub market: LendingMarketV3Client<'static>,
    pub vault: LendingVaultClient<'static>,
    pub debt_token: Address,
}

pub struct V3Fixture {
    pub env: Env,
    pub admin: Address,
    pub issuer: Address,
    pub alice_main: Address,
    pub alice_alt: Address,
    pub bob: Address,
    pub stranger: Address,
    pub lp_senior: Address,
    pub lp_junior: Address,
    pub buyer: Address,
    pub xlm: Address,
    pub usdc: Address,
    pub eurc: Address,
    pub cred_reg: CredentialRegistryClient<'static>,
    pub asset_reg: AssetRegistryClient<'static>,
    pub router: OracleRouterClient<'static>,
    pub reflector: MockReflectorClient<'static>,
    pub tiers: TierPolicyRegistryClient<'static>,
    pub controller: CreditControllerV3Client<'static>,
    pub legacy: MockLegacyClient<'static>,
    pub verifier_id: Address,
    pub m_usdc: V3MarketPair,
    pub m_eurc: V3MarketPair,
    pub root: BytesN<32>,
    pub alice_credit_id: BytesN<32>,
    pub bob_credit_id: BytesN<32>,
    nonce_seq: u32,
}

pub fn make_fr(env: &Env, tag: u8, seq: u32) -> BytesN<32> {
    let mut b = [tag; 32];
    b[0] = 0;
    b[28..32].copy_from_slice(&seq.to_be_bytes());
    BytesN::from_array(env, &b)
}

impl Default for V3Fixture {
    fn default() -> Self {
        Self::new()
    }
}

impl V3Fixture {
    /// Builds the full V3 synthetic protocol (`MockV3Verifier` for flexible state tests;
    /// real BN254 Groth16 proofs run in `contracts/zk-verifier-v3` and `contracts/lending-market-v3`).
    pub fn new() -> Self {
        let env = Env::default();
        env.mock_all_auths();
        env.cost_estimate().budget().reset_unlimited();
        env.ledger().set_timestamp(V3_LEDGER_TS);
        env.ledger().set_sequence_number(100);
        let nid = env
            .crypto()
            .sha256(&Bytes::from_slice(&env, PASSPHRASE.as_bytes()))
            .to_array();
        env.ledger().set_network_id(nid);

        let admin = Address::generate(&env);
        let issuer = Address::generate(&env);
        let alice_main = Address::generate(&env);
        let alice_alt = Address::generate(&env);
        let bob = Address::generate(&env);
        let stranger = Address::generate(&env);
        let lp_senior = Address::generate(&env);
        let lp_junior = Address::generate(&env);
        let buyer = Address::generate(&env);

        let xlm_admin = Address::generate(&env);
        let xlm = env.register_stellar_asset_contract_v2(xlm_admin).address();
        let usdc = env
            .register_stellar_asset_contract_v2(admin.clone())
            .address();
        let eurc = env
            .register_stellar_asset_contract_v2(admin.clone())
            .address();

        let cred_id = env.register(CredentialRegistry, (admin.clone(),));
        let cred_reg = CredentialRegistryClient::new(&env, &cred_id);
        cred_reg.set_issuer(&issuer, &true);
        let root = make_fr(&env, 0x22, 1);
        cred_reg.publish_root(
            &issuer,
            &root,
            &1,
            &0,
            &(epoch_from_timestamp(V3_LEDGER_TS) + 10_000),
        );

        let asset_reg_id = env.register(AssetRegistry, (admin.clone(),));
        let asset_reg = AssetRegistryClient::new(&env, &asset_reg_id);
        for (tok, sym, feed) in [(&usdc, "tUSDC", "USDC"), (&eurc, "tEURC", "EURC")] {
            asset_reg.set_asset(&AssetConfig {
                token: tok.clone(),
                symbol: String::from_str(&env, sym),
                decimals: 7,
                oracle_symbol: Symbol::new(&env, feed),
                max_price_age: 900,
                min_loan: 1,
                max_loan: 10_000_000 * UNIT,
                borrow_enabled: true,
                deposit_enabled: true,
                synthetic: true,
            });
        }

        let refl_id = env.register(MockReflector, ());
        let reflector = MockReflectorClient::new(&env, &refl_id);
        let router_id = env.register(
            OracleRouter,
            (
                admin.clone(),
                refl_id,
                14u32,
                asset_reg_id.clone(),
                xlm.clone(),
                900u64,
                300u64,
            ),
        );
        let router = OracleRouterClient::new(&env, &router_id);

        let tier_id = env.register(TierPolicyRegistry, (admin.clone(),));
        let tiers = TierPolicyRegistryClient::new(&env, &tier_id);

        let verifier_id = env.register(MockV3Verifier, ());
        let legacy_id = env.register(MockLegacy, ());
        let legacy = MockLegacyClient::new(&env, &legacy_id);

        let ctl_id = env.register(
            CreditControllerV3,
            (
                admin.clone(),
                cred_id,
                tier_id.clone(),
                verifier_id.clone(),
                router_id.clone(),
                asset_reg_id,
                legacy_id,
            ),
        );
        let controller = CreditControllerV3Client::new(&env, &ctl_id);
        controller.init_domains(&String::from_str(&env, PASSPHRASE));

        let init_pair = |debt: &Address| {
            let vault_id = env.register(LendingVault, (admin.clone(), debt.clone()));
            let vault = LendingVaultClient::new(&env, &vault_id);
            let market_id = env.register(
                LendingMarketV3,
                (
                    admin.clone(),
                    ctl_id.clone(),
                    vault_id.clone(),
                    router_id.clone(),
                    tier_id.clone(),
                    xlm.clone(),
                    debt.clone(),
                    7u32,
                    500u32,
                    1_800u64,
                ),
            );
            vault.set_market(&market_id);
            controller.register_market(&market_id, debt);
            for t in 0..5u32 {
                let p = tiers.publish(&market_id, &t, &tier_terms(t));
                tiers.activate(&market_id, &t, &p.version);
            }
            let sac = StellarAssetClient::new(&env, debt);
            sac.mint(&lp_senior, &(100_000 * UNIT));
            sac.mint(&lp_junior, &(25_000 * UNIT));
            vault.deposit(&lp_senior, &Tranche::Senior, &(100_000 * UNIT), &0);
            vault.deposit(&lp_junior, &Tranche::Junior, &(25_000 * UNIT), &0);
            V3MarketPair {
                market: LendingMarketV3Client::new(&env, &market_id),
                vault,
                debt_token: debt.clone(),
            }
        };

        let m_usdc = init_pair(&usdc);
        let m_eurc = init_pair(&eurc);

        let xlm_sac = StellarAssetClient::new(&env, &xlm);
        xlm_sac.mint(&alice_main, &(500_000 * UNIT));
        xlm_sac.mint(&alice_alt, &(500_000 * UNIT));
        xlm_sac.mint(&bob, &(500_000 * UNIT));
        xlm_sac.mint(&stranger, &(500_000 * UNIT));

        let alice_credit_id = make_fr_const(&BytesN::from_array(&env, &[0; 32]), 0xA1);
        let bob_credit_id = make_fr_const(&BytesN::from_array(&env, &[0; 32]), 0xB1);

        let f = Self {
            env,
            admin,
            issuer,
            alice_main,
            alice_alt,
            bob,
            stranger,
            lp_senior,
            lp_junior,
            buyer,
            xlm,
            usdc,
            eurc,
            cred_reg,
            asset_reg,
            router,
            reflector,
            tiers,
            controller,
            legacy,
            verifier_id,
            m_usdc,
            m_eurc,
            root,
            alice_credit_id,
            bob_credit_id,
            nonce_seq: 1,
        };
        f.set_prices(0.12, 1.0, 1.08);
        f
    }

    pub fn set_prices(&self, xlm_usd: f64, usdc_usd: f64, eurc_usd: f64) {
        let now = self.env.ledger().timestamp();
        let scale = |x: f64| (x * 1e14) as i128;
        self.reflector
            .set(&Symbol::new(&self.env, "XLM"), &scale(xlm_usd), &now);
        self.reflector
            .set(&Symbol::new(&self.env, "USDC"), &scale(usdc_usd), &now);
        self.reflector
            .set(&Symbol::new(&self.env, "EURC"), &scale(eurc_usd), &now);
    }

    pub fn advance(&self, secs: u64) {
        let now = self.env.ledger().timestamp();
        self.env.ledger().set_timestamp(now + secs);
        let seq = self.env.ledger().sequence();
        self.env
            .ledger()
            .set_sequence_number(seq + (secs / 5).max(1) as u32);
    }

    pub fn next_nonce(&mut self) -> BytesN<32> {
        let n = self.nonce_seq;
        self.nonce_seq += 1;
        make_fr(&self.env, 0x33, n)
    }

    pub fn sac(&self, token: &Address) -> StellarAssetClient<'static> {
        StellarAssetClient::new(&self.env, token)
    }

    pub fn tok(&self, token: &Address) -> TokenClient<'static> {
        TokenClient::new(&self.env, token)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn build_mock_signals(
        &mut self,
        market: &Address,
        borrower: &Address,
        owner_binding: BytesN<32>,
        credit_id: &BytesN<32>,
        allowance_usd: i128,
        tier_id: u32,
        principal: i128,
        duration: u64,
        prior_risk_usd: i128,
    ) -> (BorrowRequest, PublicSignalsV3) {
        let now = self.env.ledger().timestamp();
        let nonce = self.next_nonce();
        let mut nul = nonce.to_array();
        nul[1] = 0x77;
        let policy = self.tiers.get_active(market, &tier_id);
        let price = self
            .router
            .price(&if *market == self.m_usdc.market.address {
                self.usdc.clone()
            } else {
                self.eurc.clone()
            })
            .micros;
        let max_req_usd = ((principal * 2) * price / UNIT).max(10 * USD);
        let req = BorrowRequest {
            tier_id,
            principal,
            duration,
            max_xlm: i128::MAX,
            max_interest: i128::MAX,
            max_premium: i128::MAX,
            min_net: 0,
            quote_expiry: now + 600,
        };
        let sig = PublicSignalsV3 {
            root: self.root.clone(),
            credit_id: credit_id.clone(),
            owner: owner_binding,
            allowance_usd,
            policy_hash: policy.hash,
            tier_id,
            market_binding: address_binding(&self.env, market),
            borrower_binding: address_binding(&self.env, borrower),
            principal,
            request_usd: max_req_usd,
            prior_risk_usd,
            duration,
            quote_expiry: now + 600,
            nonce,
            nullifier: BytesN::from_array(&self.env, &nul),
            epoch: epoch_from_timestamp(now),
            domain: self.controller.get_proof_domain(),
            history_version: self.controller.get_history(credit_id).version,
        };
        (req, sig)
    }

    pub fn dummy_proof(&self) -> Groth16Proof {
        Groth16Proof {
            a: BytesN::from_array(&self.env, &[0; 64]),
            b: BytesN::from_array(&self.env, &[0; 128]),
            c: BytesN::from_array(&self.env, &[0; 64]),
        }
    }

    pub fn publish_lower_history_tier(
        &self,
        market: &Address,
        tier_id: u32,
        min_vol: i128,
        min_cnt: u32,
    ) {
        let mut t: TierTerms = tier_terms(tier_id);
        t.min_volume_usd = min_vol;
        t.min_count = min_cnt;
        let p = self.tiers.publish(market, &tier_id, &t);
        self.tiers.activate(market, &tier_id, &p.version);
    }

    pub fn address_binding(&self, a: &Address) -> BytesN<32> {
        address_binding(&self.env, a)
    }
}

fn make_fr_const(base: &BytesN<32>, tag: u8) -> BytesN<32> {
    let mut a = base.to_array();
    a[0] = 0;
    a[1] = tag;
    a[31] = 1;
    BytesN::from_array(base.env(), &a)
}
