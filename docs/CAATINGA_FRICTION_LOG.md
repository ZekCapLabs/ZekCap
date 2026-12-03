# Caatinga Friction Log (`ctg`)

> **Mandatory Deliverable for Both Bounty Tracks:**  
> - *Multi-Contract & Composable DeFi*: "Caatinga friction log"  
> - *Zero-Knowledge & Privacy*: "Caatinga friction log"
>
> All entries below document **genuine, directly observed friction** encountered while installing, configuring, building, deploying, wiring (`ctg wire`), checking status (`ctg status`), generating bindings, or evaluating ZK workflows with Caatinga on Windows + Stellar Testnet.

---

## Environment Metadata

- **Caatinga (`@caatinga/cli`) Version:** `3.14.0` (global `@caatinga/cli`, workspace `@caatinga/{cli,client,core,zk}: "3.14.0"`)
- **Stellar CLI Version:** `30.0.1` (`stellar-xdr 30.0.0`)
- **@stellar/stellar-sdk Version:** `17.4.0`
- **Rust / Targets:** `rustc 1.98.0 (88d9e12ae 2026-08-18)`, `wasm32v1-none`
- **Node.js:** `v22.13.1`
- **OS / Shell:** Windows / PowerShell
- **Target Network:** Stellar Testnet (`Protocol 30`, `"Test SDF Network ; September 2015"`)

---

## Observed Entries

### [FL-001] `ctg zk` restricts circuit curve to `bls12381` and blocks BN254 Soroban parity
- **Milestone / Phase:** M0
- **Command Executed:** `ctg zk build main` with `curve: "bn254"` (3.14.1), transcript in [evidence/ctg-zk-transcript.md](./evidence/ctg-zk-transcript.md)
- **Expected Behavior:** Ability to use Caatinga's ZK scaffolding with `circomlib` / `snarkjs` standard BN254 Poseidon circuits.
- **Actual Observed Behavior / Error:** `CAATINGA_INVALID_CONFIG`, hint `zk.circuits.main.curve: Invalid input: expected "bls12381"`. `bn128` gives the same error.
- **Root Cause (if known):** `@caatinga/zk` templates target BLS12-381 (`BLS12_381`), whereas `circomlib` Poseidon constants are tuned for BN254 (`bn128`), and `soroban-poseidon` provides full BN254 Poseidon host parity (`T=2..6`).
- **Impact:** Moderate slowdown (requires custom Circom/snarkjs build pipeline while still using Caatinga for Soroban verifier build/deploy/wiring/status/bindings).
- **Workaround / Resolution:** Documented in `docs/adr/0001-bn254-and-caatinga-orchestration.md`: compile BN254 circuits with `circom -p bn128` + `snarkjs`, generate `contracts/zk-verifier/src/vk.rs` from `verification_key.json`, and manage `zkVerifier` through `caatinga.config.ts` (`ctg build`, `ctg deploy`, `ctg status`, `ctg generate`).
- **Suggestion for Caatinga Maintainers:** Add `curve: "bn254"` support in `@caatinga/zk` backed by Soroban CAP-0074/0075/0080 BN254 host primitives and `soroban-poseidon`.

### [FL-002] `ctg doctor` fails as `blocked` when `caatinga.artifacts.json` does not yet exist
- **Milestone / Phase:** M0
- **Command Executed:** `ctg doctor --network testnet --source zekcap-deployer`
- **Expected Behavior:** On a manually structured multi-contract Cargo workspace with a valid `caatinga.config.ts`, `ctg doctor` should warn that no deployments exist yet rather than blocking pre-build checks, or automatically initialize an empty `v2` manifest.
- **Actual Observed Behavior / Error:** Exited with code `1`, output `✗ caatinga.artifacts.json not found or invalid`, `Status: blocked`, and `CAATINGA_BUILD_FAILED` until a schema-valid v2 file was created.
- **Root Cause (if known):** `CaatingaArtifactsSchema` requires an existing `caatinga.artifacts.json` matching v1/v2 (`CURRENT_ARTIFACTS_SCHEMA_VERSION = 2`) before running project checks.
- **Impact:** Ergonomic papercut during initial repository setup.
- **Workaround / Resolution:** Created initial `caatinga.artifacts.json` with `{"version": 2, "project": "zekcap", "networks": {"testnet": {"contracts": {}, "dependencyGraph": {}}}}`.
- **Suggestion for Caatinga Maintainers:** Allow `ctg build` and `ctg doctor` to scaffold an empty v2 `caatinga.artifacts.json` from `caatinga.config.ts` project metadata when missing.

### [FL-003] `ctg doctor` fails to parse `soroban-sdk` version under Cargo `[workspace.dependencies]`
- **Milestone / Phase:** M0
- **Command Executed:** `ctg doctor --network testnet --source zekcap-deployer`
- **Expected Behavior:** `ctg doctor` should detect `soroban-sdk = "28.0.0"` from workspace inheritance (`soroban-sdk = { workspace = true }`).
- **Actual Observed Behavior / Error:** Reported `soroban-sdk (from contract Cargo.toml): zkVerifier: (not found in contracts\zk-verifier\Cargo.toml)`.
- **Root Cause (if known):** Caatinga parses each contract's `Cargo.toml` directly for a literal string version instead of resolving `[workspace.dependencies]` from the root workspace manifest.
- **Impact:** Ergonomic papercut (non-blocking warning in version matrix).
- **Workaround / Resolution:** Pin `soroban-sdk = "28.0.0"` explicitly in root `Cargo.toml` and track pinned versions in `docs/TOOLCHAIN.md`.
- **Suggestion for Caatinga Maintainers:** Resolve `workspace = true` dependencies against the root `Cargo.toml` or `Cargo.lock` in `ctg doctor`.

### [FL-004] Untested newer Stellar CLI (`30.0.1`) and `@stellar/stellar-sdk` (`17.4.0`) warnings + `frontend.framework` constraint
- **Milestone / Phase:** M0
- **Command Executed:** `ctg doctor --network testnet --source zekcap-deployer` & `caatinga.config.ts` schema validation
- **Expected Behavior:** First-class compatibility with current Stellar Testnet Protocol 30 CLI (`30.0.1`) and Next.js frontend structures.
- **Actual Observed Behavior / Error:** Every `ctg` run emits `STELLAR_CLI_UNTESTED_VERSION` (`30.0.1` > last-tested `28.0.0`) and `STELLAR_SDK_UNTESTED_VERSION` (`17.4.0` > `16.0.1`), and `@caatinga/core` restricts `frontend.framework` strictly to `"vite-react"`.
- **Root Cause (if known):** `@caatinga/core@3.14.0` parser fixtures were finalized against Stellar CLI 28 / SDK 16 and Vite-React starters.
- **Impact:** Moderate friction (requires verifying `ctg build`, `ctg deploy`, `ctg generate`, and binding imports carefully when pairing generated bindings with a Next.js App Router frontend in `apps/web`).
- **Workaround / Resolution:** Configured `caatinga.config.ts` cleanly without overriding unsupported framework enums and pointed `bindingsOutput` to `./sdk/bindings` for consumption by Next.js.
- **Suggestion for Caatinga Maintainers:** Support `framework: "nextjs"` alongside `"vite-react"` and update fixture matrices for `stellar-cli` v30 / Protocol 30.

### [FL-005] `ctg wire` and `ctg smoke` treat `C...` contract IDs and string booleans as unresolved Stellar CLI aliases (`smoke.reads` requires double escaping)
- **Milestone / Phase:** M6
- **Command Executed:** `ctg wire --network testnet --source zekcap-admin`, `ctg smoke --network testnet --source zekcap-deployer`
- **Expected Behavior:** Passing `${contracts.marketA.contractId}` (`C...` contract StrKey) or `"true"` in `postDeploy` / `smoke.reads` `args` should invoke the Soroban method directly with that address or boolean value.
- **Actual Observed Behavior / Error:**
  1. Passing `enabled: "true"` failed `CAATINGA_ADDRESS_ALIAS_UNRESOLVED` (`expected Address (G...), got identity alias "true"`). Using native JS boolean `enabled: true` bypassed `resolveMethodArgs`.
  2. Passing `market: "${contracts.marketA.contractId}"` resolved to `"CAFLK3..."` and failed `CAATINGA_ADDRESS_ALIAS_UNRESOLVED` (`expected Address (G...), got identity alias "CAFLK3..."`) in **both** `postDeploy` (`ctg wire`) and `smoke.reads` (`ctg smoke`).
  3. Escaping once (`"\\${contracts.marketA.contractId}"`) fixed `ctg wire` (`✔ Wire complete`), **yet `ctg smoke` STILL threw the exact same error!**
- **Root Cause (if known):** In `@caatinga/core@3.14.0`, `looksLikeStellarAlias()` checks `STELLAR_ADDRESS_REGEX` (`^G...`) and omits `CONTRACT_ID_REGEX2` (`^C...`), misclassifying every 56-char Soroban contract ID `C...` as a keypair alias. Worse, `runSmokeReads()` invokes `resolveMethodArgs()` (stripping one leading `\`) and then passes `formatNamedCliArgs(methodArgs)` into `readContract()`, which invokes `resolveCliMethodArgs()` -> `resolveMethodArgs()` a **second** time, re-failing on bare `C...` unless double-escaped (`"\\\\${contracts.marketA.contractId}"`).
- **Upstream status:** already reported in [Dione-b/caatinga issues](https://github.com/Dione-b/caatinga/issues) as "core: contract IDs, integers and hex hashes in method args are treated as identity aliases" (open on 2026-12-01).
- **Impact:** High debugging friction when orchestrating multi-contract calls (`creditController.register_market(market)`, `policyRegistry.register_market_owner(market, owner)`).
- **Workaround / Resolution:** Use native JS booleans (`enabled: true`), single backslash `"\\${contracts.<name>.contractId}"` in `postDeploy`, and double backslash `"\\\\${contracts.<name>.contractId}"` in `smoke.reads` and `postDeployRead` (verified 2026-12-01: single escaping fails there with the same error).
- **Suggestion for Caatinga Maintainers:** Exempt `CONTRACT_ID_REGEX2` (`^C...`), booleans (`"true"`/`"false"`), and integer literals from `looksLikeStellarAlias()`, and avoid calling `resolveMethodArgs` twice between `runSmokeReads` and `readContract`.

### [FL-006] `ctg upgrade` lacks `--all` flag for workspace batch upgrades
- **Milestone / Phase:** M6
- **Command Executed:** `ctg upgrade --all --network testnet --source zekcap-admin`
- **Expected Behavior:** Ability to upgrade all modified contracts in `caatinga.artifacts.json` in one command after edits.
- **Actual Observed Behavior / Error:** Exited with code `1`: `error: unknown option '--all'`. `ctg upgrade` requires an explicit `<contract>` positional argument per invocation (`ctg upgrade <contract> --if-changed --no-build`).
- **Root Cause (if known):** CLI subcommand only supports single-contract upgrades.
- **Impact:** Low/Moderate ergonomics friction in multi-contract repositories with 5+ contracts (`credentialRegistry`, `policyRegistry`, `zkVerifier`, `creditController`, `marketA`, `marketB`).
- **Workaround / Resolution:** Iterate through contract names in `scripts/deploy.ts` when `--upgrade` is passed, invoking `ctg upgrade <name> --if-changed --no-build`.
- **Suggestion for Caatinga Maintainers:** Add `ctg upgrade --all --if-changed` honoring dependency order in `caatinga.config.ts`.

### [FL-007] `ctg zk build` 3.14.0 fails on Windows and asks for something that is already installed
- **Milestone / Phase:** Submission hardening
- **Command Executed:** `ctg zk build main` on an unmodified `ctg zk init --minimal` project
- **Expected Behavior:** Uses circom 2.2.3 from PATH, as the error hint suggests.
- **Actual Observed Behavior / Error:** `CAATINGA_ZK_UNSUPPORTED_PLATFORM`: "Unsupported platform for automatic circom install: win32". Hint: "Install circom 2.x manually and ensure it is on PATH". circom was on PATH.
- **Root Cause (if known):** Not investigated. 3.14.0 reports the platform error without using the installed binary.
- **Impact:** `ctg zk build` is unusable on Windows with 3.14.0.
- **Workaround / Resolution:** Fixed upstream in 3.14.1, verified: the same project builds with "No pinned circom release for win32-x64; using circom 2.2.3".
- **Suggestion for Caatinga Maintainers:** State the minimum version for Windows in `docs/zk.md`.

### [FL-008] First `ctg zk build` of a mid-size circuit looks like a hang
- **Milestone / Phase:** Submission hardening
- **Command Executed:** `ctg zk build main` (3.14.1) with the 19,366-constraint ZekCap circuit on BLS12-381
- **Expected Behavior:** Progress output, or an option to pass an existing ptau file.
- **Actual Observed Behavior / Error:** "Generating dev powers-of-tau (bls12-381, size 16)..." and then 9 min 27 s without output on a Ryzen 5 7500F. With the cached file the whole build takes about 25 seconds.
- **Root Cause (if known):** The ptau is generated locally once per size. Size 16 was chosen although 19,366 constraints fit into `2^15`.
- **Impact:** A first build is easy to kill by mistake, which leads to FL-009.
- **Workaround / Resolution:** Wait for the first run. The result is cached in `~/.caatinga/zk-tools/ptau`.
- **Suggestion for Caatinga Maintainers:** Print progress, pick the smallest size that fits and accept a ptau path.

### [FL-009] An interrupted `ctg zk build` leaves keys of the previous circuit next to the new R1CS
- **Milestone / Phase:** Submission hardening
- **Command Executed:** `ctg zk build main` killed after the new `main.r1cs` was written, then `ctg zk prove main` (3.14.1), see step 7 of [evidence/ctg-zk-transcript.md](./evidence/ctg-zk-transcript.md)
- **Expected Behavior:** `prove` reports that the proving key does not belong to the compiled circuit and asks for a rebuild.
- **Actual Observed Behavior / Error:** `CAATINGA_COMMAND_FAILED` with the raw snarkjs hint "Invalid witness length. Circuit: 19357, witness: 2". The mismatch is caught by snarkjs because the sizes differ, not by Caatinga.
- **Root Cause (if known):** `ceremony.json` stores only a type and a timestamp for dev builds, nothing that ties the keys to the R1CS.
- **Impact:** Misleading error after an interrupted build.
- **Workaround / Resolution:** Run `ctg zk build` again, or delete `.artifacts/zk/<circuit>` first.
- **Suggestion for Caatinga Maintainers:** Record the R1CS hash in `ceremony.json` and check it in `prove`.

### [FL-010] `ctg wire` replays every `postDeploy` call on each run
- **Milestone / Phase:** Redeploy with all setup inside `ctg wire` (2026-12-02)
- **Command Executed:** `ctg wire --network testnet --source zekcap-admin` (3.14.0), run four times on the same deployment, see [evidence/caatinga-status.md](./evidence/caatinga-status.md)
- **Expected Behavior:** A way to mark a step as one-time, or to skip steps whose read-back already matches.
- **Actual Observed Behavior / Error:** All six `postDeploy` invocations are sent again every time. There is no record of which steps already ran.
- **Root Cause (if known):** `postDeploy` is a plain list of invocations, `postDeployRead` runs after it and cannot gate it.
- **Impact:** Every wired method has to be idempotent on the contract side. The old `register_market` set a market to enabled on every call, so a rewire after an incident would have enabled a disabled market again. The old `configure_domains` was one-shot and could not live in `postDeploy` at all.
- **Workaround / Resolution:** `register_market` is now a no-op for a known market (`enable_market` is separate), and `init_domains` returns the existing value when called again. Both are covered by contract tests.
- **Suggestion for Caatinga Maintainers:** An optional `skipIf` read per step, or a `once: true` flag recorded in `caatinga.artifacts.json`.

### [FL-011] `${contracts.*}` needs escaping in `args` but not in `expect.value`
- **Milestone / Phase:** Redeploy with all setup inside `ctg wire` (2026-12-02)
- **Command Executed:** `ctg wire` with `postDeployRead` entries such as `expect: { matcher: "contains", value: "${contracts.creditController.contractId}" }`
- **Expected Behavior:** The same template rules everywhere in the config.
- **Actual Observed Behavior / Error:** In `args` a `C...` ID must be written as `"\${...}"` (`postDeploy`) or `"\\${...}"` (`postDeployRead`, `smoke.reads`), see FL-005. In `expect.value` the plain `"${...}"` works. A wrong value there fails with `CAATINGA_POST_DEPLOY_VERIFY_FAILED`, so the template is resolved.
- **Impact:** Three escaping levels in one file. Easy to get wrong when copying an entry from one section to another.
- **Workaround / Resolution:** Follow the level per section and keep a negative test (wrong expected contract) in the evidence.
- **Suggestion for Caatinga Maintainers:** Resolve `${contracts.*}` to a typed address before alias resolution, so no escaping is needed.

### [FL-012] A literal `C...` address in `postDeploy.args` is read as an identity alias
- **Milestone / Phase:** V3 deployment, `ctg wire` with `creditControllerV3.register_market(market, asset)` (2026-12-03)
- **Command Executed:** `ctg wire --network testnet --source zekcap-admin` with `args: { market: "\${contracts.marketV3Usdc.contractId}", asset: "CBSYP5KJ..." }`
- **Expected Behavior:** A Stellar Asset Contract ID typed as a literal is passed as an `Address`.
- **Actual Observed Behavior / Error:** `CAATINGA_ADDRESS_ALIAS_UNRESOLVED: Method arg "asset" looks like a CLI identity alias`. The hint says it expects a `G...` address. The same literal in `deployArgs` works.
- **Impact:** The wire run stops after the steps before it, so a rerun replays them (FL-010).
- **Workaround / Resolution:** Prefix the literal with a backslash (`"\\" + sacId` in TypeScript), the same escape FL-005 uses for templated IDs. The CLI then parses it as an address.
- **Suggestion for Caatinga Maintainers:** Treat any valid `C...` strkey as an address before alias lookup.
