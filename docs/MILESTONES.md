# ZekCap — Engineering Milestones & Gate Checklist

Every milestone follows explicit verification gates before progression:

| Milestone | Scope | Verification Gate |
|---|---|---|
| **M0: Feasibility & Toolchain** | Pin `rustc`, `wasm32v1-none`, `stellar-cli`, `ctg`, `circom`, `snarkjs`; BN254 Groth16 & Poseidon Soroban host parity spike on Testnet | On-chain Testnet `true` (valid) + `false` (tampered) + `false` (`n+r`), `soroban-poseidon` T=3 & T=6 exact match |
| **M1: Canonical Encoding & Golden Vectors** | `crates/{protocol-types,fixed-point,interfaces,zekcap-sdk}`, `sdk/credentials/codec.ts`, 11-signal order, XDR address bindings, domain tags | `vitest` golden-vector tests + `cargo test` golden-vector tests passing across `Circom <-> TS <-> Rust` |
| **M2: Circuit & Local Issuer** | `CreditAuthorizationV1(16)` Circom circuit, Phase 2 setup, SHA-256 manifest, borrower-commitment `apps/issuer`, mutation/range tests | Phase 2 `zkey verify` OK, `tsc --noEmit` exit 0, all circuit soundness & issuer tests passing |
| **M3: Registries & V1 Verifier** | `credential-registry`, `policy-registry`, updated `zk-verifier` (`nPublic=11`), Rust test fixtures (`crates/test-utils`) | Real V1 Groth16 proof verification, `n+r` rejection, monotonic root/policy immutability unit tests passing |
| **M4: Shared Exposure Controller** | `credit-controller` global/market exposure tracking, replay nullifiers, dual auth, persistent TTLs | Strict auth tests, multi-market `3000+2500` pass & `5000` `AllowanceExceeded`, replay & default freeze tests passing |
| **M5: Lending Markets & Invariants** | `lending-market`, direct SAC integration, nested `MockAuth` auth-tree tests (no `mock_all_auths`), 10,000-step invariant model + live contract fuzz | All workspace Rust tests passing (`25+` tests), atomic SAC failure rollback verified |
| **M6: Caatinga Orchestration & Testnet** | `caatinga.config.ts`, `deploy.ts`, `seed.ts`, `demo.ts`, `verify-artifacts.ts`, V1->V2 policy upgrade live on Testnet | `ctg status --strict` fresh, `ctg smoke` passing, zero hardcoded contract IDs, all 10 Testnet demo steps verified |
| **M7: Security Audit & Documentation** | `cargo fmt`, `cargo clippy -D warnings`, static security scan (`cargo-scout-audit` + Soroban TTL & adversarial matrix), complete `docs/*` | Zero unresolved High/Medium findings, all architecture/cryptography/composability/threat/friction docs complete |
| **M8: Frontend V2 & Security Lab** | Next.js App Router (`apps/web`, 9 canonical routes), Web Worker prover (`{ singleThread: true }`), Freighter wallet adapter, `/security-lab`, `/protocol` | `typecheck`, `lint`, `next build` clean; Playwright DOM & console smoke tests passing across all routes |
| **M9: Benchmarks & Submission Readiness** | Real measured `benchmarks/` JSON + `docs/BENCHMARKS.md`, `<= 3 min` `docs/DEMO.md`, `README.md`, clean full test suite re-run | All tests & checks clean, reproducible quickstart & Testnet evidence complete |
