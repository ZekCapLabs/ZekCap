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
