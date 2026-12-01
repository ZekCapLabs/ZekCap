# ZekCap — System Architecture

---

## 1. End-to-End Protocol Diagram

```mermaid
flowchart TD
    subgraph Client ["Browser / CLI Client Layer (Private Witness Stays Local)"]
        U["Borrower Wallet (Freighter / Varial)"]
        IS["Local Issuer CLI (apps/issuer)"]
        WW["Browser Web Worker Prover (snarkjs + CreditAuthorizationV1 WASM/zkey)"]
    end

    subgraph Contracts ["Stellar Soroban Protocol 30 Testnet (Caatinga Orchestrated)"]
        MA["LendingMarket A (marketA)"]
        MB["LendingMarket B (marketB)"]
        CC["CreditController (creditController)"]
        CR["CredentialRegistry (credentialRegistry)"]
        PR["PolicyRegistry (policyRegistry)"]
        ZV["ZkVerifier (zkVerifier)"]
        SAC["ZUSD SAC Token Contract"]
    end

    IS -- "only secret_commitment sent" --> U
    U -- "local witness + subject_secret" --> WW
    WW -- "Groth16 proof + 11 canonical Fr signals" --> U

    U -- "borrow(amount, max_collateral, max_interest, proof, signals)" --> MA
    U -- "borrow(...)" --> MB

    MA --> PR
    MB --> PR
    MA --> SAC
    MB --> SAC
    MA -- "authorize_and_reserve / release" --> CC
    MB -- "authorize_and_reserve / release" --> CC

    CC -- "is_active(root, epoch)" --> CR
    CC -- "get_active_policy(market)" --> PR
    CC -- "verify(proof, pub_signals)" --> ZV
```

---

## 2. Repository Layering

| Layer | Directory | Responsibility |
|---|---|---|
| **Circuits** | `circuits/` | `CreditAuthorizationV1(16)` BN254 Groth16 circuit (`9,351` non-linear R1CS constraints, `--O2`), modular subcomponents (`encoding`, `credential`, `merkle`, `eligibility`, `nullifier`), build & ceremony verification scripts |
| **Shared Rust Crates** | `crates/` | `zekcap-protocol-types` (public signal order, canonical BN254 `Fr` check, policy/loan/pool structs, typed `ZekCapError`), `zekcap-fixed-point` (overflow-safe 256-bit interest/collateral math), `zekcap-interfaces` (`#[contractclient]` traits), `zekcap-sdk` (domain tags, XDR `address_binding`, 2-layer `<=5`-input Poseidon helpers), `zekcap-test-utils` |
| **Soroban Contracts** | `contracts/` | `credential-registry`, `policy-registry`, `zk-verifier`, `credit-controller`, `lending-market` (instantiated independently on Testnet as `marketA` and `marketB`) |
| **TypeScript SDK & Issuer** | `sdk/`, `apps/issuer/` | Shared encoding parity (`sdk/credentials/codec.ts`), Node/Browser prover (`sdk/prover`), Caatinga generated TypeScript clients (`sdk/bindings/*`), sparse depth-16 local issuer (`apps/issuer`) |
| **Orchestration & Scripts** | `caatinga.config.ts`, `scripts/` | Caatinga dependency graph, `ctg wire` hooks, `ctg smoke` reads, Testnet `bootstrap.ts`, `deploy.ts`, `seed.ts`, `demo.ts`, `verify-artifacts.ts`, `benchmark.ts` |
| **Web Frontend** | `apps/web/` | Next.js App Router (`9` canonical routes), Web Worker Groth16 prover (`{ singleThread: true }`), Freighter / Varial wallet adapter, `/security-lab`, `/protocol` |

---

## 3. Cross-Contract Call & Data Flow

1. **Issuer Commitment & Merkle Root Registration (`M2` / `M3`):**
   - Borrower generates `subject_secret` locally -> `secret_commitment = Poseidon2(1, subject_secret)`.
   - Issuer builds depth-16 sparse Poseidon Merkle tree from active credentials and calls `CredentialRegistry.publish_root(issuer, root, version, valid_from, valid_until)` (`Active`).
2. **Market Deployment & Policy Snapshot (`PolicyRegistry`):**
   - `Caatinga` deploys base registries/verifier first (`credentialRegistry`, `policyRegistry`, `zkVerifier`), then `creditController`, then `marketA` and `marketB`.
   - `ctg wire` sets authorized issuers (`set_issuer`), registers markets (`register_market`), and registers market owners (`register_market_owner`).
   - Market owners publish and activate immutable `(market, version)` policies in `PolicyRegistry`. On-chain `compute_policy_hash` binds 7 policy fields (`market_binding`, `version`, `min_income`, `max_dti_bps`, `min_assets`, `collateral_bps`, `apr_bps`, `duration_seconds`, `max_principal`) using the identical 2-layer Poseidon cascade computed by `CreditAuthorizationV1`.
3. **Atomic Borrow Execution (`LendingMarket.borrow`):**
   - Borrower signs the root `SorobanAuthorizationEntry` authorizing `LendingMarket.borrow` with nested sub-invocations (`CreditController.authorize_and_reserve` and `SAC.transfer`).
   - `LendingMarket` verifies pool liquidity, pause state, active policy solvency (`collateral >= principal + interest`), slippage bounds (`max_collateral`, `max_interest`), calls `CreditController.authorize_and_reserve`, pulls ZUSD collateral, transfers ZUSD principal to the borrower, and snapshots immutable loan terms in `Persistent` storage.
4. **Repayment & Default Release (`LendingMarket.repay` / `settle_default`):**
   - Upon full `principal + interest` repayment, `LendingMarket` refunds locked collateral to the borrower and calls `CreditController.release(market, loan_id)` to decrement `global_exposure[credit_id]`.
   - Upon expiration after `due_at`, `settle_default` moves `min(collateral, principal + interest)` into the pool, returns the surplus to the borrower and calls `CreditController.release_default(market, loan_id)`, freeing reservation bookkeeping while keeping the defaulted record frozen (`credit_id` exposure behavior enforced explicitly).

---

## 4. Trust & Security Invariants Summary

- **Acyclic DAG:** Runtime calls never loop back to caller contracts (`LendingMarket -> CreditController -> Registries/Verifier`).
- **Atomic Rollback:** Any subcall failure (`AllowanceExceeded`, `Replay`, `InvalidProof`, failed `SAC.transfer`) rolls back the entire Soroban transaction cleanly.
- **Zero Hardcoded Contract IDs:** Scripts and `apps/web` consume `deployments/testnet/manifest.json` and `caatinga.artifacts.json` generated by `ctg deploy` and `ctg generate`.
