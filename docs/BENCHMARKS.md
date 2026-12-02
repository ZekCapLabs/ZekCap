# ZekCap — Measured Performance & Resource Benchmarks

> Proving times and Testnet transactions were measured on `2026-12-02`, from `scripts/benchmark.ts`, `deployments/testnet/manifest.json`, and `deployments/testnet/demo-evidence.json` ([benchmarks/latest.json](../benchmarks/latest.json)). No simulated estimates or extrapolated figures are included.

---

## 1. Test Hardware & Runtime Environment

| Parameter | Measured Value |
|---|---|
| Host CPU | `AMD Ryzen 5 7500F 6-Core Processor` (`12` logical threads) |
| Host RAM / OS | `16 GB` / `win32 x64` |
| Node.js | `v22.13.1` |
| Rust Compiler | `rustc 1.98.0 (88d9e12ae 2026-08-18)` (`wasm32v1-none`) |
| Stellar CLI / Network | `stellar 30.0.1`, Testnet `Protocol 30` |

---

## 2. Circuit Compilation & Proving Latency (`CreditAuthorizationV1`)

- **Merkle Depth:** `16` (`65,536` leaves)
- **Non-Linear R1CS Constraints (`--O2`):** `9,387`
- **Public Inputs (`nPublic`):** `12`
- **Artifact Sizes:**
  - `credit_authorization.r1cs`: `5,118,972` bytes (`4.88 MiB`)
  - `credit_authorization.wasm`: `3,642,048` bytes (`3.47 MiB`)
  - `credit_authorization_final.zkey`: `7,882,233` bytes (`7.52 MiB`)
  - `verification_key.json`: `5,309` bytes (`5.18 KiB`)

### Single-Thread Proving Timings (`snarkjs 0.7.6`, `{ singleThread: true }`)
- **Warmup Run (includes WASM/ZKEY parse):** `2,546 ms`
- **5 Measured Subsequent Runs:** `[1921, 1937, 1951, 1868, 1980] ms`
  - **Min:** `1,868 ms`
  - **Median (`p50`):** `1,937 ms`
  - **95th Percentile (`p95`):** `1,980 ms`

> **Correction:** earlier revisions listed `p50 = 467 ms` as single-thread. `singleThread` was passed in the wrong `fullProve` argument at that time, so snarkjs ran multi-threaded. `provingTimeMs` in `deployments/testnet/market-c-evidence.json` records `2,807 ms` single-thread warm run.

---

## 3. Compiled Soroban Contract Binary Sizes (`wasm32v1-none`)

| Contract | Binary (`target/wasm32v1-none/release/*.wasm`) | Size (Bytes) |
|---|---|---|
| `zk-verifier` | `zk_verifier.wasm` | `5,829 B` |
| `credential-registry` | `credential_registry.wasm` | `9,163 B` |
| `lending-market` | `lending_market.wasm` | `21,836 B` |
| `credit-controller` | `credit_controller.wasm` | `42,775 B` |
| `policy-registry` | `policy_registry.wasm` | `90,258 B` |

`credit_controller.wasm` grew from `16,870 B` to enforce on-chain domain derivation (`init_domains`), `CanonicalAllowance` consistency, and ADR 0003 `link_wallet` / `unlink_wallet` ownership verification. `lending_market.wasm` grew from `19,918 B` to add the `ClaimableSurplus` pull-pattern fallback on default liquidation.

---

## 4. Measured Soroban Host & Live Testnet Execution Costs

### Local Soroban Host Test Budget (`env.cost_estimate().budget()`)
- **`zkVerifier.verify` (Groth16 BN254 + 12 public signals):** `29,655,256` CPU instructions, `311,689` bytes memory
- **Full Cross-Contract `lending_market.borrow` (`Market A` + `CreditController` + `CredentialRegistry` + `PolicyRegistry` + `ZkVerifier` + `SAC`):** `31,427,849` CPU instructions, `910,848` bytes memory

### Live Stellar Testnet Transactions (`Protocol 30`)

| Operation | Ledger | CPU Insns | Disk Read / Write | Min Resource Fee (Stroops) | Tx Hash |
|---|---|---|---|---|---|
| `lending-market.borrow` (`3,000 ZUSD`, Market A) | `6040316` | `37,740,982` | `116 B` / `2,680 B` | `8,063,596` | [`005fff01`](https://stellar.expert/explorer/testnet/tx/005fff01f435019660a734df95fe7468e65396566c8fe7ea251e70e04424a8c2) |
| `lending-market.borrow` (`2,500 ZUSD`, Market B) | `6040318` | `37,773,373` | `116 B` / `2,680 B` | `6,289,969` | [`05b23586`](https://stellar.expert/explorer/testnet/tx/05b235865869fb8814c59b30cf52eed3b0773e09179c3151769100de9f818475) |
| `zkVerifier.verify` (valid proof on-chain) | `6040320` | `31,668,062` | `0 B` / `0 B` | `17,460` | [`039cc281`](https://stellar.expert/explorer/testnet/tx/039cc2816d8e47a84a68daa260485df592db4eeb5eaca3099369ca3068fd5ffd) |
| `zkVerifier.verify` (tampered signal `false` on-chain) | `6040321` | `31,668,062` | `0 B` / `0 B` | `17,460` | [`dbdd7866`](https://stellar.expert/explorer/testnet/tx/dbdd7866778e567ed9f017bcdd7439a2f102e9dc2174c9e0529b82e436bd60e2) |
| `lending-market.repay` (`3,000 ZUSD`, Market A) | `6040322` | `2,821,690` | `116 B` / `2,320 B` | `24,315` | [`1268e2f9`](https://stellar.expert/explorer/testnet/tx/1268e2f9ee13425e63dcbc14291e22d56300faf65a0c9ff094b3470765f42a7f) |
| `lending-market.borrow` (`5,000 ZUSD`, Market B) | `6040324` | `37,796,794` | `116 B` / `2,680 B` | `5,115,428` | [`b134a785`](https://stellar.expert/explorer/testnet/tx/b134a7855ee28ce96fe2bfaa84bcfa21e268c1eba9bd5f989c269fb243870d74) |
| `policyRegistry.activate_policy` (Market B V2) | `6040326` | `1,277,792` | `0 B` / `1,316 B` | `14,187` | [`2838c9a3`](https://stellar.expert/explorer/testnet/tx/2838c9a3fda6a41857c1d7029947afc967e3057cacd7b3ec51f9078c386dd669) |
| End-to-End Clean-Room `deploy.ts` (6 contracts + wire + smoke + bindings) | — | — | — | — | `237,804 ms` (`~237.8s`) |
