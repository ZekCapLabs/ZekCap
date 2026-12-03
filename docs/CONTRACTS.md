# ZekCap — Soroban Smart Contracts Reference

---

## 1. Contract Inventory & Dependency Graph

| Contract | Crate | Dependencies | Responsibility |
|---|---|---|---|
| `CredentialRegistry` | `contracts/credential-registry` | None | Authorized issuer allowlist, monotonic active Merkle root publication/rotation/revocation, epoch window validation, emergency pause |
| `PolicyRegistry` | `contracts/policy-registry` | None | Per-market immutable versioned underwriting & pool terms, on-chain 2-layer Poseidon `policy_hash`, solvency rule (`max_collateral >= max_principal + max_interest`), market owner roles |
| `ZkVerifier` | `contracts/zk-verifier` | None | Pure BN254 Groth16 pairing verifier (`CAP-0074` host curves), embedded V1 verification key (`nPublic = 12`), canonical `< BN254_FR_MODULUS_BE` guard, immutable (no admin, no upgrade) |
| `CreditController` | `contracts/credit-controller` | `CredentialRegistry`, `PolicyRegistry`, `ZkVerifier` | Single global shared exposure ledger (`Exposure(credit_id)`), market enable/disable registry, one-shot domain binding, single-use `ConsumedNullifier`, freeze enforcement |
| `LendingMarket` | `contracts/lending-market` | `CreditController`, `PolicyRegistry`, `SAC` | Independent liquidity pools (`marketA`, `marketB`) with NAV-isolated LP shares, direct SAC custody & collateral escrow, fixed-term loans, liquidation via `settle_default` |

---

## 2. Exported Interfaces & Storage Boundaries

### `CredentialRegistry`
- **Methods:** `__constructor(admin)`, `admin()`, `is_issuer(issuer)`, `set_issuer(issuer, enabled)`, `set_paused(paused)`, `is_paused()`, `publish_root(issuer, root, version, valid_from, valid_until)`, `rotate_root(...)`, `revoke_root(caller, root)`, `is_active(root, epoch) -> bool`, `get_root(root) -> RootRecord`, `active_root() -> RootRecord`, `extend_ttl()`, `extend_root_ttl(issuer, root)`.
- **Security Guarantees:** Prior active roots automatically transition to `RootStatus::Retired`; retired or revoked roots can never be re-published or re-activated; `is_active` fails closed when paused, retired, revoked, disabled issuer, missing/archived key, or out-of-window epoch.
- **Events:** `IssuerUpdated`, `RootPublished`, `RootRevoked`, `RegistryPausedUpdated`.

### `PolicyRegistry`
- **Methods:** `__constructor(admin)`, `admin()`, `get_market_owner(market)`, `register_market_owner(market, owner)`, `publish_policy(market, terms) -> Policy`, `activate_policy(market, version) -> Policy`, `get_active_policy(market) -> Policy`, `get_policy(market, version) -> Policy`, `extend_ttl()`, `extend_market_policy_ttl(market, version)`.
- **Security Guarantees:** Historical `(market, version)` policies are append-only immutable; `validate_and_hash_terms` enforces `u64` / `MAX_BPS` / `10_000 <= collateral_bps <= MAX_COLLATERAL_BPS` bounds and computes exact 2-layer Poseidon `policy_hash`.
- **Events:** `MarketOwnerUpdated`, `PolicyPublished`, `PolicyActivated`.

### `ZkVerifier`
- **Methods:** `verify(proof: Groth16Proof, pub_signals: Vec<BytesN<32>>) -> bool`, `vk_metadata() -> (BytesN<32>, BytesN<32>, u32)`, `extend_ttl()`. No constructor, no admin, no `upgrade`: the verification key can only change with a new deployment, and the controller trusts only the verifier address it was constructed with.
- **Security Guarantees:** Enforces exact `nPublic = 12` length, validates every public signal big-endian `< BN254_FR_MODULUS_BE` (`n` vs `n + r` anti-malleability), and runs `env.crypto().bn254().pairing_check(...)` on `pi_a`, `pi_b`, `pi_c` with negated proof point (`-A`).

### `CreditController`
- **Methods:** `__constructor(admin, credential_registry, policy_registry, verifier)`, `init_domains(network_passphrase) -> BytesN<32>`, `admin()`, `register_market(market)`, `enable_market(market)`, `disable_market(market)`, `set_paused(paused)`, `set_frozen(credit_id, frozen)`, `is_market_enabled(market) -> bool`, `authorize_and_reserve(market, loan_id, borrower, amount, proof, signals)`, `release(market, loan_id, defaulted)`, `get_canonical_allowance(credit_id) -> Option<(u32, i128)>`, `get_exposure(credit_id) -> i128`, `get_market_exposure(market, credit_id) -> i128`, `get_reservation(market, loan_id) -> Reservation`, `is_nullifier_used(nullifier) -> bool`, `get_proof_domain() -> BytesN<32>`, `get_credit_domain() -> BytesN<32>`, `credential_registry()`, `policy_registry()`, `verifier()`, `extend_ttl()`, `extend_credit_ttl(market, loan_id, credit_id, nullifier)`.
- **Security Guarantees:** Dual authorization (`market.require_auth()` + `borrower.require_auth_for_args((market, borrower, amount, signals))`), domains derived on-chain by `init_domains` from the controller's own address and a passphrase that must hash to the ledger network id (run by `ctg wire`, repeat is a no-op, never changes once set), `register_market` never re-enables a disabled market (that takes `enable_market`), persistent nullifier & exposure keys, monotonic canonical allowance consistency check against `CanonicalAllowance(credit_id)`.
- **Events:** `MarketStatusChanged`, `CreditReserved`, `CreditReleased`, `CreditFreezeChanged`.

### `XlmMarket` (ADR 0004)
- **Instances:** `xlmMarketQ` (Quartz, 150%, maintenance 120%) and `xlmMarketO` (Onyx, 130%, maintenance 104%). Debt token tUSDC, collateral native XLM, oracle Reflector (SEP-40).
- **Methods:** `__constructor(admin, controller, policy_registry, debt_asset, collateral_asset, oracle, maintenance_bps)`, `deposit`, `withdraw`, `quote(amount) -> XlmQuote`, `borrow(borrower, amount, max_collateral_xlm, max_interest, proof, signals) -> XlmLoan`, `repay(borrower, loan_id)`, `add_collateral(borrower, loan_id, amount)`, `health(loan_id) -> Health`, `liquidate(buyer, loan_id, max_payment)`, `claim_surplus`, getters.
- **Rules:** collateral `ceil(P * p_debt * bps / (10000 * p_xlm))` from prices read at execution; prices older than 15 minutes, from the future or more than one update apart are refused (#31). Repayment needs no price. Liquidation when overdue or health below maintenance; the buyer pays the oracle value minus 5% in tUSDC for the whole lot, the pool takes principal and interest first, the surplus goes to the borrower. A principal shortfall releases the reservation as a default and freezes the credit ID.
- **Errors:** codes 1 to 21 keep their `ZekCapError` meaning; 30 OracleUnavailable, 31 OracleStale, 32 NotLiquidatable.
- **Events:** `XlmLoanOpened`, `XlmLoanRepaid`, `CollateralAdded`, `XlmLoanLiquidated`, `XlmLiquidityChanged`.

### `LendingMarket`
- **Methods:** `__constructor(admin, controller, asset, policy_registry)`, `admin()`, `set_paused(paused)`, `set_controller(controller)`, `deposit(lp, amount, min_shares) -> i128`, `withdraw(lp, shares, min_amount) -> i128`, `borrow(borrower, amount, max_collateral, max_interest, proof, signals) -> Loan`, `repay(borrower, loan_id) -> Loan`, `settle_default(loan_id) -> Loan`, `claim_surplus(borrower) -> i128`, `claimable_surplus(borrower) -> i128`, `claimable_surplus_total() -> i128`, `get_loan(loan_id) -> Loan`, `get_pool() -> PoolState`, `get_shares(lp) -> i128`, `next_loan_id() -> u64`, `controller()`, `policy_registry()`, `extend_ttl()`, `extend_loan_ttl(loan_id)`, `extend_lp_ttl(lp)`, `extend_claimable_surplus_ttl(borrower)`.
- **Security Guarantees:** `set_controller` rejects updates while `outstanding_principal > 0`; `pause` blocks new borrows/deposits while leaving `repay` and `settle_default` active; atomic rollback on failed `SAC.transfer` or `CreditController` error; `settle_default` attempts synchronous push surplus transfer via `try_transfer` and falls back to pull `ClaimableSurplus(borrower)` (isolated from LP NAV via `ClaimableSurplusTotal`) so blocked/missing borrower trustlines cannot halt liquidation; direct SAC transfers eliminate `approve` overhang.
- **Events:** `LiquidityDeposited`, `LiquidityWithdrawn`, `LoanOpened`, `LoanRepaid`, `LoanDefaulted`, `SurplusDeferred`, `SurplusClaimed`.

---

## 3. V3 Contracts (ADR 0005)

Seven codebases, 13 instances, deployed and wired with the V1 set by the same `caatinga.config.ts`. Errors share one enum, `V3Error` (codes 40 to 79, `crates/protocol-types/src/v3.rs`), so they never collide with V1 codes.

| Contract | Crate | Instances | Depends on | Responsibility |
|---|---|---|---|---|
| `AssetRegistry` | `contracts/asset-registry` | 1 | none | Debt asset allowlist: decimals, Reflector symbol, max price age, loan bounds, enabled flags, synthetic flag |
| `OracleRouter` | `contracts/oracle-router` | 1 | Reflector, `AssetRegistry` | XLM and debt prices in USD micros; refuses zero, future, stale (`> max age`) and out-of-step (`> 300 s` apart) pairs |
| `TierPolicyRegistry` | `contracts/tier-policy-registry` | 1 | none | Immutable versioned tier policies per (market, tier), Poseidon policy hash computed on-chain |
| `ZkVerifierV3` | `contracts/zk-verifier-v3` | 1 | none | Groth16 BN254 verification of `CreditAuthorizationV3`, 18 signals; immutable |
| `CreditControllerV3` | `contracts/credit-controller-v3` | 1 | `CredentialRegistry`, `TierPolicyRegistry`, `ZkVerifierV3`, `OracleRouter`, `AssetRegistry`, V1 `CreditController` | Proof acceptance, one USD limit across assets and V1 debt, repayment history, nullifiers, reservations |
| `LendingVault` | `contracts/lending-vault` | 4 (tUSDC, tEURC, tUSDT0, tETH) | debt SAC | Senior and junior tranches, reserves, waterfall, sale surplus claims |
| `LendingMarketV3` | `contracts/lending-market-v3` | 4 | `CreditControllerV3`, `LendingVault`, `OracleRouter`, `TierPolicyRegistry`, XLM SAC | XLM custody, quote, borrow, repay, top-up, liquidation lifecycle |

### `AssetRegistry`
- **Methods:** `__constructor(admin)`, `admin()`, `set_asset(config)`, `set_enabled(token, borrow, deposit)`, `get_asset(token)`, `assets()`, `extend_ttl()`.
- **Events:** `AssetConfigured`.

### `OracleRouter`
- **Methods:** `__constructor(admin, reflector, reflector_decimals, asset_registry, xlm_token, xlm_max_age, max_skew)`, `price(token) -> UsdPrice`, `pair(collateral, debt) -> (UsdPrice, UsdPrice)`, `reflector()`, `xlm_token()`, `asset_registry()`, `set_reflector(reflector, decimals)`, `extend_ttl()`.
- **Rules:** Reflector prices (14 decimals) are truncated to USD micros (6 decimals).

### `TierPolicyRegistry`
- **Methods:** `__constructor(admin)`, `admin()`, `publish(market, tier_id, terms) -> TierPolicy`, `activate(market, tier_id, version)`, `get_active(market, tier_id)`, `get_policy(market, tier_id, version)`, `extend_ttl()`.
- **Rules:** versions are append-only; a loan snapshots its policy at origination. **Events:** `PolicyPublished`, `PolicyActivated`.

### `ZkVerifierV3`
- **Methods:** `verify(proof, pub_signals) -> Result<bool>`, `vk_metadata()`, `extend_ttl()`.
- **Rules:** a wrong signal count is `Err(InvalidEncoding)` (#46); any signal `>= r` returns `false` before field conversion.

### `CreditControllerV3`
- **Methods:** `__constructor(admin, credential_registry, tier_registry, verifier, oracle_router, asset_registry, legacy_controller)`, `init_domains(network_passphrase)`, `register_market(market, asset)`, `set_market_enabled(market, enabled)`, `set_paused(paused)`, `link_wallet`, `unlink_wallet`, `is_wallet_linked`, `authorize_and_reserve(market, loan_id, borrower, request, proof, signals)`, `record_repayment(market, loan_id)`, `record_sale(market, loan_id, overdue, shortfall)`, `set_liquidating(market, loan_id, on)`, `record_recovery(market, loan_id, amount)`, `get_history(credit_id)`, `get_reservation(market, loan_id)`, `get_active_loans(credit_id)`, `get_risk_usd(credit_id)`, `max_history_tier(credit_id, market)`, `is_nullifier_used(nullifier)`, `get_market(market)`, `get_proof_domain()`, `get_credit_domain()`, `admin()`, `extend_ttl()`.
- **Checks in `authorize_and_reserve`:** market registered and authenticated, borrower authenticated, root active, policy active and matching the proof, history version current (#63), tier open to the history (#64, #65), no overdue or liquidating loan (#66), no unresolved default (#67), at most 8 open loans (#68), per-loan cap at the fresh price (#75), booked value and existing risk at or below the proven bounds (#69), nullifier unused (#50), proof valid (#45).
- **Events:** `CreditReservedV3`, `HistoryUpdated`, `WalletLinkChangedV3`.

### `LendingVault`
- **Methods:** `__constructor(admin, asset)`, `set_market(market)` (once), `set_deposits_paused(paused)`, `deposit(owner, tranche, amount, min_shares)`, `redeem(owner, tranche, shares, min_assets)`, `preview_deposit`, `preview_redeem`, `get_position(owner, tranche)`, `get_state()`, `get_funding(loan_id)`, `claim_surplus(borrower)`, `claimable_surplus(borrower)`, `quarantined()`, `asset()`, `market()`, `admin()`, `extend_ttl()`; market-only `fund_loan`, `receive_repayment`, `settle_sale`, `receive_recovery`.
- **Rules:** redemptions only from free cash (#74); junior reserve cannot leave while loans are open; unsolicited transfers are quarantined outside both tranches. **Events:** `VaultDeposited`, `VaultRedeemed`, `GuaranteeReserved`, `GuaranteeReleased`, `GuaranteePaid`.

### `LendingMarketV3`
- **Methods:** `__constructor(admin, controller, vault, oracle_router, tier_registry, xlm, debt, debt_decimals, discount_bps, cure_seconds)`, `set_paused`, `quote(tier_id, principal, duration)`, `borrow(borrower, request, proof, signals)`, `repay(payer, loan_id)`, `add_collateral(payer, loan_id, amount)`, `health(loan_id)`, `start_liquidation(loan_id)`, `cancel_liquidation(loan_id)`, `settle_liquidation(buyer, loan_id, max_payment, min_xlm)`, `resolve_default(payer, loan_id, amount)`, `get_recovery`, `get_loan`, `get_loans_of(borrower, start, limit)`, `get_config`, `locked_xlm`, `next_loan_id`, `is_paused`, `extend_ttl()`.
- **Rules:** repayment never needs a price and stays open until the sale; pause blocks new loans only. **Events:** `LoanOpenedV3`, `LoanRepaidV3`, `CollateralAdded`, `LiquidationStarted`, `LiquidationCancelled`, `LoanSoldV3`, `RecoveryPaid`.
