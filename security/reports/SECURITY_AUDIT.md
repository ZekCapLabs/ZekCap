# ZekCap Internal Security Assessment and Adversarial Testing

> This is an internal assessment by the ZekCap team: tool results, a Soroban and ZK checklist and adversarial tests. It is not a third-party audit, and ZekCap has not been audited. The file keeps its original name so existing links work.
>
> **Scope:** the V1 contracts and `CreditAuthorizationV1` as of 2026-12-01. V3 controls (ADR 0005) are covered by [THREAT_MODEL.md section 5](../../docs/THREAT_MODEL.md#5-v3-additions-adr-0005), the V3 contract tests and the live run in [v3-evidence.json](../../deployments/testnet/v3-evidence.json). On-chain FAILED attack transactions: [rejection-evidence.json](../../deployments/testnet/rejection-evidence.json).

**Assessment Date:** 2026-12-01  
**Target Workspace:** repository root (`crates/*`, `contracts/*`, `circuits/*`, `sdk/*`, `tests/protocol-suite/*`)  
**Soroban SDK / Target:** `soroban-sdk 28.0.0`, `wasm32v1-none`, Protocol 30 Testnet  

---

## 1. Automated Verification Tools Executed

| Tool / Suite | Scope | Result | Notes |
|---|---|---|---|
| `cargo fmt --check` | Entire Rust workspace (`crates/*`, `contracts/*`, `tests/*`) | `PASS` | Clean formatting across all crates |
| `cargo clippy --workspace --all-targets -- -D warnings` | Production + test targets across all crates | `PASS (0 errors, 0 warnings)` | Strict lint gate enforced |
| `cargo test --workspace` | Unit tests, `ttl_persistence`, `authorization`, `integration`, `invariants` (`10,000`-step model + `60`-op live Soroban fuzz) | `PASS` | Zero skipped tests |
| `npx vitest run` | `golden-vectors` (`Circom <-> TS <-> Rust`), `apps/issuer`, `circuits/tests/credit_authorization.test.ts`, `tests/frontend/web-utils.test.ts` | `PASS` | Mutates all 11 signals, tests `64/80`-bit DTI boundary, wraparound, past-due boundary, and zero-`localStorage` passport storage. Re-verified 2026-12-01 after the negative tests were tightened to require a circuit constraint failure (`Assert Failed`); results before that date could not distinguish it from a runtime error |
| `npx tsc --noEmit` | Root TypeScript SDK, scripts, issuer, tests | `PASS` | Exit code 0 |
| `npx tsx scripts/verify-artifacts.ts` | SHA-256 checksums (WASM, zkey, VK, `m1_pure_crystal.glb`), WASM/GLB magic bytes, zero hardcoded contract IDs, live Testnet `vk_metadata` | `PASS` | Matches embedded VK hash `e1c3c52b5e33...` |
| `npx tsx scripts/smoke-wallet-e2e.ts` | Headless Chromium connected Varial E2E (`/`, `/passport`, `/proof`, `/markets/A`, `/borrow`, `/portfolio`) | `PASS` | Verifies WebGL M1, RAM/volatile-session credential vault (`localStorage === null`), Web Worker Groth16 proof, Varial XDR signing, and live Testnet Borrow/Repay |
| `cargo-scout-audit` | Looked up `cargo-scout-audit 0.3.17` on crates.io | **Not installed locally** | Windows host lacks `cargo-dylint` LLVM toolchain; compensated via strict `clippy -D warnings`, manual Soroban checklist audit, `MockAuth` auth-tree tests, and 10,000-step invariant verification below |

---

## 2. Soroban & ZK Security Checklist Results

| Check ID | Risk Category | Contract / Circuit Verification | Status |
|---|---|---|---|
| **ZK-01** | Non-canonical `n + r` scalar malleability | `zk-verifier::verify_embedded_proof` & `PublicSignals::validate_canonical` check big-endian `< BN254_FR_MODULUS_BE` prior to `Bn254Fr::from_bytes` & nullifier insertion; verified on-chain on Testnet (`tx: d866d704... -> false`) and unit tests | **MITIGATED** |
| **ZK-02** | Underconstrained DTI integer wraparound | `EligibilityCheckV1` applies `Num2Bits(64)` on all currency inputs and `Num2Bits(80)` + `LessEqThan(81)` on `monthly_debt * 10000 <= income * max_dti_bps`; tested with exact DTI threshold vs `+1` stroop and `2^64` wraparound | **MITIGATED** |
| **ZK-03** | Private `credit_domain` Sybil bypass | `CreditAuthorizationV1` binds `domain === Poseidon3(13, 1, credit_domain)` and `CreditController.configure_domains` pins `proof_domain` immutably once | **MITIGATED** |
| **ZK-04** | Replay across markets or transactions | `nullifier` binds `subject_secret`, `domain`, `market_binding`, non-zero `nonce`, `borrower_binding`, `amount`, `policy_hash`, `epoch` stored in `Persistent` `ConsumedNullifier` | **MITIGATED** |
| **SRB-AUTH-01** | Missing or spoofed cross-contract caller auth | `LendingMarket.borrow` enforces root `borrower.require_auth()`; `CreditController.authorize_and_reserve` enforces both `market.require_auth()` and `borrower.require_auth_for_args((market, borrower, amount, signals))`; tested without `mock_all_auths` in both `authorization.rs` and multi-market `integration.rs` | **MITIGATED** |
| **SRB-TTL-01** | Critical state in `Temporary` or lost on archival | All nullifiers, exposures, reservations, loans, LP shares, roots, and policies use `Persistent` storage with explicit `extend_ttl` thresholds (`120_960 -> 2_592_000`) and dedicated `extend_*_ttl` methods verified in `ttl_persistence.rs`; missing roots fail closed | **MITIGATED** |
| **SRB-TOK-01** | Token approval overhang & donation inflation | Direct `SAC.transfer` eliminates `approve`/`transfer_from` allowance residue; `pool_nav = available_liquidity + outstanding_principal` ignores unsolicited donations and isolates locked collateral | **MITIGATED** |
| **SRB-ATOM-01** | Partial cross-contract state corruption on error | Soroban atomic rollback verified by `failed_sac_transfer_rolls_back_controller_nullifier_and_exposure_atomically` — failed collateral transfer reverts controller reservation and nullifier cleanly | **MITIGATED** |
| **SRB-UPG-01** | Policy V1 -> V2 or controller rug during active debt | Policies are immutable per `(market, version)`, loans snapshot terms at borrow, and `set_controller` rejects changes whenever `outstanding_principal > 0` | **MITIGATED** |

---

## 3. Open Residual Observations (Documented Limitations)

1. **`CreditController` Trusts Approved Markets for `release`:** Only `admin`-registered `LendingMarket` contracts can invoke `authorize_and_reserve` and `release`. Removing `admin` centralization requires governance multisig / timelock in production.
2. **Testnet Single-Party Trusted Setup:** `.zkey` was produced in a reproducible single-party Phase 2 run (`ppot_0080_14.ptau`); production mainnet deployment requires a multi-party Phase 2 ceremony.
3. **Browser WASM Heap Lifecycle:** Browser `snarkjs` execution cannot securely zero freed WASM heap pages after `fullProve` finishes; hardware wallet / enclave isolation is out of scope for Web V1.
