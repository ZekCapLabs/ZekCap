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
- **Warmup Run (includes WASM/ZKEY parse):** `2,477 ms`
- **5 Measured Subsequent Runs:** `[1695, 1702, 1701, 1679, 1758] ms`
  - **Min:** `1,679 ms`
  - **Median (`p50`):** `1,701 ms`
  - **95th Percentile (`p95`):** `1,758 ms`

> **Correction:** earlier revisions listed `p50 = 467 ms` as single-thread. `singleThread` was passed in the wrong `fullProve` argument at that time, so snarkjs ran multi-threaded. `provingTimeMs` in `deployments/testnet/market-c-evidence.json` predates the fix and is multi-threaded too.

---

## 3. Compiled Soroban Contract Binary Sizes (`wasm32v1-none`)

| Contract | Binary (`target/wasm32v1-none/release/*.wasm`) | Size (Bytes) |
|---|---|---|
| `zk-verifier` | `zk_verifier.wasm` | `5,657 B` |
| `credential-registry` | `credential_registry.wasm` | `9,055 B` |
| `lending-market` | `lending_market.wasm` | `19,918 B` |
| `credit-controller` | `credit_controller.wasm` | `40,430 B` |
| `policy-registry` | `policy_registry.wasm` | `90,133 B` |

`credit_controller.wasm` grew from `16,870 B` because `init_domains` now derives the domains on-chain with Poseidon.

---

## 4. Measured Soroban Host & Live Testnet Execution Costs

### Local Soroban Host Test Budget (`env.cost_estimate().budget()`)
- **`zkVerifier.verify` (Groth16 BN254 + 11 public signals):** `29,317,993` CPU instructions, `308,766` bytes memory
- **Full Cross-Contract `lending_market.borrow` (`Market A` + `CreditController` + `CredentialRegistry` + `PolicyRegistry` + `ZkVerifier` + `SAC`):** `31,076,165` CPU instructions, `906,310` bytes memory

### Live Stellar Testnet Transactions (`Protocol 30`)

| Operation | Ledger | CPU Insns | Disk Read / Write | Min Resource Fee (Stroops) | Tx Hash |
|---|---|---|---|---|---|
| `lending-market.borrow` (`3,000 ZUSD`, Market A) | `6032673` | `37,247,791` | `116 B` / `2,680 B` | `8,102,049` | [`ced5f2fd`](https://stellar.expert/explorer/testnet/tx/ced5f2fd2d62ec4acfff29b238823d7beb65e6c0f1b2d0b362649a2a6afca3ce) |
| `lending-market.borrow` (`2,500 ZUSD`, Market B) | `6032674` | `37,277,258` | `116 B` / `2,680 B` | `6,319,796` | [`77af26c9`](https://stellar.expert/explorer/testnet/tx/77af26c97dfd1ed2d8b7608dbba5bf04432b6aa6c495fbda6ae49b3ff07e1a9d) |
| `zkVerifier.verify` (valid proof on-chain) | `6032675` | `31,292,450` | `0 B` / `0 B` | `17,260` | [`d1530680`](https://stellar.expert/explorer/testnet/tx/d1530680e957654c94cedc98b20302197df0bdfe6195d3a4e8650f80ffdb7b72) |
| `zkVerifier.verify` (tampered signal `false` on-chain) | `6032676` | `31,292,450` | `0 B` / `0 B` | `17,260` | [`1d61ed77`](https://stellar.expert/explorer/testnet/tx/1d61ed77180a1a3b76fb862c3d8675d0b81958a206f0a944ea5aafe9c7a2cadf) |
| `lending-market.repay` (`3,000 ZUSD`, Market A) | `6032677` | `2,752,436` | `116 B` / `2,320 B` | `24,294` | [`6cb3dab9`](https://stellar.expert/explorer/testnet/tx/6cb3dab9336d5c799a0abc28275305cf5fda24defb302858e011c882a9743d0f) |
| `lending-market.borrow` (`5,000 ZUSD`, Market B) | `6032678` | `37,302,950` | `116 B` / `2,680 B` | `5,132,117` | [`580055b2`](https://stellar.expert/explorer/testnet/tx/580055b2a9e9385e3eee9a1fa2d5d53314d2cd1b9680441303835a5e8191c5cb) |
| `policyRegistry.activate_policy` (Market B V2) | `6032681` | `1,277,748` | `0 B` / `1,316 B` | `14,187` | [`3ad21d36`](https://stellar.expert/explorer/testnet/tx/3ad21d361be31890de229b1c808d01236476179b6ce9385a929062ffefe7b30e) |
| End-to-End Clean-Room `deploy.ts` (6 contracts + wire + smoke + bindings) | — | — | — | — | `190,838 ms` (`~190.8s`) |
