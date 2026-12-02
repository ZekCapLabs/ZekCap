# ZekCap — Live Demo & Hackathon Video Script (`<= 3:00`)

> Covers both **Track A (Multi-Contract & Composable DeFi)** and **Track B (Zero-Knowledge & Privacy)** in a single tight 2 minute 50 second end-to-end walkthrough on Stellar Testnet.

---

## Live Testnet Reference State (Recorded Evidence)

- **Network:** Stellar Testnet (`Protocol 30`, `"Test SDF Network ; September 2015"`)
- **ZUSD SAC (`7` decimals):** `CAJ4FL2URH2AUFGJZPBV375HPOHLN57NFEKOLRMFQCWCAOWGXTCLA5CR`
- **Deployed Contracts (`caatinga.artifacts.json`):**
  - `credentialRegistry`: `CBIJFC2OUHROI332RORBDQ2252KKFBMRDDXYYSAYZMEZCFOZFRAAWWK7`
  - `policyRegistry`: `CCB76F77FBCSFQTMA5D4V4MEUTGLEGRTV25FOLU73DREYRV7NEQ66E2L`
  - `zkVerifier`: `CALI4THYYDRIXJIPJCW4W23H6HHG6P3SYS524MBQS6JE3JWEHYW4GZOG`
  - `creditController`: `CDZY6YEHSBJVRZIM4BB3K45BMX25VLGQNCXMUSHBXIVP5VMZ7YENR34O`
  - `marketA`: `CDXYPNKPPSTDBWJWW42QF7KMP2G7Q6TNYZTXZJOVSCHW7D3WJ6I5KAP2`
  - `marketB`: `CB53PI6HUZELVQ2ZHFDCLJZDWEVDVZ6PZCUQN4N2B735FIN4ZPAYVOYH`

---

## Time-Coded Recording Script (`0:00` — `2:50`)

### `0:00 – 0:25` | Problem Statement & Architecture (`/`)
- **Screen:** Open `/` on local ZekCap web app (`http://localhost:3000`). Show live Testnet Market A (`5% APR / 130% Collat / <= 20% DTI`) and Market B (`8% APR / 150% Collat / <= 35% DTI`), plus active Issuer root and Verifier VK hash.
- **Narration:** "DeFi lending protocols face two opposite bugs: putting income and debt on-chain leaks borrower privacy, while verifying separate ZK credentials per pool lets borrowers Sybil-borrow up to `N * allowance`. ZekCap solves both using BN254 Groth16 proofs verified natively on Soroban Protocol 30 and orchestrated cleanly across six contracts via Caatinga."

### `0:25 – 0:50` | Track A: Caatinga Multi-Contract Orchestration (`/protocol` + Terminal)
- **Screen:** Split to terminal running `ctg status --network testnet --strict`, showing all 6 contracts `✓` deployed and `fresh` bindings with `dependsOn` topology (`creditController -> credentialRegistry, policyRegistry, zkVerifier`, `marketA/B -> creditController, policyRegistry`), then switch to `/protocol` showing `caatinga.config.ts` contract wiring and `creditDomain` / `proofDomain` parity.
- **Narration:** "No contract IDs were manually copy-pasted. `caatinga.config.ts` resolves constructors, runs `ctg wire` hooks, and generates typed bindings across `Market A`, `Market B`, `CreditController`, `CredentialRegistry`, `PolicyRegistry`, and `ZkVerifier`."

### `0:50 – 1:25` | Track B: Client-Side ZK Passport & Browser Proving (`/passport` + `/proof`)
- **Screen:** Show `/passport` (`Income 8,000 / Debt 960 / DTI 12% / Global Allowance 10,000 ZUSD`) and click into `/proof` -> run **Sample Proof in Browser Worker**. Show SHA-256 WASM/ZKEY verification matching on-chain `vk_metadata()` and Web Worker proof output in about two seconds (`11` canonical BN254 `Fr` signals).
- **Narration:** "Our custom `CreditAuthorizationV1` Circom circuit (`9,351` constraints) runs inside a single-thread Web Worker. Raw income, debt, assets, and the borrower's `subject_secret` never leave the browser."

### `1:25 – 2:10` | Shared Cross-Market Allowance, Borrow, Repay & Cap Rejection (`/borrow`, `/portfolio`, Testnet Evidence)
- **Screen:** Show `/borrow` & `/portfolio` alongside live Testnet demo output (`scripts/demo.ts`):
  1. **Borrow `3,000 ZUSD` on Market A** (`tx: c59c2208...`, Ledger `6035285`) -> shared exposure = `3,000`.
  2. **Borrow `2,500 ZUSD` on Market B** (`tx: be6ec75c...`, Ledger `6035286`) -> shared exposure = `5,500`.
  3. **Valid `5,000 ZUSD` proof** accepted by `ZkVerifier` (`tx: ca6e404d...`) yet **blocked** by `CreditController` (`5,500 + 5,000 > 10,000`, `AllowanceExceeded #11`).
  4. **Repay `3,000 ZUSD` on Market A** (`tx: bc7d5df0...`) -> exposure drops to `2,500`; fresh **`5,000 ZUSD` on Market B** now succeeds (`tx: e14d6c84...`, exposure = `7,500`).

### `2:10 – 2:50` | Invalid Proof Rejection, Malleability & Policy Upgrade (`/security-lab`)
- **Screen:** Open `/security-lab`, trigger live **Corrupted Proof Attack** and **BN254 `n + r` Malleability Probe** (showing `RPC SIMULATION ONLY` vs `SIGNED TESTNET TX` badges), point to recorded ON-CHAIN `verify == false` (`tx: db3fa771...`, Ledger `6035289`) and Policy V1 -> V2 upgrade (`tx: 6b533567...`) where stale V1 borrows fail while active V1 loans repay safely.
- **Narration:** "Both invalid Groth16 pairings and non-canonical `n + r` Soroban modulus attacks fail cleanly on-chain, replay nullifiers lock double-spends, and versioned policies let pools upgrade without breaking active borrowers."

---

## Reproducible Demo Commands

```powershell
npx tsx scripts/seed.ts
npx tsx scripts/demo.ts
npm --prefix apps/web run start
```
