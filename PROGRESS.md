# PROGRESS.md — ZekCap Execution Tracker

**Project:** ZekCap (ZK Credit Passport & Shared Exposure Controller on Stellar Soroban)  
**Target:** Stellar Testnet Hackathon — Track A (*Multi-Contract & Composable DeFi*) + Track B (*Zero-Knowledge & Privacy*)  
**Requirements:** [docs/SUBMISSION.md](./docs/SUBMISSION.md)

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
| **M6: Caatinga Orchestration & Testnet** | `caatinga.config.ts`, `ctg wire`, `ctg status`, bindings generation, `seed` script, V1->V2 policy upgrade on Testnet | `DONE` | All 6 Testnet contracts deployed & wired via `ctg deploy` / `ctg wire` / `ctg generate` / `ctg status --strict` / `ctg smoke`; live 10-step Testnet demo passed (`deployments/testnet/demo-evidence.json`: `3,000 A`, `2,500 B` = `5,500`, `5,000` rejected, ON-CHAIN tampered -> `false` `31b3ff01...`, replay rejected, repay A -> `2,500`, `5,000 B` -> `7,500`, V1->V2 upgrade). |
| **M7: Security Audit & Documentation** | Adversarial matrix, TTL restoration tests, static checks, `THREAT_MODEL.md`, `COMPOSABILITY.md`, `ECONOMICS.md`, `CAATINGA_FRICTION_LOG.md`, full `docs/*` | `DONE` | Strict `cargo fmt --check`, `cargo clippy --workspace --all-targets -- -D warnings`, explicit `ttl_persistence.rs` TTL bump & fail-closed tests, `security/reports/SECURITY_AUDIT.md`, `FL-001`–`FL-006` friction log, and complete `docs/*` architecture/cryptography/circuit/contract/deployment/testing docs. |
| **M8: Frontend V2 & Security Lab** | Next.js 9 canonical routes, Varial wallet SDK, Web Worker prover, Security Lab, Protocol Explorer | `DONE` | Built & verified all 9 canonical routes (`/`, `/passport`, `/markets`, `/markets/[id]`, `/borrow`, `/portfolio`, `/proof`, `/security-lab`, `/protocol`) + aliases, `{ singleThread: true }` Web Worker (`1,547ms` real Chromium prove), Varial wallet guards, Playwright verified with zero console errors. |
| **M9: Benchmarks & Submission** | Measured `BENCHMARKS.md`, clean CI run, Testnet tx hashes, `<= 3 min` demo script, `README.md` | `DONE` | Measured real hardware/circuit/WASM/Soroban/Testnet metrics in `benchmarks/latest.json` & `docs/BENCHMARKS.md`, `docs/DEMO.md` (`2:50`), `README.md`, and final clean workspace check run. |

---

## Verified Local Environment

- **Date checked:** 2026-12-01
- **Checked tools:**
  - `rustc`: `rustc 1.98.0 (88d9e12ae 2026-08-18)`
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

### M1 — Canonical Encoding, Interfaces & Golden Vectors (`DONE`)
- Locked `crates/protocol-types`, `crates/fixed-point`, `crates/interfaces`, `crates/zekcap-sdk`, and `sdk/credentials/codec.ts`.
- Verified cross-language golden vectors (`tests/encoding/golden-vectors.json`) across `Circom <-> TS <-> Rust` (`10` `cargo test` golden-vector/fixed-point checks, `4` Vitest vector tests): `9` `G...`/`C...` `ScVal::Address` bindings, 2-layer Poseidon leaves (`T <= 6`), `credit_domain`, `proof_domain`, `credit_id`, `policy_hash`, nullifiers, and strict `< BN254_R` non-canonical rejection.

### M2 — Circuit & Local Issuer (`DONE`)
- Implemented modular `CreditAuthorizationV1(16)` circuit (`circuits/credit_authorization.circom`, `circuits/components/*`) with `9,351` R1CS constraints (`circom 2.2.3 --O2 -p bn128`), `80`-bit DTI & asset/income bounds, `NonZero` nonce guard, and exact `11`-signal order verified against `.sym`.
- Completed Phase 2 Groth16 ceremony (`circuits/scripts/build-circuit.mjs`, auto-downloading & SHA-256 verifying `ppot_0080_14.ptau` when missing) producing `credit_authorization.wasm` (`3,641,734` B), `credit_authorization_final.zkey` (`7,625,093` B), `verification_key.json` (`5,110` B), plus borrower-commitment CLI `apps/issuer`.

### M3 — Registries & Verifier (`DONE`)
- Implemented `credential-registry` (`9,055` B WASM), `policy-registry` (`90,133` B WASM), and `zk-verifier` (`6,457` B WASM) with explicit admin/issuer/market-owner auth, retired/revoked root immutability, canonical `< BN254_R` validation, and embedded `vk.rs`.
- Verified real V1 `CreditAuthorizationV1` on-chain Groth16 pairing (`29.32M` CPU insns / `312 KB` mem) and explicit rejection of corrupted & `n + r` proofs.

### M4 — Shared Exposure Controller (`DONE`)
- Implemented `credit-controller` (`16,669` B WASM) with global & per-market exposure accounting, deterministic `(market, loan_id)` reservations, single-use consumed nullifiers, dual `market.require_auth() + borrower.require_auth_for_args(...)` validation, credit freeze on default, and `Persistent` TTL helpers.

### M5 — Lending Markets & Stateful Invariants (`DONE`)
- Implemented `lending-market` (`19,700` B WASM) supporting `deposit`, `withdraw`, `borrow`, `repay`, `settle_default`, ceil debt/collateral rounding, donation exclusion, direct `SAC.transfer`, and pause semantics.
- Verified `tests/protocol-suite` strict nested `MockAuth` auth trees (`authorization.rs` without `mock_all_auths`), atomic rollback on SAC failure (`integration.rs`), `10,000`-step reference invariant model (`seed: 0x5a454b4341503236`), and `60`-op live Soroban `Env` fuzzing (`invariants.rs`).

### M6 — Caatinga Orchestration & Live Testnet Demo (`DONE`)
- Configured topological 6-contract deployment & wiring in [caatinga.config.ts](./caatinga.config.ts), generated TypeScript bindings in `sdk/bindings/*`, and passed `ctg status --network testnet --strict` & `ctg smoke`.
- Executed live 10-step Testnet verification ([deployments/testnet/demo-evidence.json](./deployments/testnet/demo-evidence.json)): `borrow3000A` (`12ccdb6b...`), `borrow2500B` (`5e09981f...`, shared exposure `5,500 ZUSD`), valid `5,000` proof accepted by `zkVerifier` (`5e44421b...`) yet rejected by `creditController` (`AllowanceExceeded`), on-chain `verify == false` (`31b3ff01...`, Ledger `6023237`), `repayMarketA` (`614e443f...`, exposure `2,500`), `borrow5000B` (`323c15f7...`, exposure `7,500`), and `policyV2UpgradeDemo` (`8d42d558...`).

### M7 — Security Audit & Documentation (`DONE`)
- Verified `cargo fmt --check`, `cargo clippy --workspace --all-targets -- -D warnings`, explicit persistent storage TTL tests (`tests/protocol-suite/tests/ttl_persistence.rs`), completed [security/reports/SECURITY_AUDIT.md](./security/reports/SECURITY_AUDIT.md), [docs/CAATINGA_FRICTION_LOG.md](./docs/CAATINGA_FRICTION_LOG.md) (`FL-001`–`FL-006`), and full protocol/threat/composability/economics documentation in `docs/*`.

### M8 — Frontend V2 & Interactive Security Lab (`DONE`)
- Implemented Next.js App Router application (`apps/web`) covering all `9` canonical routes (`/`, `/passport`, `/markets`, `/markets/[id]`, `/borrow`, `/portfolio`, `/proof`, `/security-lab`, `/protocol`) plus `/loans`, `/demo`, `/explorer` aliases, Varial wallet connect/disconnect guards, `<ErrorBoundary>`, UTC midnight epoch boundary warnings, Stellar Expert Testnet links, `{ singleThread: true }` Web Worker prover, and interactive 10-probe P0 Security Lab.

### M9 — Benchmarks, CI, Smoke Suite & Submission Readiness (`DONE`)
- Captured real measured browser proving (`p50=1,853ms`, `p95=1,947ms` single-thread in Node, re-measured 2026-12-01; `1,547ms` Chromium worker), WASM sizes, Soroban budgets, and Testnet latency in [benchmarks/latest.json](./benchmarks/latest.json) and [docs/BENCHMARKS.md](./docs/BENCHMARKS.md).
- Added [tests/frontend/web-utils.test.ts](./tests/frontend/web-utils.test.ts), automated Chromium CDP browser smoke script [scripts/smoke-web.ts](./scripts/smoke-web.ts), [`.github/workflows/ci.yml`](./.github/workflows/ci.yml), `<= 3:00` demo walkthrough [docs/DEMO.md](./docs/DEMO.md), and reproducible [README.md](./README.md).

### Post-M9 Hardening, Live Market C Composable Demo & Production HTTPS (`DONE`)
- Upgraded the landing hero (`apps/web/components/ZekCapPointCloudHero.tsx`) with 66,000-dot WebGL point cloud streaming `/models/m1_pure_crystal.glb` (verified via `/models/manifest.json` SHA-256 + `scripts/verify-artifacts.ts`) and dynamic `R1CS` count from `/artifacts/manifest.json`.
- Hardened private credential storage (`apps/web/lib/passport.ts`, `WalletContext.tsx`, `apps/web/app/passport/page.tsx`): purged legacy `localStorage`, defaulting `subjectSecretHex` strictly to React Context RAM with explicit volatile `sessionStorage` tab opt-in, plus added permissionless `Settle Default` + due countdown UI on `/portfolio`.
- Replaced `mock_all_auths` after setup in `tests/protocol-suite/tests/integration.rs` with explicit nested `MockAuth` invocations and zero-auth permissionless `settle_default`.
- Deployed and proved a 3rd independent `lending-market` instance (`Market C`: `CDNJHH4STHEP5CH3LJBD2TKVWKGEYWALQZQQ7NM2U5TB6FPCF3ADTTSL`, [deployments/testnet/market-c-evidence.json](./deployments/testnet/market-c-evidence.json)) plugged into the existing `CreditController` (`CBSKSFVWD5K6ETPYIFEUEG5K6PJRAG3G65VN6IREB5JTE2LN2MVDFGQG`), completing live policy activation, Groth16 borrow, exposure tracking, repay, LP withdraw, and clean disable.
- Added Chromium connected-wallet Varial E2E automation ([scripts/smoke-wallet-e2e.ts](./scripts/smoke-wallet-e2e.ts)) covering `/` M1 readiness, `/passport` vault security, `/proof` Web Worker, `/markets/A`, live `/borrow`, and `/portfolio` repay, and published the live HTTPS app (now at `https://zekcap.tech`).

### Clean-Clone Reproducibility & Prover Fixes (2026-12-01, `DONE`)
- `package-lock.json` was missing `buffer`, `base64-js` and `ieee754`, so `npm ci` failed on a fresh clone. Lock file resynced.
- Added `.gitattributes` (LF everywhere). With `core.autocrlf=true` the `verification_key.json` checksum did not match its manifest.
- Added [sdk/prover/options.ts](./sdk/prover/options.ts). `circom_runtime` allocated an unused 2 GiB memory per witness, which crashed the circuit suite (3 of 4 full runs failed on the Windows host). `singleThread` was also passed in the wrong `fullProve` argument.
- Negative circuit tests now require `Assert Failed`. The previous bare `toThrow()` passed 22/22 even when the witness calculator was forced to fail before evaluating any constraint.
- Results: `npm run test:js` 10/10 runs green (37 tests each). Fresh copies: Windows with `core.autocrlf=true` (Node 22.13.1) and Ubuntu 26.04 (Node 20.20.2) both pass `npm ci`, `tsc`, vitest 37/37, web typecheck, lint and build, offline artifact check, `cargo fmt --check` and `cargo test` 26/26. Clippy and `smoke-web` (13 routes) were run on Windows only. Wallet E2E passed with `--dry-run` on Windows.
- Added MIT [LICENSE](./LICENSE). GitHub Actions passed on the first push (`6513ef7`).

### On-Chain Rejection Evidence & ctg zk Run (2026-12-01, `DONE`)
- Added [scripts/demo-rejections.ts](./scripts/demo-rejections.ts). Six attacks were executed on Testnet with status `FAILED`: corruptedProof `#5`, nonCanonicalNullifier `#6`, stolenProof `#5`, replayedProof `#10`, sharedAllowanceExceeded `#11`, staleProofAfterPolicyUpgrade `#9`. Horizon reports `successful: false` for all six.
- Corrected a wrong claim in the previous `demo-evidence.json`. Its "V1 proof rejected under V2" step reused a consumed nullifier, which the controller checks before the policy hash, so it was rejected as `Replay #10` and not `InactivePolicy #9`. The empty `{"message":""}` error text hid this. `scripts/demo.ts` now uses an unused V1 proof, asserts the exact code, and the evidence was regenerated.
- Ran `ctg zk init` and `ctg zk build` for real, transcripts in [docs/evidence/ctg-zk-transcript.md](./docs/evidence/ctg-zk-transcript.md).
- `smoke-web.ts` fails in CI when no browser is found. It used to pass after the HTTP checks only.
- Fixed two races in the browser test harness (evaluation during reload, timers left after close). `smoke-wallet-e2e.ts --dry-run` failed in 4 of 5 runs before and passed 8 of 8 after.
- Vitest suite now has 41 tests (4 new in `tests/encoding/rejections.test.ts`), 3 of 3 runs green. Rust 26/26.

### Requirement Audit Against the Official Bounty Text (2026-12-01, `DONE`)
- Rewrote [docs/SUBMISSION.md](./docs/SUBMISSION.md) with one row per official rule and deliverable. Open: demo video. Partial: `configure_domains` runs outside `ctg wire`.
- Added `postDeployRead` to `caatinga.config.ts`. `ctg wire` now reads five links back from Testnet. Verified both ways: exit 0 on the real deployment, exit 1 (`CAATINGA_POST_DEPLOY_VERIFY_FAILED`) with a wrong expected owner.
- Added explicit proof guarantees and non-guarantees to the threat model, open risks to `COMPOSABILITY.md`, a rendered diagram to the README and [docs/evidence/caatinga-status.md](./docs/evidence/caatinga-status.md).
- Fixed `ARCHITECTURE.md`: `settle_default` moves `min(collateral, debt)` and returns the surplus, it does not claim the whole collateral.

### Visitor Access (2026-12-01, `DONE`)
- `scripts/demo-access.ts` issues ten public synthetic passports into root v11 and keeps a ZUSD sell offer open (ADR 0002). `/passport` has a four step "Try it on Testnet" block.
- `scripts/smoke-newcomer-e2e.ts` walks the site with a random new wallet on live Testnet: Friendbot, ZUSD purchase, passport, proof, borrow, repay. Passes on desktop and at 375 px, about 45 seconds, 3 signatures, every transaction checked on Horizon.
- Fixed at 375 px with a connected wallet: the menu button was off screen and "Repay Full Debt" was hidden behind horizontal table scrolling. The E2E now requires controls to be reachable and fails on the old layout.
- **Correction:** `smoke-wallet-e2e.ts --dry-run` was not dry. It blocked `sendTransaction` by request body, which CDP does not always expose, so five runs opened real 100 ZUSD loans on Testnet (#9 to #13). Earlier notes that nothing was sent are wrong. The dry run now withholds the signature, verified by an unchanged account sequence over 4 runs. The five loans are repaid.
- Two 3,000 ZUSD loans (#18, #19) from aborted test wallets remain open on Market A until they are due, their keys are lost. The newcomer E2E now repays its loan when it fails.

### Borrower Funnel (2026-12-02, `DONE`)
- The site has one path: Get ready (`/passport`), Borrow (`/borrow`), Repay (`/portfolio`), with a step bar on each page and one main action per screen. The header is Borrow, My loans, Lend, and a "Proof & security" menu for reviewers. No route was removed.
- The home page explains the product in plain words: how a loan works, the shared limit with a link to the real refusal on Testnet, what is private and what is public.
- Importing a passport, sandbox passports, commitments, eligibility checks and technical details are folded. Private data is hidden until the visitor asks for it.
- `smoke-web.ts` now checks all 13 routes at 375 px. It failed on the first version of the new header and passes after the fix.
- Vitest 50/50 (3 new in `tests/frontend/funnel.test.ts`).

### Clean Redeploy: All Setup Inside `ctg wire` (2026-12-02, `DONE`)
- `ZkVerifier` is immutable: no constructor, no admin, no `upgrade`. A new verification key needs a new deployment, and the controller trusts only the verifier address it was built with.
- `CreditController::init_domains(network_passphrase)` replaces `configure_domains`. It checks that the passphrase hashes to the ledger network id and derives both domains from its own address on-chain, so it runs from `postDeploy`. A repeat call is a no-op. `register_market` no longer re-enables a disabled market, `enable_market` does that. New read-back getters on the controller (`credential_registry`, `policy_registry`, `verifier`) and markets (`controller`, `policy_registry`).
- `caatinga.config.ts`: `postDeploy` now holds every setup step. `postDeployRead` reads 13 links back from Testnet, including each dependency ID through `${contracts.*.contractId}`. `scripts/deploy.ts` only checks the on-chain proof domain against the prover derivation.
- Clean Testnet deploy of all six contracts (`npx tsx scripts/deploy.ts --clean`, 190.8 s), then `seed.ts`, `demo-access.ts`, `demo.ts` (10 steps), `demo-rejections.ts` (6 attacks `FAILED` on-chain with #5, #6, #5, #10, #11, #9), `demo-market-c.ts`, `benchmark.ts`, `verify-artifacts.ts`. New IDs in the README and [docs/evidence/caatinga-status.md](./docs/evidence/caatinga-status.md).
- `ctg wire` ran four times on the new deployment: exit 0 three times, exit 1 once with a deliberately wrong expected controller for Market A (`CAATINGA_POST_DEPLOY_VERIFY_FAILED`).
- The two stuck 3,000 ZUSD loans (#18, #19) stay on the retired Market A and no longer appear on the site. The new markets end the demo runs with zero outstanding principal and zero locked collateral.
- Results: Rust 28/28 (2 new: `init_domains_binds_the_network_and_its_own_address`, `rewiring_does_not_enable_a_disabled_market`; the second fails against the old `register_market`), vitest 50/50, web typecheck, lint, build, smoke-web 13 routes, newcomer E2E on desktop and at 375 px.
- `ACCEPTANCE_CRITERIA.md` (now `docs/SUBMISSION.md`): the wiring rule is now Met. Friction log FL-010 and FL-011.

### V3 Slice: Borrow tUSDC Against XLM (2026-12-03, `DONE` on Testnet, site not deployed)
- Partner's V3 spec received. Scope for this deadline in [ADR 0004](./docs/adr/0004-xlm-collateral-tusdc-markets.md): native XLM collateral, synthetic tUSDC debt, Reflector oracle, Quartz and Onyx tiers, liquidation. Reputation tiers, junior tranche and other assets are deferred.
- New contract `xlm-market`, two instances added with `ctg deploy` (the six existing contracts were skipped, not redeployed) and wired by `ctg wire` with read-back of every link: `xlmMarketQ` `CBUOA5ABXHDTWGGZPR5EH5DVZI5WDHVEOIJHIJAYZ77RRHP3FKOSXPV7`, `xlmMarketO` `CDVYYFEFGWT74W3F2UBDD5TZKPPSFAVQRAJFXRDGQHPDDYWTM55JAHSZ`.
- Oracle: Reflector External CEX & DEX on Testnet `CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63`, verified on-chain (14 decimals, USD base, 300 s resolution). tUSDC SAC `CBSYP5KJCWTHBG2CC2DFJUTMGEWULUPFNX5AC4ZMEASDF4URFDZCTJVI`, issuer without freeze or clawback flags, order-book offer at 9 XLM per tUSDC.
- `scripts/bootstrap-tusdc.ts`, `scripts/seed-xlm.ts` (policies v1 and 50,000 tUSDC per pool), `scripts/demo-xlm.ts`.
- Live run with the bound demo passport: borrow 500 tUSDC on Onyx locking 5529.08 XLM at XLM $0.1177 (tx `74ab7cc8`), health 130%, liquidation of the healthy loan refused with #32 in simulation, repay (tx `241067ea`), exposure back to 0, pool earned 3.70 tUSDC.
- Contract tests 7/7: quote and borrow at the oracle price, repay without a price, stale, future, out-of-step and zero prices, slippage, liquidation with a shortfall at 98.8% health, overdue sale with surplus to the borrower, top-up, LP cannot withdraw lent principal.
- Web: `/borrow/xlm` (tier choice with the three locked tiers and their rules, live quote every 30 s, liquidation price, trustline and tUSDC purchase, proof, borrow, open loans with health, repay and top-up). Landing: live quote, tier ladder, on-chain solvency checks, FAQ. CSP allows `unsafe-eval` in development only.
- Verified: production build; `scripts/smoke-xlm-e2e.ts` (new random wallet, Friendbot, demo passport, tUSDC trustline, browser proof, borrow 300 tUSDC on Quartz, buy the interest, repay) passed on live Testnet with 4 successful transactions in 43 s; `smoke-web` 14 routes at desktop and 375 px with 0 console errors; ZUSD newcomer E2E still passes; Rust 45/45, vitest 57/57, clippy and fmt clean.
- `/borrow` links to the XLM market; the dev-only CSP relaxation is needed because React Refresh uses eval.

### Full V3 (2026-12-03, `DONE` on Testnet; web built and checked locally, not yet deployed to the VPS)
- Design in [ADR 0005](./docs/adr/0005-v3-full-migration.md), migration notes in [docs/MIGRATION.md](./docs/MIGRATION.md).
- Seven new codebases, 13 new instances, deployed and wired by the same `caatinga.config.ts`: `assetRegistry`, `oracleRouter`, `tierPolicyRegistry`, `zkVerifierV3`, `creditControllerV3`, four `lending-vault` and four `lending-market-v3` instances. The manifest now lists 21 contracts. `ctg status --strict` and `ctg smoke` pass; `postDeployRead` checks every vault-market and market-controller link.
- Test assets tEURC, tUSDT0 and tETH issued with SACs and XLM offers (`scripts/bootstrap-v3-assets.ts`); tUSDC reused. Feeds: Reflector USDC, EURC, USDT and ETH.
- `scripts/seed-v3.ts`: asset configs, 4 markets x 5 tier policies, vault deposits. It runs before `ctg wire` because `register_market` needs the asset (#56); friction log FL-012 for literal C-addresses in `ctg wire`.
- Circuit `CreditAuthorizationV3`: 12,058 constraints, 18 public signals. Schema 3 demo passports (`public-v3-01..10`, unbound, and one bound operator passport) published in root v23.
- Live run `scripts/demo-v3.ts` ([v3-evidence.json](./deployments/testnet/v3-evidence.json)): verifier `true` and `false` on-chain, 300 tUSDC on Quartz and 200 tEURC on Onyx, understated risk #69, replay #50, Sapphire #64 and healthy liquidation #72 refused in simulation, both loans repaid. The first run failed the second borrow on-chain with #69 when the oracle ticked; clients now add 2% headroom to the proven USD bounds.
- `scripts/keeper-v3.ts`: scans the four markets, starts, cancels and (with `--settle`) buys liquidations, bumps TTL on all 13 V3 instances. Ran with `--execute`: 13 TTL transactions, no open loans to act on.
- Benchmarks ([benchmarks/v3.json](./benchmarks/v3.json), BENCHMARKS section 5): Node proving p50 2,098 ms; verifier 33.9M instructions; borrow 47.0M and 49.2M; repay 4.3M.
- Web: `/onboarding`, `/dashboard`, `/dashboard/borrow`, `/dashboard/loans/[id]` (repay, top-up, shortfall payment), `/dashboard/history`, `/profile` (passport, tier progress, unlink, proof studio), `/vaults`, `/vaults/[asset]` (senior and junior deposit and redeem, junior acknowledgment), sale surplus claims on the dashboard. Redirects from `/passport`, `/proof`, `/loans`, `/borrow`, `/markets`; `/portfolio` and `/borrow/xlm` stay for V1 repayments. Landing, Security Lab (V3 evidence and four live verifier probes) and `/protocol` read V3 contracts.
- Checked: Rust 92/92 (`cargo test --workspace`), `cargo fmt --check`, vitest 65/65, web typecheck, lint, production build; in the browser preview the landing quote, vault pages, deposit preview, redirects and the four Security Lab probes (true, false, false, #46) work with no console errors. Not checked in the browser: a full wallet-signed V3 borrow (needs the Varial extension); the same flow ran on Testnet from `demo-v3.ts`.
- Grant PDFs rebuilt for V3 in [docs/grant/](./docs/grant/) (Whitepaper v1.3, Architecture Diagram, 30-Day Plan, application pack), from HTML sources in `docs/grant/src/`.
- Site deployed (`5687dc5`) and V1 markets A, B, Q, O paused for new loans (`get_pool` returns `paused: true`).
- Spec follow-up: vault pages show the indicative Lend APR and Cover premium run-rate from open loans, "Not enough data" for realized return, and the shares withdrawable now. Junior tranches moved to `zekcap-lp-junior` and liquidation buys to `zekcap-buyer` (`scripts/setup-v3-roles.ts`). ADR 0005 maps profile binding and event names to the spec and lists the missing `Paused` event for the next V3 deployment. MIGRATION.md documents why V1 history is not imported (Testnet check: 23 V1 loans, 22 repaid, 1 active, no defaults).
- Open: new demo video (script in docs/DEMO.md); `Paused` event at the next V3 deployment.

### Multi-wallet support (2026-12-06, `release/v3`, Testnet deployed)
- One wallet layer in `apps/web/lib/wallet/`: Varial keeps its existing freighter-api path; LOBSTR, xBull, Albedo, Hana and WalletConnect come from Stellar Wallets Kit 2.8.0, loaded only when the picker opens.
- `makeGuardedWalletSigner` keeps its signature, so contract clients, XLM payments and demo access are unchanged. It now refuses a signature if the session changed during the prompt, if the signed envelope hash differs from the built transaction, or if no signature verifies against the expected account on the Testnet network ID, plus pre-sign transaction policy checks (`apps/web/lib/wallet/policy.ts`) and host/waitlist API guards (`SECURITY_AUDIT_V3_WEB.md`).
- Wallet picker modal, switch and disconnect in the wallet panel; disconnect clears the passport from memory and sessionStorage. CSP extended for the WalletConnect relay and icons. Details and the compatibility matrix: [docs/WALLETS.md](./docs/WALLETS.md).
- Checked: vitest 115/115 (37 new mock-adapter tests, 6 Varial regression tests), web typecheck, lint, production build. In the browser preview: picker on desktop and at 375 px, official icons, WalletConnect QR modal with the project ID, no CSP errors. Not checked: any real wallet signature on this branch.
- **V3 Security Audit (H00-H12, `release/v3`, Testnet redeployed)**:
  - Assessed H00-H12 per `V3_SECURITY_ASSESSMENT.md` and `V3_HARDENING_RESULTS.md`: clean-room Testnet redeploy (`scripts/deploy.ts --clean`) updated all `21/21` contracts from source (`ctg status --strict` all `✓ fresh`), and V1/V3 R1CS hashes match.
  - Applied local off-chain fixes in `apps/issuer/src/{roster.ts,main.ts}` (H01/H02 owner retention, revoked lock, roster checks, 1-wallet 1-subject `byOwner`), `scripts/keeper-v3.ts` (H12 dry-run secret isolation, overdue liquidation without oracle health, balance/budget caps, tx status & pre-retry reconciliation, interval isolation, redaction), `apps/web/lib/{v3.ts,v3-account.ts}` (H10 proportional `maxRedeemableShares`, H07 `loadLoans` 200-loan coverage), `apps/web/app/proof/layout.tsx`, and `docs/{CIRCUIT,SDK,FRONTEND,DEPLOYMENT}.md` + ADR 0005 note (H06/H12).
  - Applied local contract fixes and executed clean-room Testnet redeploy (`npx tsx scripts/deploy.ts --clean`, `21/21` contracts live, `ctg status --strict` all `✓ fresh`, `ctg smoke` 8/8): `crates/fixed-point/src/v3.rs` (`U512` 18-dec rational math + H10 Option A proportional share pricing eliminating impaired-NAV `WithdrawalIlliquid` and near-zero-NAV dilution), `contracts/oracle-router/src/lib.rs` (`MAX_REFLECTOR_DECIMALS = 38`), `contracts/credit-controller-v3/src/lib.rs` (live `AssetRegistry` validation), `contracts/lending-market-v3/src/lib.rs` (storage-compatible `BorrowerLoans` eviction preserving open/unrecovered loans + `TooManyLoans`), `contracts/lending-vault/src/lib.rs` (surplus `try_transfer.is_ok_and(|r| r.is_ok())` + TTL bumps), and H11 TTL bumps / bounded persistent `extend_*_ttl` across the 5 stateful V3 contracts.
  - Verified post-deploy (`release/v3`): `bootstrap.ts`, `seed.ts`, `seed-xlm.ts`, `demo.ts` (`10` steps), `demo-access.ts`, `demo-rejections.ts` (`7` on-chain failures), `demo-v3.ts` (Quartz tUSDC + Onyx tEURC borrows & repayments), `seed-v3.ts --pause-legacy`, `verify-artifacts.ts` (online), `keeper-v3.ts --execute` (`13` TTL tx, `failed: 0`), live `extend_*_ttl` invocations, `vaultUsdc.preview_redeem(0, 500_000_000_000) == 500_019_726_028` (zero dust), `cargo test --workspace --locked` (`121` passed, `0` failed), `npx tsc --noEmit` (`0`), `npx vitest run` (`18` files, `191` passed), `apps/web` `typecheck`/`lint`/`build` (`31/31`), Resend waitlist welcome email wiring (`RESEND_TEMPLATE_WAITLIST_WELCOME`), interactive Stellar logo particles in Hero (`StellarParticles.tsx`), `/protocol#verification` security matrix, and headless Chromium `scripts/smoke-web.ts` (`14` routes, `6` redirects, `375 px`, `0` errors).
