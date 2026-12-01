# ZekCap — Measured Performance & Resource Benchmarks

> Proving times and Testnet transactions were measured on `2026-12-01`, from `scripts/benchmark.ts`, `deployments/testnet/manifest.json`, and `deployments/testnet/demo-evidence.json` ([benchmarks/latest.json](../benchmarks/latest.json)). No simulated estimates or extrapolated figures are included.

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
- **Non-Linear R1CS Constraints (`--O2`):** `9,351`
- **Public Inputs (`nPublic`):** `11`
- **Artifact Sizes:**
  - `credit_authorization.r1cs`: `4,968,304` bytes (`4.74 MiB`)
  - `credit_authorization.wasm`: `3,641,734` bytes (`3.47 MiB`)
  - `credit_authorization_final.zkey`: `7,625,093` bytes (`7.27 MiB`)
  - `verification_key.json`: `5,110` bytes (`4.99 KiB`)

### Single-Thread Proving Timings (`snarkjs 0.7.6`, `{ singleThread: true }`)
- **Warmup Run (includes WASM/ZKEY parse):** `2,755 ms`
- **5 Measured Subsequent Runs:** `[1808, 1809, 1853, 1947, 1930] ms`
  - **Min:** `1,808 ms`
  - **Median (`p50`):** `1,853 ms`
  - **95th Percentile (`p95`):** `1,947 ms`

> **Correction:** earlier revisions listed `p50 = 467 ms` as single-thread. `singleThread` was passed in the wrong `fullProve` argument at that time, so snarkjs ran multi-threaded. `provingTimeMs` in `deployments/testnet/market-c-evidence.json` predates the fix and is multi-threaded too.

---

## 3. Compiled Soroban Contract Binary Sizes (`wasm32v1-none`)

| Contract | Binary (`target/wasm32v1-none/release/*.wasm`) | Size (Bytes) |
|---|---|---|
| `zk-verifier` | `zk_verifier.wasm` | `6,457 B` |
| `credential-registry` | `credential_registry.wasm` | `9,055 B` |
| `credit-controller` | `credit_controller.wasm` | `16,870 B` |
| `lending-market` | `lending_market.wasm` | `19,700 B` |
| `policy-registry` | `policy_registry.wasm` | `90,133 B` |

---

## 4. Measured Soroban Host & Live Testnet Execution Costs

### Local Soroban Host Test Budget (`env.cost_estimate().budget()`)
- **`zkVerifier.verify` (Groth16 BN254 + 11 public signals):** `29,321,931` CPU instructions, `311,985` bytes memory
- **Full Cross-Contract `lending_market.borrow` (`Market A` + `CreditController` + `CredentialRegistry` + `PolicyRegistry` + `ZkVerifier` + `SAC`):** `31,080,103` CPU instructions, `909,529` bytes memory

### Live Stellar Testnet Transactions (`Protocol 30`)

| Operation | Ledger | CPU Insns | Disk Read / Write | Min Resource Fee (Stroops) | Tx Hash |
|---|---|---|---|---|---|
| `lending-market.borrow` (`3,000 ZUSD`, Market A) | `6023233` | `37,222,326` | `116 B` / `2,680 B` | `5,262,627` | [`12ccdb6b`](https://stellar.expert/explorer/testnet/tx/12ccdb6b6623136a0637ea8936c9ae1ffe8237434a320ecbaf322e1deaece30e) |
| `lending-market.borrow` (`2,500 ZUSD`, Market B) | `6023234` | `37,243,420` | `116 B` / `2,680 B` | `5,262,634` | [`5e09981f`](https://stellar.expert/explorer/testnet/tx/5e09981fd874f85a22373b13335a20d8a7500bc81eb89ada083a968be7faa2ad) |
| `zkVerifier.verify` (valid proof on-chain) | `6023236` | `31,345,043` | `0 B` / `0 B` | `17,276` | [`5e44421b`](https://stellar.expert/explorer/testnet/tx/5e44421b38f6bc7506f30957518d64b079e5737d294e87b4b35dde265b8bfbc9) |
| `zkVerifier.verify` (tampered signal `false` on-chain) | `6023237` | `31,345,043` | `0 B` / `0 B` | `17,276` | [`31b3ff01`](https://stellar.expert/explorer/testnet/tx/31b3ff01890e7ddbd543e1b76837d228ee134212e0dff44238b9b1287438d82c) |
| `lending-market.repay` (`3,000 ZUSD`, Market A) | `6023238` | `2,653,670` | `116 B` / `2,320 B` | `24,265` | [`614e443f`](https://stellar.expert/explorer/testnet/tx/614e443f8fe04344bb17d22f6ecb40dddfc289fabf5ead6246f5cf0c9dff6448) |
| `lending-market.borrow` (`5,000 ZUSD`, Market B) | `6023240` | `37,243,312` | `116 B` / `2,680 B` | `5,262,633` | [`323c15f7`](https://stellar.expert/explorer/testnet/tx/323c15f796647508261fa7ca3a6c8704f1560334531a002e7a37423e2cf8fc1f) |
| `policyRegistry.activate_policy` (Market B V2) | `6023242` | `1,277,748` | `0 B` / `1,316 B` | `14,187` | [`8d42d558`](https://stellar.expert/explorer/testnet/tx/8d42d5586d99f83155cc88a2ba207818b45ef8b1e570941c31f70f808ef9e605) |
| End-to-End Clean-Room `deploy.ts` (6 contracts + wire + smoke + bindings) | — | — | — | — | `91,852 ms` (`~91.9s`) |
