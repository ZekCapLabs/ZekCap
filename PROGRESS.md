# PROGRESS.md — ZekCap Execution Tracker

**Project:** ZekCap (ZK Credit Passport & Shared Exposure Controller on Stellar Soroban)  
**Target:** Stellar Testnet Hackathon — Track A (*Multi-Contract & Composable DeFi*) + Track B (*Zero-Knowledge & Privacy*)  
**Master Spec:** [AGENTS.md](./AGENTS.md)

---

## Current Status Overview

| Milestone | Scope | Status | Blocker / Notes |
|---|---|---|---|
| **M0: Feasibility & Toolchain** | Install `stellar`, `ctg`, `circom`, `snarkjs`; inspect `ctg` CLI; pin versions in `docs/TOOLCHAIN.md`; Testnet Groth16 BN254 valid/invalid spike + Poseidon compatibility check + `ctg` deployment/bindings check | `DONE` | Verifier `CCRCXMH5RJ6UOIQ37H6JDGZVBKUPNTN7YUVI3EOIJ2MB6ICZJP73H52W` deployed via Caatinga on Testnet; ON-CHAIN `true` valid + `false` tampered + `false` non-canonical `n+r` confirmed; Poseidon T=3 & T=6 parity confirmed (`26.29M` CPU instructions). |
| **M1: Canonical Encoding & Golden Vectors** | Lock `crates/protocol-types`, `crates/interfaces`, `crates/zekcap-sdk`, 11-signal order, XDR address-binding, 2-layer Poseidon cascades, domain separation, cross-language golden vectors (`Circom <-> TS <-> Rust`) | `DONE` | 9 `G...`/`C...` `ScVal::Address` bindings, 2 domains, commitments, leaves, Merkle pairs, `credit_id`, 3 `policy_hash`es, nullifiers, `Fp` vs `Fr` & non-canonical `>= r` rejection verified (`cargo test` 10 passed, `vitest` 4 passed). |
| **M2: Circuit & Local Issuer** | `CreditAuthorizationV1`, Trusted Setup, SHA-256 manifests, `apps/issuer` borrower-commitment flow, circuit mutation/range tests | `DONE` | Compiled `CreditAuthorizationV1(16)` (`9,351` R1CS, `--O2`), Phase 2 `zkey verify` OK (`3.64MB` wasm, `7.63MB` zkey, `5,110B` vk), verified SHA-256 manifest, `30/30` Vitest + `tsc --noEmit` passing. |
| **M3: Registries & Verifier** | `credential-registry`, `policy-registry`, `zk-verifier` (V1 `nPublic=11`), unit & strict auth tests | `DONE` | Built & tested all 3 contracts (`credential_registry.wasm` `9,055B`, `policy_registry.wasm` `90,133B`, `zk_verifier.wasm` `6,457B`); `CreditAuthorizationV1` on-chain verify = `29.32M` CPU / `312KB` mem; all 13 workspace Rust tests pass. |
| **M4: Credit Controller** | `credit-controller` exposure ledger, nullifiers, persistent TTL, strict cross-contract auth tests | `DONE` | `credit_controller.wasm` (`16,669B`), explicit `MockAuth` sub-invoke + `env.auths()` verification, real V1 proofs (`3000+2500`, `5000` over allowance, repay, `5000`), replay & `n+r` & default-freeze & disabled-market release tests passing (`17/17` Rust tests). |
| **M5: Lending Markets & Invariants** | `lending-market` (Market A & B), real SAC integration tests, auth-tree tests (no `mock_all_auths`), stateful property invariants | `DONE` | `lending_market.wasm` (`19,700B`), `25/25` workspace Rust tests passing (`credential_registry` 2, `credit_controller` 4, `lending_market` 3, `policy_registry` 2, `fixed_point` 3, `golden_vectors` 4, `zk_verifier` 2, `authorization` 2, `integration` 1, `invariants` 2 including `10,000`-step model seed `0x5a454b4341503236` + `60`-op live Soroban fuzz); real borrow = `31.07M` CPU / `907KB` mem. |
| **M6: Caatinga Orchestration & Testnet** | `caatinga.config.ts`, `ctg wire`, `ctg status`, bindings generation, `seed` script, V1->V2 policy upgrade on Testnet | `DONE` | All 6 Testnet contracts deployed & wired via `ctg deploy` / `ctg wire` / `ctg generate` / `ctg status --strict` / `ctg smoke`; live 10-step Testnet demo passed (`deployments/testnet/demo-evidence.json`: `3,000 A`, `2,500 B` = `5,500`, `5,000` rejected, ON-CHAIN tampered -> `false` `12386065...`, replay rejected, repay A -> `2,500`, `5,000 B` -> `7,500`, V1->V2 upgrade). |
| **M7: Security Audit & Documentation** | Adversarial matrix, TTL restoration tests, static checks, `THREAT_MODEL.md`, `COMPOSABILITY.md`, `ECONOMICS.md`, `CAATINGA_FRICTION_LOG.md`, full `docs/*` | `DONE` | Strict `cargo fmt --check`, `cargo clippy --workspace --all-targets -- -D warnings`, explicit `ttl_persistence.rs` TTL bump & fail-closed tests, `security/reports/SECURITY_AUDIT.md`, `FL-001`–`FL-006` friction log, and complete `docs/*` architecture/cryptography/circuit/contract/deployment/testing docs. |
| **M8: Frontend V2 & Security Lab** | Next.js 9 canonical routes, Freighter SDK, Web Worker prover, Security Lab, Protocol Explorer | `DONE` | Built & verified all 9 canonical routes (`/`, `/passport`, `/markets`, `/markets/[id]`, `/borrow`, `/portfolio`, `/proof`, `/security-lab`, `/protocol`) + aliases, `{ singleThread: true }` Web Worker (`1,547ms` real Chromium prove), Freighter v6 guards, Playwright verified with zero console errors. |
| **M9: Benchmarks & Submission** | Measured `BENCHMARKS.md`, clean CI run, Testnet tx hashes, `<= 3 min` demo script, `README.md` | `DONE` | Measured real hardware/circuit/WASM/Soroban/Testnet metrics in `benchmarks/latest.json` & `docs/BENCHMARKS.md`, `docs/DEMO.md` (`2:50`), `README.md`, and final clean workspace check run. |

---

## Verified Local Environment

- **Date checked:** 2026-12-01
- **Checked tools:**
  - `rustc`: `rustc 1.98.0 (88d9e12ae 2026-08-18)` (`C:\Users\xrawi\.cargo\bin\rustc.exe`)
  - `rustup` targets: `wasm32-unknown-unknown`, `wasm32v1-none`, `x86_64-pc-windows-msvc`
  - `stellar`: `30.0.1` (`stellar-xdr 30.0.0`)
  - `ctg` (`@caatinga/cli`): `3.14.0`
  - `circom`: `2.2.3`
  - `snarkjs`: `0.7.6`
  - `node`: `v22.13.1`, `npm`, `pnpm`
  - Stellar Testnet RPC (`https://soroban-testnet.stellar.org`): `protocolVersion: 30`, `"Test SDF Network ; September 2015"`

---

## Milestone Log

### M0 — Feasibility & Toolchain Verification (`DONE`)
- **Commands executed:**
  - Inspected `ctg --help`, `ctg zk --help`, `ctg zk init --help`, `ctg zk build --help`, `ctg wire --help`, `ctg status --help` and recorded toolchain & ADR in [docs/TOOLCHAIN.md](./docs/TOOLCHAIN.md) and [docs/adr/0001-bn254-and-caatinga-orchestration.md](./docs/adr/0001-bn254-and-caatinga-orchestration.md).
  - Compiled `circuits/spike/m0_spike.circom` (`517` constraints) with `circom 2.2.3 -p bn128` against `ppot_0080_14.ptau` (`SHA-256: 3CA1149E9349B22B0EE0649399CFB787677129B7B1189D1899FC0D615D9583DB`) and generated embedded VK via `scripts/gen-vk.mjs`.
  - Built `zk-verifier` (`5,878` bytes WASM) via `ctg build`, deployed to Stellar Testnet via `ctg deploy --network testnet --source zekcap-deployer`, generated `./sdk/bindings/zkVerifier`, and verified `ctg status --network testnet`.
  - Ran `node scripts/m0-verify-testnet.mjs caatinga.artifacts.json circuits/spike/proof.json circuits/spike/public.json`.
  - Ran `cargo test --workspace -- --nocapture`: `zekcap_fixed_point` (`3 passed`) + `zk_verifier` (`3 passed`, including `M0 spike verify CPU=26289234, MEM=286997` and `circomlibjs <-> soroban-poseidon 28.0.0` `T=3` and `T=6` exact parity).
- **Testnet Evidence (Deployer `GD3UG2MEPEDGEVLA3RP55GLXCANHQE2BADZSTMH5MBSPGZGLAOQ77U7Q`):**
  - Contract ID: `CCRCXMH5RJ6UOIQ37H6JDGZVBKUPNTN7YUVI3EOIJ2MB6ICZJP73H52W`
  - Upload WASM tx: `2aa0ea87178c64c73e3bb802c149dd42f72d6af3170c01d4c3b7eff43df60eec` (Ledger `6008478`)
  - Deploy Contract tx: `8548f724799207eb708cab7991795d724fa0b5a1b8872a4993ec0afb65fca95e` (Ledger `6008479`)
  - Valid Proof ON-CHAIN (`true`) tx: `4f30e72dc1f380e094901c9b7bda44f8bc1db91bdb478888c2acc035e752e81d` (Ledger `6008481`)
  - Tampered Signal ON-CHAIN (`false`) tx: `27ebd08dcb605149eca85baf72285bc29799bce90d8f089f58b780ae2b778b5d` (Ledger `6008483`)
  - Non-canonical `n+r` Signal ON-CHAIN (`false`) tx: `d866d704c897aee8a3b5bdfdbcad081123991f154a13722c2d68a7c6739264c9` (Ledger `6008485`)
- **Logged Friction:** Documented `FL-001`..`FL-004` in [docs/CAATINGA_FRICTION_LOG.md](./docs/CAATINGA_FRICTION_LOG.md).

### M1 — Canonical Encoding, Interfaces & Golden Vectors (`IN_PROGRESS`)
- Next: Expand `crates/protocol-types`, implement `crates/interfaces` & `crates/zekcap-sdk`, implement TypeScript codec `sdk/credentials/codec.ts`, and lock >= 20 cross-language golden vectors (`Circom <-> TS <-> Rust`).
