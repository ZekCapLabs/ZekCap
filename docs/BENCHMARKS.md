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
- **Non-Linear R1CS Constraints (`--O2`):** `9,351`
- **Public Inputs (`nPublic`):** `11`
- **Artifact Sizes:**
  - `credit_authorization.r1cs`: `4,968,304` bytes (`4.74 MiB`)
  - `credit_authorization.wasm`: `3,641,734` bytes (`3.47 MiB`)
  - `credit_authorization_final.zkey`: `7,625,093` bytes (`7.27 MiB`)
  - `verification_key.json`: `5,110` bytes (`4.99 KiB`)

### Single-Thread Proving Timings (`snarkjs 0.7.6`, `{ singleThread: true }`)
- **Warmup Run (includes WASM/ZKEY parse):** `3,000 ms`
- **5 Measured Subsequent Runs:** `[2125, 2021, 1909, 1886, 1947] ms`
  - **Min:** `1,886 ms`
  - **Median (`p50`):** `1,947 ms`
  - **95th Percentile (`p95`):** `2,125 ms`

> **Correction:** earlier revisions listed `p50 = 467 ms` as single-thread. `singleThread` was passed in the wrong `fullProve` argument at that time, so snarkjs ran multi-threaded. `provingTimeMs` in `deployments/testnet/market-c-evidence.json` records `2,807 ms` single-thread warm run.

---

## 3. Compiled Soroban Contract Binary Sizes (`wasm32v1-none`)

| Contract | Binary (`target/wasm32v1-none/release/*.wasm`) | Size (Bytes) |
|---|---|---|
| `zk-verifier` | `zk_verifier.wasm` | `5,657 B` |
| `credential-registry` | `credential_registry.wasm` | `9,055 B` |
| `lending-market` | `lending_market.wasm` | `21,508 B` |
| `credit-controller` | `credit_controller.wasm` | `40,975 B` |
| `policy-registry` | `policy_registry.wasm` | `90,150 B` |

`credit_controller.wasm` grew from `16,870 B` because `init_domains` derives domains on-chain with Poseidon and enforces `CanonicalAllowance` consistency. `lending_market.wasm` grew from `19,918 B` to add the `ClaimableSurplus` pull-pattern fallback on default liquidation.

---

## 4. Measured Soroban Host & Live Testnet Execution Costs

### Local Soroban Host Test Budget (`env.cost_estimate().budget()`)
- **`zkVerifier.verify` (Groth16 BN254 + 11 public signals):** `29,317,993` CPU instructions, `308,766` bytes memory
- **Full Cross-Contract `lending_market.borrow` (`Market A` + `CreditController` + `CredentialRegistry` + `PolicyRegistry` + `ZkVerifier` + `SAC`):** `31,087,450` CPU instructions, `907,477` bytes memory

### Live Stellar Testnet Transactions (`Protocol 30`)

| Operation | Ledger | CPU Insns | Disk Read / Write | Min Resource Fee (Stroops) | Tx Hash |
|---|---|---|---|---|---|
| `lending-market.borrow` (`3,000 ZUSD`, Market A) | `6035285` | `37,292,330` | `116 B` / `2,680 B` | `8,113,764` | [`c59c2208`](https://stellar.expert/explorer/testnet/tx/c59c220878fb725c0567489b4e11a9b29baeebee4a96d59440fa40e1c9622993) |
| `lending-market.borrow` (`2,500 ZUSD`, Market B) | `6035286` | `37,336,424` | `116 B` / `2,680 B` | `6,328,927` | [`be6ec75c`](https://stellar.expert/explorer/testnet/tx/be6ec75c588718aff16e7e56cdb61b93f40707854deb4c9ae5d8137f9c6f9852) |
| `zkVerifier.verify` (valid proof on-chain) | `6035288` | `31,292,450` | `0 B` / `0 B` | `17,260` | [`ca6e404d`](https://stellar.expert/explorer/testnet/tx/ca6e404d5cdb458e1acc2825be6075709e992a461f7af784d2abec16d1056d28) |
| `zkVerifier.verify` (tampered signal `false` on-chain) | `6035289` | `31,292,450` | `0 B` / `0 B` | `17,260` | [`db3fa771`](https://stellar.expert/explorer/testnet/tx/db3fa771360fa9ae432fb350a180b2e15ced5568641bbbe1a29efc2ed78eaca6) |
| `lending-market.repay` (`3,000 ZUSD`, Market A) | `6035290` | `2,791,369` | `116 B` / `2,320 B` | `24,306` | [`bc7d5df0`](https://stellar.expert/explorer/testnet/tx/bc7d5df0c45349461e44d472a917b9b1357d19b2136ace499cbed12dc75dab38) |
| `lending-market.borrow` (`5,000 ZUSD`, Market B) | `6035292` | `37,359,954` | `116 B` / `2,680 B` | `5,139,523` | [`e14d6c84`](https://stellar.expert/explorer/testnet/tx/e14d6c84f5b1f843c7b85fb594005c0e675f29596805f2c180a9dbd06619aec5) |
| `policyRegistry.activate_policy` (Market B V2) | `6035294` | `1,277,752` | `0 B` / `1,316 B` | `14,187` | [`6b533567`](https://stellar.expert/explorer/testnet/tx/6b5335670fd4329b3bdb2378fc36cb57e88b41220a26755d1b7d9609e73afdbc) |
| End-to-End Clean-Room `deploy.ts` (6 contracts + wire + smoke + bindings) | — | — | — | — | `211,586 ms` (`~211.6s`) |
