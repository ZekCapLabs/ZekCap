# ZekCap Composability, Dependency Upgrades & Reentrancy Analysis

> **Mandatory Track A Deliverable:** Analyzes Soroban cross-contract call topology, runtime reentrancy semantics, dependency upgrade safety, shared accounting boundaries, and composability failure modes.

---

## 1. Directed Acyclic Call Topology

ZekCap enforces a **strictly acyclic** contract dependency and runtime invocation DAG:

```text
  LendingMarket (Market A / Market B)
      ├──▶ PolicyRegistry      (read active policy snapshot + solvency terms)
      ├──▶ SAC Token Contract  (direct transfer: collateral in, principal out / repay)
      └──▶ CreditController    (dual-auth exposure reservation & release)
              ├──▶ CredentialRegistry  (read-only active Merkle root + version check)
              ├──▶ PolicyRegistry      (read-only active policy hash check)
              └──▶ ZkVerifier          (pure stateless Groth16 BN254 pairing check)
```

### Key Structural Guarantees
- **One-way runtime invocation:** `CreditController` **never** calls back into `LendingMarket`.
- **Stateless pure verifier:** `ZkVerifier` has zero dependencies on `CredentialRegistry`, `PolicyRegistry`, or `CreditController`, making it reusable across upgrades and protocols.
- **No Cargo dependency cycles:** Sibling contracts communicate solely through generated Soroban interfaces in `crates/interfaces` (`#[contractclient]`) and shared schemas in `crates/protocol-types`.

---

## 2. Soroban Reentrancy Semantics & Mitigations

### Soroban Runtime Guarantees
Under Soroban host execution semantics (`soroban-env-host`), **cross-contract reentrancy into the same contract frame is disallowed by the Soroban runtime**: if Contract A invokes Contract B and Contract B (or a transitive callee C) attempts to invoke Contract A again while A's frame is active on the call stack, the Soroban host traps immediately with an error (the sole exception being custom account `__check_auth` validation inside top-level authorization, which occurs prior to normal state execution).

### Defense-in-Depth Inside ZekCap Contracts
1. **Checks-Effects-Interactions (CEI):**
   - `lending-market` validates pool liquidity, policy bounds, and slippage first; computes and commits updated `available_liquidity`, `outstanding_principal`, `locked_collateral_total`, and `Loan` state before external SAC transfers (`repay`, `settle_default`, `withdraw`, and loan recording in `borrow`).
   - Any failure/panic in external subcalls (`CreditController`, `SAC.transfer`) triggers **atomic transaction rollback** in Soroban — proven by `failed_sac_transfer_rolls_back_controller_nullifier_and_exposure_atomically` where a failed collateral transfer rolls back consumed nullifier state, global exposure, and `next_loan_id` completely.
2. **Never swallow failed subcalls:** Neither `lending-market` nor `credit-controller` discards subcall errors during state commits; `borrow`, `repay`, and `settle_default` propagate errors / host traps unconditionally so transactions roll back atomically on unexpected failure.
3. **Single Admin-Registered SAC & Direct `transfer`:** `lending-market` accepts one immutable SAC address fixed at construction and pulls borrower collateral via direct `sac.transfer(&borrower, &market, &collateral)` inside the borrower's Soroban authorization tree — eliminating `approve` / `transfer_from` allowance overhang (`CoinFabrik / Aquarius [I-3]`).
4. **Solicited vs Unsolicited Balance Accounting (`NAV` Isolation):** `available_liquidity` and `locked_collateral_total` track internal accounting explicitly. Direct unsolicited SAC transfers ("donations") to a market address increase `sac.balance(market)` without inflating LP share `NAV` or breaking collateral solvency (`sac.balance >= available_liquidity + locked_collateral_total`).

---

## 3. Cross-Contract Authorization Tree & Concurrency Safety

Every user borrow executes a **single-signer nested Soroban authorization tree** (`LendingMarket::borrow`):

```text
Borrower Signature (root Signed AuthEntry)
  └── LendingMarket::borrow(borrower, amount, max_collateral, max_interest, proof, signals)
        ├── CreditController::authorize_and_reserve(market, borrower, amount, signals)
        └── SAC::transfer(borrower, market, collateral)

Market Contract Invoker Auth (automatic host sub-invoker)
  └── CreditController::authorize_and_reserve(...)  [market.require_auth()]
```

### Concurrent Same-Ledger Borrow Safety
Notice `CreditController.authorize_and_reserve` authenticates the borrower via:
`borrower.require_auth_for_args((market, borrower, amount, signals).into_val(&env))` — intentionally **excluding `loan_id`** from the borrower's signed sub-invocation arguments!
If two transactions by the same borrower land in the same ledger concurrently, sequential `next_loan_id` increments inside `LendingMarket` do not invalidate pre-signed borrower sub-invocation payloads, while `market.require_auth()` guarantees only the authentic originating market can assign `loan_id` reservations.

---

## 4. Dependency Upgrade & Migration Risks

| Component Upgraded | Impact on Active Loans | Protocol Safeguards & Rules |
|---|---|---|
| **`PolicyRegistry` V1 -> V2** | None (`Repaid` / `Defaulted` / `Active` unaffected) | Historical `(market, version)` policies are immutable and never overwritten. Active loans snapshot `interest`, `collateral`, `due_at`, and `policy_version`. New borrows must match `active_policy.hash`, immediately rejecting V1 proofs under V2 while letting V1 loans repay normally. |
| **`CredentialRegistry` Root Rotation / Revocation** | Existing active loans unaffected; exposure retained | New active root immediately retires previous root (`RootStatus::Retired`); revoked/retired roots cannot be reactivated. Existing exposure tied to `credit_id` persists across renewals (`root_version` increments). |
| **`ZkVerifier` Circuit Upgrade (`V1 -> V2`)** | Existing `CreditAuthorizationV1` reservations untouched | `ZkVerifier` is immutable: a V2 key ships as a new verifier deployment, checked against its published `vk_metadata()` (`CIRCUIT_HASH`, `VK_HASH`, `N_PUBLIC`), with a controller that trusts that address. `proof_domain` hashes `(TAG_PROOF_DOMAIN, circuit_version_num, credit_domain)`, separating V1 vs V2 nullifier spaces while keeping `credit_domain` (and thus `credit_id` exposure continuity) stable across circuit versions. |
| **`LendingMarket` `disable_market` / `set_controller`** | Borrowers retain repayment & collateral exit paths | `CreditController.disable_market` halts new reservations (`UnknownMarket`) while explicitly permitting `release` for active loans. `LendingMarket.set_controller` rejects updates (`InvalidState`) whenever `outstanding_principal > 0`. |
| **Caatinga Orchestration & Desync Prevention** | Zero manual address errors across 6 deployments | `caatinga.config.ts` resolves dependencies topologically (`${contracts.<name>.contractId}`). Post-deploy wiring (`ctg wire`) and `scripts/verify-artifacts.ts` validate deployed WASM hashes and on-chain `zkVerifier.vk_metadata()` against `circuits/artifacts/manifest.json`. |

---

## 5. Known Open Composability Risks

Closed in the 2026-12-02 redeploy: `ZkVerifier` has no admin and no `upgrade` (a new key needs a new deployment), `register_market` never re-enables a disabled market (`enable_market` does that explicitly), and the proof domains are set by `init_domains` inside `ctg wire`, so every setup step is in the Caatinga graph and read back by `postDeployRead`.

These are not mitigated in the deployed version.

| Risk | Why it matters | Current mitigation |
|---|---|---|
| `ctg status --strict` checks binding freshness and does not read the chain | It stays green after an out-of-band upgrade | `postDeployRead`, `ctg smoke` and `verify-artifacts.ts` read the chain |
| Registered markets are trusted to report `release` honestly | A malicious registered market could free exposure without repayment | Registration is admin-only |

---

## 6. V3 Call Graph and Upgrade Notes (ADR 0005)

```text
LendingMarketV3.borrow
  ├── OracleRouter.pair -> Reflector.lastprice (x2)
  ├── TierPolicyRegistry.get_active
  ├── CreditControllerV3.authorize_and_reserve
  │     ├── CredentialRegistry, TierPolicyRegistry, AssetRegistry, OracleRouter (reprice open loans)
  │     ├── CreditController (V1): exposure, credit domain, wallet links
  │     └── ZkVerifierV3.verify
  ├── SAC(XLM).transfer borrower -> market
  └── LendingVault.fund_loan -> SAC(debt).transfer vault -> borrower
```

- **No cycles.** The market calls the vault and the controller; neither calls a market. The vault only accepts calls from the one market set by `set_market` (once). The controller only accepts reservations and outcomes from registered markets, authenticated with `require_auth`.
- **Order inside borrow:** the controller reserves before any transfer; if a transfer fails, the whole transaction reverts, including the nullifier and the reservation.
- **V1 as a dependency.** `CreditControllerV3` reads the V1 controller but never writes to it. Pausing V1 markets does not affect V3. Unpausing V1 while V3 is live lets a borrower open V1 debt that V3 counts but V1 does not count against V3 debt (see [MIGRATION.md](./MIGRATION.md)).
- **Upgrades.** All V3 contracts are immutable. A new tier policy is a new version in `TierPolicyRegistry`; open loans keep their snapshot. A new circuit needs a new verifier and a new controller.
- **Asset onboarding.** `register_market(market, asset)` requires the asset in `AssetRegistry` first, so `scripts/deploy.ts` seeds assets before `ctg wire`.
