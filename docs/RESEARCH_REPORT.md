# ZekCap — 5-Iteration Deep Technical Research Report

**Date:** 2026-12-01  
**Scope:** Deep technical due diligence across official Stellar/Soroban docs, CAPs, Caatinga CLI/SDK internals, real GitHub Soroban ZK implementations, Soroban DeFi security audits/forums, and browser proving / Freighter-Varial / RPC execution tooling.  
**Total Verified Sources:** **76 distinct URLs** across 5 non-overlapping search iterations.

---

## Executive Summary: Critical Architectural Findings

1. **Protocol 25 (X-Ray) & Protocol 26 (Yardstick) Are Both Live:** Beyond `CAP-0074` (`g1_add`, `g1_mul`, `pairing_check`) and `CAP-0075` (`poseidon_permutation`, `poseidon2_permutation`), **Protocol 26 (`CAP-0080`)** added `bn254_g1_msm`, `bn254_g1_is_on_curve`, and `bn254_fr_{add,sub,mul,pow,inv}`, exposed in `soroban-sdk 29.0.1` — dramatically reducing multi-input Groth16 verification CPU cost.
2. **Caatinga `ctg zk` Curve Restriction (`BLS12-381` only vs `BN254`):** Official `Dione-b/caatinga/docs/zk.md` explicitly states `ctg zk` validates **only `curve: "bls12381"`** and marks `BN254` out of scope for `ctg zk` (while Soroban natively supports BN254). Furthermore, `circomlib` Poseidon constants are BN254-tuned; using them with `-p bls12381` silently reduces constants mod BLS12-381 and breaks `circomlibjs` unless Poseidon is manually re-parameterized (`zeemscript/caatinga-zk-allowlist`). **Decision for ZekCap:** Keep **BN254** (matching `circomlib`, `stellar/rs-soroban-poseidon`, `CAP-0074/75/80`), build circuits via `circom`/`snarkjs`, deploy/wire/track `zk-verifier` via Caatinga (`caatinga.config.ts`, `ctg deploy`, `ctg wire`, `ctg status`), and justify the workflow via `docs/adr/0001-bn254-with-caatinga-orchestration.md` + `docs/CAATINGA_FRICTION_LOG.md` (explicitly permitted by Track B rules).
3. **Critical `n` vs `n + r` Non-Canonical Scalar Replay Vulnerability (`soroban-examples` PR #396 & `CryptoHazmat` docs):** Soroban's `Bn254Fr::from_bytes` and `poseidon_permutation` **silently reduce 32-byte/`U256` inputs modulo scalar field order `r`**. If raw bytes are used for replay protection (`consumed_nullifiers`) while the verifier checks the reduced scalar, an attacker can replay the same proof with `nullifier + r`. **Fix:** Both `zk-verifier` and `credit-controller` MUST reject any public signal `>= R_BE` (`0x30644e72e131a029b85045b68181585d2833e84879b9709143e1f593f0000001`) before field conversion or storage lookup.
4. **Exact Verified Soroban BN254 Point Layout (`edenbd1/semaphore-stellar`):**
   - `G1Affine` (64 bytes): `be32(X) || be32(Y)`
   - `G2Affine` (128 bytes): `be32(X[1]) || be32(X[0]) || be32(Y[1]) || be32(Y[0])` (**imaginary Fp2 limb first**, EVM EIP-197 compatible)
   - `Fr` scalar (32 bytes): big-endian `< R_BE`
5. **Caatinga Multi-Contract & Verifier Packaging Traps:**
   - `crates`/`contracts/zk-verifier/Cargo.toml` must use `crate-type = ["cdylib", "rlib"]` and feature-gate `#[contract]` (`#[cfg(feature = "build-contract")]`) so sibling integration tests can execute the real verifier without leaking a `verify` export.
   - `ctg zk build --embed-vk` (if used) regenerates dev ceremony keys each run while `ctg deploy` skips already-deployed contracts — always verify deployed VK hash vs local VK and use `ctg upgrade ... --if-changed`.
   - `ctg invoke` misparses huge bare decimal field elements as identity aliases (`CAATINGA_ADDRESS_ALIAS_UNRESOLVED`) unless escaped (`\123...`) or invoked programmatically via TS SDK.
   - `@caatinga/client` browser `invoke` is **single-invoker only** (`CAATINGA_MULTI_AUTH_REQUIRED` on multi-signer `signAuthEntry`). Because `Market` calls `Controller` via contract auth while only `borrower` signs from Freighter, the borrow tx remains single-invoker!
6. **Cross-Contract Auth, SAC Safety & Storage TTL Rules:**
   - Prefer direct `sac.transfer(&borrower, &market, &amount)` inside the borrower's auth tree rather than `transfer_from` + lingering `approve` allowances (CoinFabrik / Aquarius audit `[I-3]`).
   - Use `borrower.require_auth_for_args(...)` carefully on `Controller` (or deterministic `loan_id`) so concurrent same-ledger borrows don't break signed sub-invocations.
   - Reads **never** extend Soroban TTL (`mutav-pulse#76`); explicit `extend_ttl` must run on every mutating and maintenance path, and frontend must handle `restorePreamble`.
   - Soroban host prohibits cross-contract reentrancy except custom `__check_auth` (`Codespect`), leaving stale state / untrusted return values as the primary composability concern.
   - Enforce `amount >= 0` & `balance >= amount` explicitly before `i128::checked_sub`, and add `cargo scout-audit` to security CI.
7. **Browser Proving & Wallet UX Hardening:**
   - Freighter is transitioning branding/SDK to **Varial (`@stellar/varial-sdk`)** while preserving `@stellar/freighter-api` compatibility; **always verify `result.signerAddress === expectedAddress`** after signing.
   - Run `snarkjs` inside `prover.worker.ts` with `{ singleThread: true }` fallback if nested Worker Threads / `SharedArrayBuffer` are unavailable, validate `.wasm` magic bytes (`0x00 0x61 0x73 0x6d`) + SHA-256 before proving, and handle `simulateTransaction` blocking intentional invalid-proof testnet submissions by assembling resources from a valid simulation (or dedicated on-chain `verify` test harness) to capture genuine on-chain rejection tx hashes.

---

## Iteration 1: Official Stellar Docs, CAPs & Soroban SDK (13 Sources)

Focus: Protocol 25/26 host functions (`bn254`, `poseidon`, `g1_msm`, `fr_*`), `soroban-sdk` Rust API, error boundaries, and network limits.

1. **Stellar Developer Docs — ZK Proofs on Stellar**  
   https://developers.stellar.org/docs/build/apps/zk  
   *Findings:* Documents Protocol 25 (`CAP-74` `g1_add`, `g1_mul`, `pairing_check`; `CAP-75` `poseidon_permutation`, `poseidon2_permutation` behind `hazmat-crypto`), Protocol 26 (`CAP-80` `g1_msm`, `g1_is_on_curve`, `fr_*`), and points to `rs-soroban-poseidon`.
2. **Stellar Developer Docs — Privacy on Stellar**  
   https://developers.stellar.org/docs/build/apps/privacy  
   *Findings:* Explains compliance-forward privacy strategy across Protocols 22, 25, and 26.
3. **Stellar Developer Docs — Software Versions**  
   https://developers.stellar.org/docs/networks/software-versions  
   *Findings:* Confirms Protocol 25 (Testnet Jan 7, 2026; Mainnet Jan 22, 2026) and Protocol 26 Yardstick (Testnet Apr 16, 2026) with CAP-73, CAP-77, CAP-78, CAP-79, CAP-80, CAP-82.
4. **Stellar Blog — Announcing Stellar X-Ray (Protocol 25)**  
   https://www.stellar.org/blog/developers/announcing-stellar-x-ray-protocol-25  
   *Findings:* Context on EVM EIP-196/197 parity for BN254 and why Poseidon avoids SHA-256 circuit bottlenecks.
5. **Stellar Protocol — CAP-0074 (BN254 Host Functions)**  
   https://github.com/stellar/stellar-protocol/blob/cd1b371e51182cb56ccdcf1ba7e5772aef496100/core/cap-0074.md  
   *Findings:* Exact ABI (`bn254_g1_add`, `bn254_g1_mul`, `bn254_multi_pairing_check`), uncompressed G1 (64B) & G2 (128B) serialization, `bn254_g1_add` skips subgroup check, while `bn254_multi_pairing_check` verifies curve + G2 subgroup membership and rejects mismatched/zero-length vectors.
6. **Stellar Protocol — CAP-0075 (Poseidon/Poseidon2 Primitives)**  
   https://github.com/stellar/stellar-protocol/blob/master/core/cap-0075.md  
   *Findings:* Specifies `field=1` for BN254 `Fr` (`r = 0x30644e72e131a029b85045b68181585d2833e84879b9709143e1f593f0000001`), trap conditions on mismatched matrix dimensions, and cost metering.
7. **Stellar Protocol — CAP-0080 (Efficient ZK BN254 Extensions, Protocol 26)**  
   https://github.com/stellar/stellar-protocol/blob/cd1b371e51182cb56ccdcf1ba7e5772aef496100/core/cap-0080.md  
   *Findings:* Adds `bn254_g1_msm` (single conversion across vector inner product), `bn254_g1_is_on_curve`, and `bn254_fr_{add,sub,mul,pow,inv}`.
8. **`docs.rs` — `soroban_sdk::_migrating::v25_bn254`**  
   https://docs.rs/soroban-sdk/latest/src/soroban_sdk/_migrating/v25_bn254.rs.html?search=  
   *Findings:* Official Rust code examples for `Bn254G1Affine`, `Bn254G2Affine`, `Bn254Fr`, `Neg` trait (`-g1`), point at infinity (`[0u8; 64]`), and `pairing_check`.
9. **`docs.rs` — `CryptoHazmat` API Reference**  
   https://docs.rs/soroban-sdk/latest/soroban_sdk/crypto/struct.CryptoHazmat.html  
   *Findings:* **Critical warning:** `U256` inputs `>= r` are silently reduced mod field order in `poseidon_permutation` / `poseidon2_permutation` — callers MUST validate range beforehand to prevent collision aliases.
10. **`docs.rs` — `soroban_sdk::_migrating::v25_poseidon`**  
    https://docs.rs/soroban-sdk/latest/soroban%5Fsdk/_migrating/v25_poseidon/index.html  
    *Findings:* Confirms `hazmat-crypto` feature flag (`soroban-sdk = { features = ["hazmat-crypto"] }`).
11. **`stellar/rs-soroban-sdk` PR #1667**  
    https://github.com/stellar/rs-soroban-sdk/pull/1667  
    *Findings:* Implementation context for `G1Affine` `Neg` trait and separation of raw host permutations from parameter crate (`rs-soroban-poseidon`).
12. **`stellar/stellar-docs` Issue #3006**  
    https://github.com/stellar/stellar-docs/issues/3006  
    *Findings:* Confirms `soroban-sdk 29.0.1` exposes `Bn254::{g1_msm, g1_is_on_curve, fr_add, fr_sub, fr_mul, fr_pow, fr_inv}` for Protocol 26+.
13. **Stellar Skills — `zk-proofs/SKILL.md`**  
    https://skills.stellar.org/skills/zk-proofs/SKILL.md  
    *Findings:* Compares Circom/Groth16 (BLS12-381 & BN254) vs Noir/UltraHonk (requires Protocol 26+ CAP-80) vs RISC Zero Groth16 wrap.

---

## Iteration 2: Official Caatinga Repository, Schema & CLI Docs (15 Sources)

Focus: Exact `caatinga.config.ts` schema, `ctg zk`, `ctg wire`, `ctg status`, `caatinga.artifacts.json`, and client/wallet constraints.

14. **`Dione-b/caatinga` Main Repository**  
    https://github.com/Dione-b/caatinga  
    *Findings:* Overview of `@caatinga/cli` (`3.x` v1.0 contract), `@caatinga/core`, `@caatinga/client`, `@caatinga/zk`, `wasm32v1-none` requirement, Node 22+, Stellar CLI 23+ (28.0.0 recommended).
15. **`Dione-b/caatinga/docs/zk.md`**  
    https://github.com/Dione-b/caatinga/blob/main/docs/zk.md  
    *Findings:* **Decisive constraint:** `ctg zk` validates only `curve: "bls12381"` (`BN254: out of scope`), requires manual `circom` on Windows `PATH`, and defaults to `soroban-sdk 27.0.6` verifier with Protocol 27+ pre-flight check. Documents `ctg zk init|build|import-ceremony|verify-ceremony|prove|invoke`.
16. **`Dione-b/caatinga/docs/config.md`**  
    https://github.com/dione-b/caatinga/blob/a4cc348428b8837a4f4e7c42a5cabf4885132b37/docs/config.md  
    *Findings:* Exact `caatinga.config.ts` schema: `buildRoot`, `buildFeatures`, `dependsOn` (topological DFS), `deployArgs` (`${contracts.<name>.contractId}` & `${source.address}`, keys mapped `camelCase -> --snake_case`), `postDeploy` / `postDeployRead` hooks (`kind`, `expect` DSL), `smoke.reads`, `frontend.bindingsOutput`.
17. **`Dione-b/caatinga/docs/cheatsheet.md`**  
    https://github.com/Dione-b/caatinga/blob/main/docs/cheatsheet.md  
    *Findings:* All real CLI flags including `--if-changed`, `--no-wire`, `--no-generate`, `--verify-deps`, `--strict`, `--json`, `--dry-run`.
18. **`Dione-b/caatinga/docs/for-llms.md`**  
    https://github.com/dione-b/caatinga/blob/a4cc348428b8837a4f4e7c42a5cabf4885132b37/docs/for-llms.md  
    *Findings:* Browser `invoke` is **single-invoker only** (`CAATINGA_MULTI_AUTH_REQUIRED` if multi-signer `signAuthEntry` is needed). Official templates are `vite-react` only.
19. **`Dione-b/caatinga/docs/adr/0006-post-deploy-hooks.md`**  
    https://github.com/Dione-b/caatinga/blob/main/docs/adr/0006-post-deploy-hooks.md  
    *Findings:* Design rationale & syntax for `postDeploy` hooks executed by `ctg wire` and auto-wiring after `ctg deploy`.
20. **`Dione-b/caatinga/docs/errors.md`**  
    https://github.com/Dione-b/caatinga/blob/main/docs/errors.md  
    *Findings:* Complete `CAATINGA_*` error code catalog (`CAATINGA_CONTRACT_DEPENDENCY_CYCLE`, `CAATINGA_DEPLOY_ARG_PLACEHOLDER_INVALID`, `CAATINGA_BINDINGS_FAILED`, etc.).
21. **`Dione-b/caatinga/docs/signing-strategy.md`**  
    https://github.com/Dione-b/caatinga/blob/main/docs/signing-strategy.md  
    *Findings:* `--source` must be a Stellar CLI identity alias (never raw `G...` or `S...`), hardware wallets/KMS/multi-auth out of `@caatinga/client` scope.
22. **`Dione-b/caatinga/docs/wallets.md`**  
    https://github.com/dione-b/caatinga/blob/a4cc348428b8837a4f4e7c42a5cabf4885132b37/docs/wallets.md  
    *Findings:* `@caatinga/client/freighter` maps Freighter v4 `{ error }` to `CAATINGA_WALLET_NOT_CONNECTED` / `CAATINGA_XDR_SIGN_FAILED`.
23. **`Dione-b/caatinga/docs/tutorials/template-project.md`**  
    https://github.com/Dione-b/caatinga/blob/main/docs/tutorials/template-project.md  
    *Findings:* `ctg generate` creates per-contract packages at `{bindingsOutput}/{contractName}/`.
24. **`Dione-b/caatinga/docs/tutorials/minimal-project.md`**  
    https://github.com/dione-b/caatinga/blob/a4cc348428b8837a4f4e7c42a5cabf4885132b37/docs/tutorials/minimal-project.md  
    *Findings:* Shows how to wire a custom UI framework (such as Next.js) via `frontend.bindingsOutput` + `ctg generate` + `@caatinga/core/browser`.
25. **`Dione-b/caatinga/docs/tutorials/zk-project.md`**  
    https://github.com/dione-b/caatinga/blob/a4cc348428b8837a4f4e7c42a5cabf4885132b37/docs/tutorials/zk-project.md  
    *Findings:* Documents `--minimal` and adding ZK into an existing `caatinga.config.ts`.
26. **`Dione-b/caatinga/docs/troubleshooting.md`**  
    https://github.com/Dione-b/caatinga/blob/main/docs/troubleshooting.md  
    *Findings:* Binding freshness and `--no-generate` troubleshooting steps.
27. **`Dione-b/caatinga/docs/packages.md`**  
    https://github.com/Dione-b/caatinga/blob/main/docs/packages.md  
    *Findings:* `@caatinga/zk` operates independently of `@caatinga/cli`.
28. **`Dione-b/caatinga/docs/architecture.md`**  
    https://github.com/dione-b/caatinga/blob/a4cc348428b8837a4f4e7c42a5cabf4885132b37/docs/architecture.md  
    *Findings:* Documents topological multi-contract deploy and `ctg deploy --upgrade` vs `ctg upgrade` in-place replacement.

---

## Iteration 3: GitHub Soroban Groth16, Poseidon & Hackathon Repos (19 Sources)

Focus: Production-ready Rust verifier implementations, serialization vectors, real Caatinga ZK bounty submissions, and CPU instruction measurements.

29. **`stellar/rs-soroban-poseidon`**  
    https://github.com/stellar/rs-soroban-poseidon  
    *Findings:* Matches `circomlib` for **BN254** (`T = 2..6`, i.e. 1–5 inputs; `Poseidon2` supports arbitrary length for `T = 2..4`), whereas BLS12-381 uses self-generated parameters (`circomlib` has no BLS12-381 constants).
30. **Halborn Audit Entry — `soroban-poseidon v25.0.0`**  
    https://github.com/stellar/stellar-docs/blob/62f29bbbfef70a7b79cf6d632e750bf51e768f95/docs/networks/audits/soroban-poseidon.mdx  
    *Findings:* Confirms `soroban-poseidon v25.0.0` underwent Halborn audit.
31. **`stellar/soroban-examples/groth16_verifier`**  
    https://github.com/stellar/soroban-examples/tree/main/groth16_verifier  
    *Findings:* Canonical reference layout for BLS12-381 and BN254 Groth16 verifiers on Soroban.
32. **`stellar/soroban-examples` PR #396 (`mysteryon88`)**  
    https://github.com/stellar/soroban-examples/pull/396  
    *Findings:* **Major security fix (Aug 2026):** Exposes `x` vs `x + r` non-canonical public input alias exploit (PoC at `zk-examples/soroban-modulo-poc`) and enforces `< r` checks before converting raw 32-byte inputs to `Fr`.
33. **`edenbd1/semaphore-stellar`**  
    https://github.com/edenbd1/semaphore-stellar  
    *Findings:* Live Testnet BN254 Groth16 verifier (`~29M` CPU instructions, well under `100M` mainnet cap), TTL extension on every write (~30d bump), and companion on-chain `circomlib` Poseidon tree repo.
34. **`edenbd1/semaphore-stellar/contracts/verifier/src/lib.rs`**  
    https://raw.githubusercontent.com/edenbd1/semaphore-stellar/main/contracts/verifier/src/lib.rs  
    *Findings:* Exact reference implementation of `R_BE`, `is_canonical(&BytesN<32>)`, `verify_encoded`, `groth16_verify`, and `#[cfg(feature = "build-contract")]` library/contract split.
35. **`edenbd1/semaphore-stellar/tools/gen-fixture.mjs`**  
    https://raw.githubusercontent.com/edenbd1/semaphore-stellar/main/tools/gen-fixture.mjs  
    *Findings:* Byte-exact `snarkjs -> Soroban BN254` encoding: `G1 = be32(X) || be32(Y)`, `G2 = be32(X[1]) || be32(X[0]) || be32(Y[1]) || be32(Y[0])`.
36. **`mysteryon88/soroban-verifier-gen`** (& `crates.io/crates/soroban-verifier-gen`)  
    https://github.com/mysteryon88/soroban-verifier-gen  
    *Findings:* CLI/library generating BN254 and BLS12-381 Soroban verifier contracts directly from `verification_key.json`.
37. **`zeemscript/caatinga-zk-allowlist` (README)**  
    https://github.com/zeemscript/caatinga-zk-allowlist  
    *Findings:* GrantFox × NearX Caatinga Bounties submission (Nov 29, 2026) demonstrating original Circom Merkle + nullifier circuit, cross-contract verifier call, live Testnet accept + 3 rejections.
38. **`zeemscript/caatinga-zk-allowlist/caatinga.config.ts`**  
    https://github.com/zeemscript/caatinga-zk-allowlist/blob/main/caatinga.config.ts  
    *Findings:* Working real-world `caatinga.config.ts` with `dependsOn` + `${contracts.verifier.contractId}` + `${source.address}`.
39. **`zeemscript/caatinga-zk-allowlist/docs/caatinga-friction-log.md`**  
    https://github.com/zeemscript/caatinga-zk-allowlist/blob/main/docs/caatinga-friction-log.md  
    *Findings:* 6 real Caatinga traps: (1) `circomlib` BN254 constants vs BLS12-381, (2) `Fr` lacks `FromStr`, (3) `crate-type = ["cdylib"]` breaks cross-contract Rust unit tests without `"rlib"`, (4) `ctg invoke` misreads decimal `Fr` as identity alias unless escaped, (5) missing hash/Merkle docs, (6) `ctg zk build` regenerates setup while `ctg deploy` skips existing verifier -> silent VK desync unless `ctg upgrade verifier --if-changed` runs.
40. **`zeemscript/caatinga-zk-allowlist/docs/threat-model.md`**  
    https://github.com/zeemscript/caatinga-zk-allowlist/blob/main/docs/threat-model.md  
    *Findings:* Clear threat-model template covering dev setup toxic waste, root rotation staleness, mempool front-running without recipient binding, and admin verifier swap risk.
41. **`berkay1532/constella`**  
    https://github.com/berkay1532/constella  
    *Findings:* Measures BLS12-381 Groth16 verify at `~40M` instructions (~40% of 100M budget), implements browser-side `snarkjs` proving + TS/Rust parity tests.
42. **`PugarHuda/segel`**  
    https://github.com/PugarHuda/segel  
    *Findings:* Sealed-bid OTC on Stellar adapting Nethermind's `stellar-private-payments` BN254 Groth16 verifier pattern.
43. **`mikido4/Soroban-ZK-Std`**  
    https://github.com/mikido4/Soroban-ZK-Std  
    *Findings:* Documents Soroban 64KB WASM & host-guest `U256` mapping challenges.
44. **`crackedstudio/sharibo`**  
    https://github.com/crackedstudio/sharibo  
    *Findings:* Warning example of software-side crypto blowing past ~560M instructions when not relying cleanly on host primitives.
45. **DoraHacks — Stellar Hacks: Real-World ZK Resources**  
    https://dorahacks.io/hackathon/stellar-hacks-zk/resources  
    *Findings:* Points to Nethermind Privacy Pools (`stellar-private-payments`), RISC Zero Groth16 verifier, and Noir UltraHonk verifier.
46. **Stellar Blog — Prototyping Privacy Pools on Stellar**  
    https://stellar.org/blog/ecosystem/prototyping-privacy-pools-on-stellar  
    *Findings:* Introduces `circom2soroban` serialization pattern for `vk`, `proof`, and `public`.
47. **`Occulta-zk/occulta-contracts`**  
    https://github.com/Occulta-zk/occulta-contracts  
    *Findings:* Multi-curve Soroban ZK contracts (BLS12-381 & BN254) + native Poseidon.

---

## Iteration 4: Soroban Audits, Forums, Auth Trees, SAC, Reentrancy & TTL (16 Sources)

Focus: Production security checklists, audit post-mortems, SAC quirks, cross-contract auth propagation, and state archival mechanics.

48. **Stellar Developer Docs — State Archival**  
    https://developers.stellar.org/docs/learn/fundamentals/contract-development/storage/state-archival  
    *Findings:* Protocol 23+ CAP-66 automatic restoration via RPC simulation `restore` list; reads/restores do **not** extend TTL; manual tx building without simulation fails on archived entries; `Instance` shares single TTL while `Persistent` entries extend individually.
49. **Stellar Developer Docs — Persisting Data**  
    https://developers.stellar.org/docs/learn/fundamentals/contract-development/storage/persisting-data  
    *Findings:* `Temporary` deleted at TTL=0 (`unrecoverable`), safe only with explicit ledger-expiry fields, never for balances/nullifiers.
50. **Stellar Developer Docs — Smart Contract Authorization Guide**  
    https://developers.stellar.org/docs/build/guides/auth/contract-authorization  
    *Findings:* Exact semantics of `require_auth`, `require_auth_for_args`, `env.auths()` assertions, invoker auth (`env.current_contract_address()`), `set_auths()`, and `__check_auth`.
51. **Stellar Protocol — CAP-0046-11 (Authorization Host Functions)**  
    https://github.com/stellar/stellar-protocol/blob/cd1b371e51182cb56ccdcf1ba7e5772aef496100/core/cap-0046-11.md  
    *Findings:* Formal specification of `SorobanAuthorizedInvocation` matching `rootInvocation` and argument lists.
52. **Stellar Protocol — CAP-0053 (Contract Code & Instance TTL Extension)**  
    https://github.com/stellar/stellar-protocol/blob/cd1b371e51182cb56ccdcf1ba7e5772aef496100/core/cap-0053.md  
    *Findings:* `extend_contract_instance_ttl` and `extend_contract_code_ttl` (`threshold`, `extend_to`).
53. **`mutav-finance/mutav-pulse` Issue #76 (2026 Audit)**  
    https://github.com/mutav-finance/mutav-pulse/issues/76  
    *Findings:* **"Reads do NOT extend TTL — only explicit `extend_ttl` or write does."** Demonstrates liveness bricking across multi-contract registries/adapters/policies when TTL extensions are inconsistent, plus surfacing `restorePreamble` in UI.
54. **Cryptic Defense — Aquarius 2025 Soroban Audit**  
    https://github.com/crypticdefense/audits/blob/main/contests/2025-05-aquarius.md  
    *Findings:* `[L-1]` Do not place unbounded/growing counters or maps in `Instance` storage (loaded on every invocation, 64KB limit); `[I-3]` CoinFabrik recommendation: **use `transfer` instead of `transfer_from`** wherever possible to eliminate lingering token allowance risks.
55. **Code4rena — K2 Protocol Audit Report (Apr 2026)**  
    https://code4rena.com/reports/2026-04-k2  
    *Findings:* Real Soroban lending/router audit catching inconsistent guard coverage across mutating entrypoints and missing `env.authorize_as_current_contract` before token spends.
56. **Halborn — Templar Protocol Soroban Lending Vault Assessment**  
    https://www.halborn.com/audits/templar-protocol/smart-contract-assessment-0669c5  
    *Findings:* Architectural blueprint for Soroban lending vault separation (entrypoint wrapper, deterministic kernel, SEP-41/SAC accounting, RBAC, migration & `extend_ttl`).
57. **Veridise — Soroban Security Checklist**  
    https://veridise.com/blog/audit-insights/building-on-stellar-soroban-grab-this-security-checklist-to-avoid-vulnerabilities  
    *Findings:* Distribute unbounded `Persistent` data across individual storage slots rather than a single growing `Vec`/`Map` to avoid ledger entry size limits.
58. **Certora — Auditing Smart Contracts on Stellar (Oct 2026)**  
    https://www.certora.com/blog/auditing-smart-contracts-stellar  
    *Findings:* Highlights cross-contract auth call paths, trusted caller assumptions, and security impact of expired/archived config entries.
59. **Codespect — Soroban Security Checklist**  
    https://www.codespect.net/checklists/soroban-security  
    *Findings:* Exhaustive technical rules (`SRB-AUTH-01/02/03`, `SRB-STO-01/02/03/05`, `SRB-TOK-01/02`):
    - Host prohibits cross-contract reentrancy except `__check_auth`, leaving stale state & untrusted returns as composability risks.
    - Anyone can bump TTL without auth — enforce time bounds via stored timestamps/epochs, never TTL.
    - `i128::checked_sub` does not reject negative outputs — check `amount > 0` and `balance >= amount` explicitly.
    - SEP-41 v0.4 `transfer` takes `MuxedAddress`; account for SAC issuer flags (`AUTH_CLAWBACK_ENABLED`, `AUTH_REVOCABLE`, `AUTH_REQUIRED`) & CAP-77 validator freezes.
60. **`CoinFabrik/scout-soroban`** (& `https://coinfabrik.github.io/scout-soroban/docs/vulnerabilities`)  
    https://github.com/CoinFabrik/scout-soroban  
    *Findings:* Static analyzer (`cargo scout-audit`) catching `unprotected-update-current-contract-wasm`, `set-contract-storage`, `avoid-unsafe-block`, `dos-unbounded-operation`, and unrestricted `transfer_from`.
61. **`stellar-crucible/soroban-guard` Issue #6**  
    https://github.com/stellar-crucible/soroban-guard/issues/6  
    *Findings:* Documents `SG-AUTH-002`: authorization does not automatically cascade through proxy contracts unless explicit `require_auth_for_args` / `authorize_as_current_contract` / `sub_invocations` match.
62. **`stellar/rs-soroban-env` Issue #1519**  
    https://github.com/stellar/rs-soroban-env/issues/1519  
    *Findings:* Nuance in SAC allowance `extend_ttl` arithmetic (`saturating_add(1)`).
63. **Stellar Skills — `soroban/SKILL.md`**  
    https://skills.stellar.org/skills/soroban/SKILL.md  
    *Findings:* Summarizes Soroban's no-classical-reentrancy model and TTL/archival vulnerabilities.

---

## Iteration 5: Browser ZK Proving (`snarkjs`), Freighter/Varial SDK & RPC Simulation (13 Sources)

Focus: Client-side Web Worker execution, Next.js WASM bundling traps, wallet SDK updates, and RPC simulation vs on-chain failure testing.

64. **`iden3/snarkjs` Main Documentation**  
    https://github.com/iden3/snarkjs  
    *Findings:* Browser & Node usage, `groth16.fullProve`, `{ singleThread: true }` for environments lacking nested Web Workers / `Worker Threads`, `{ memorySize: 0 }` for witness memory control.
65. **`iden3/snarkjs/src/curves.js`**  
    https://github.com/iden3/snarkjs/blob/22003fbcde78608be902520661832db7933d279e/src/curves.js  
    *Findings:* Exact `bn128r` & `bls12381r` constants and `singleThread` option wiring into `ffjavascript`.
66. **`iden3/snarkjs` Issue #479**  
    https://github.com/iden3/snarkjs/issues/479  
    *Findings:* Historical `q` vs `r` check bug in generated verifier templates — validates why our Rust verifier strictly compares against scalar field order `r` (`R_BE`), not base field `q`.
67. **`iden3/snarkjs` Issue #497**  
    https://github.com/iden3/snarkjs/issues/497  
    *Findings:* Common Vite/React/Next.js pitfall (`expected magic word 00 61 73 6d, found 3c 21 44 4f`) when public artifact URLs return an HTML 404 page; requires magic-byte + SHA-256 verification before `fullProve`.
68. **`WebAssembly/spec` Issue #1031**  
    https://github.com/WebAssembly/spec/issues/1031  
    *Findings:* Confirms `application/wasm` MIME / redirect handling requirement for browser `WebAssembly.instantiate`.
69. **`NethermindEth/spsc/circuits/circom/README.md`**  
    https://github.com/NethermindEth/spsc/blob/main/circuits/circom/README.md  
    *Findings:* Verified Circom BN254 toolchain pairing (`circom v2.2.2`, `circomlib@2.0.5`, `snarkjs@0.7.5`, Hermez `powersOfTau28_hez_final_*.ptau`).
70. **`stellar/freighter` Repository**  
    https://github.com/stellar/freighter  
    *Findings:* **Brand/package update (Oct 28, 2026):** Extension transitioned to **Varial** (`@stellar/varial-sdk` 7.0.0) while maintaining `@stellar/freighter-api` backwards compatibility.
71. **Stellar Developer Docs — Prompt to Sign Transactions**  
    https://developers.stellar.org/docs/build/guides/freighter/prompt-to-sign-tx  
    *Findings:* Confirms `@stellar/freighter-api` keeps working while new features ship in `@stellar/varial-sdk`.
72. **`stellar/freighter/docs/api-integration.md`**  
    https://github.com/stellar/freighter/blob/c1a8b4099069784cd4660be80b7b7a3bed512f86/docs/api-integration.md  
    *Findings:* **Critical security guard:** Always verify `result.signerAddress === expectedAddress` after `signTransaction(...)` because users can switch accounts inside the wallet popup; check `result.error` before reading `signedTxXdr`.
73. **Freighter/Varial Docs — Signing Reference**  
    https://docs.freighter.app/extension-freighter-api/signing  
    *Findings:* Full `signTransaction`, `signAuthEntry` (SEP-43/Soroban), and `signMessage` (SEP-53) signatures and exact error strings.
74. **Stellar Developer Docs — `simulateTransaction` Deep Dive**  
    https://developers.stellar.org/docs/build/guides/transactions/simulateTransaction-Deep-Dive  
    *Findings:* Explains footprint, auth identification, automatic CAP-66 restoration via `archivedSorobanEntries`, and fallback `restorePreamble` handling.
75. **`stellar/js-stellar-sdk/src/rpc/api.ts`**  
    https://github.com/stellar/js-stellar-sdk/blob/main/src/rpc/api.ts  
    *Findings:* Authoritative TS types (`SimulateTransactionSuccessResponse`, `SimulateTransactionRestoreResponse`, `isSimulationRestore`).
76. **Stellar JS SDK — Invoke a Contract Guide**  
    https://stellar.github.io/js-stellar-sdk/guides/06-invoke-a-contract/  
    *Findings:* Documents `AssembledTransaction`, read-only simulation without signing, and `restore: true` method option.

---

## Actionable Upgrades Applied to the Project Specification

Based on these 76 sources, the following concrete engineering mandates have been added to the project specification:
1. **Explicit BN254 + Caatinga Workflow ADR Rule** (resolves `ctg zk` `bls12381`-only conflict without losing `circomlib`/`rs-soroban-poseidon`/`CAP-80` interoperability).
2. **Strict Canonical Field Bound (`< R_BE`) Everywhere** (`zk-verifier` AND `credit-controller` reject `>= r` prior to `Fr::from_bytes` or nullifier lookups).
3. **Exact `snarkjs -> Soroban BN254` Point Byte Layout** (`G1 = X||Y`, `G2 = Xc1||Xc0||Yc1||Yc0`, `CAP-0080` `g1_msm` acceleration option).
4. **Verifier Crate Packaging (`crate-type = ["cdylib", "rlib"]` + `build-contract` feature gate)** + anti-VK-desync upgrade procedure.
5. **Direct `SAC.transfer` Auth Tree + `require_auth_for_args` Concurrency Protection + Explicit `>=` Pre-`checked_sub` + `cargo scout-audit`**.
6. **Universal `extend_ttl` Helper + `restorePreamble` UI Handling** (never rely on reads for TTL).
7. **Browser `snarkjs` `{ singleThread: true }` Worker Fallback + `.wasm` Magic/SHA-256 Validation + `signerAddress` Guard on `@stellar/freighter-api` / `@stellar/varial-sdk` + On-Chain Invalid Proof Tx Capture Method**.
