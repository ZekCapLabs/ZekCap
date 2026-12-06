# ZekCap — Multi-Layer Testing & Verification Architecture

---

## 1. Test Pyramid Summary

| Layer | Runner / Crate | Verified Coverage Scope |
|---|---|---|
| **Cross-Language Encoding Parity** | `vitest` (`tests/encoding/golden-vectors.test.ts`), `cargo test` (`crates/zekcap-sdk/tests/golden_vectors.rs`) | Canonical BN254 `Fr` bounds (`< r`), `Fp` vs `Fr` distinction, `ScVal::Address` bindings across `G...`/`C...` addresses, 2-layer Poseidon cascades, domain hashes, non-canonical rejection |
| **Zero-Knowledge Circuit Soundness** | `vitest` (`circuits/tests/credit_authorization.test.ts`) | Mutating all 12 public signals individually, DTI exact boundary vs `+1` rejection, expired epoch rejection, tampered Merkle leaf/path, modular wraparound prevention (`2^64`), real Groth16 proving (`singleThread`) |
| **Local Issuer & Privacy Flow** | `vitest` (`apps/issuer/src/issuer.test.ts`) | Client-side CSPRNG `subject_secret` commitment flow (`subject_secret` never reaches issuer), depth-16 sparse Poseidon Merkle tree construction, renewal & revocation root updates, Sybil rejection |
| **Fixed-Point Math** | `cargo test` (`crates/fixed-point`) | Exact 256-bit arithmetic, directional ceiling interest/collateral, floor LP shares/withdrawals |
| **Contract Unit & Edge Tests** | `cargo test` (`credential-registry`, `policy-registry`, `zk-verifier`, `credit-controller`, `lending-market`) | Real V1 Groth16 proof verification, `n` vs `n + r` rejection, monotonic roots/policies, split `3000+2500` pass & `5000` `AllowanceExceeded`, default freeze, disabled market release, atomic rollback on failed SAC transfer |
| **Cross-Contract Auth & Invariants** | `cargo test` (`tests/protocol-suite/tests/{authorization,integration,invariants}.rs`) | Strict nested `MockAuth` authorization tree tests without `mock_all_auths`, SAC lifecycle integration, 10,000-step stateful property invariant model (`seed = 0x5A454B4341503236`), 60-op live Soroban contract fuzz run |
| **Live Stellar Testnet Verification** | `scripts/deploy.ts`, `scripts/seed.ts`, `scripts/demo.ts`, `scripts/verify-artifacts.ts` | Live Caatinga deploy/wire/status/smoke, V1->V2 policy upgrade, ON-CHAIN invalid proof (`false`), replay rejection, exposure cap enforcement, SHA-256 artifact parity |
| **Frontend & Security Lab** | `apps/web` TypeScript + ESLint + Next.js build + `scripts/smoke-web.ts` | 31 Next.js routes, Web Worker Groth16 prover, multi-wallet & pre-sign tx policy (`wallet-provider`, `tx-policy`), API & middleware hardening, live Testnet reads, 14-route headless Chromium DOM + 375 px layout smoke |

> **V3 Hardening & CI Parity Summary (2026-12-06):** `cargo fmt --check`, `cargo clippy --workspace --all-targets -- -D warnings`, `cargo test --workspace` (`121` passed), `npx tsc --noEmit`, `npx vitest run` (`18` files, `191` passed), `apps/web` build (`31` routes), `verify-artifacts --offline`, and `smoke-web` all pass. Detailed V3 security matrices live in [V3_SECURITY_ASSESSMENT.md](../security/reports/V3_SECURITY_ASSESSMENT.md), [V3_HARDENING_RESULTS.md](../security/reports/V3_HARDENING_RESULTS.md), and [SECURITY_AUDIT_V3_WEB.md](../security/reports/SECURITY_AUDIT_V3_WEB.md).

---

## 2. Standard Verification Commands

```powershell
cargo fmt --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
npx vitest run
npx tsc --noEmit
npx tsx scripts/verify-artifacts.ts
npx ctg status --network testnet --strict
```
