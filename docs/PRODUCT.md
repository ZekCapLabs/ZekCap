# ZekCap — Product Specification

> **Protocol:** Privacy-Preserving Zero-Knowledge Credit Passport & Shared Global Exposure Controller  
> **Network:** Stellar Soroban (Protocol 30 Testnet)  
> **Bounty Tracks:** Track A (*Multi-Contract & Composable DeFi*) + Track B (*Zero-Knowledge & Privacy*)

---

## 1. Problem Statement

DeFi lending markets face two coupled failures when serving under-collateralized or risk-tiered borrowers:

1. **Financial Privacy Leakage:** Putting raw underwriting inputs (annual income, monthly debt obligations, liquid asset holdings, institutional attestation envelopes) on-chain permanently exposes sensitive borrower financials to competitors, MEV extractors, and public scrapers.
2. **Cross-Market Split-Borrow Sybils:** If multiple independent lending pools accept off-chain eligibility credentials or isolated ZK proofs independently, a single borrower can present valid credentials across Market A, Market B, ..., Market N simultaneously and borrow \(N \times \text{allowance}\), exceeding system-wide underwriting limits without triggering any single market's cap.

---

## 2. The ZekCap Solution

ZekCap separates **private underwriting eligibility** (verified in zero knowledge over BN254 Groth16) from **shared cross-market credit accounting** (enforced atomically on Soroban):

1. **Client-Owned Secret Commitment:** The borrower creates a CSPRNG `subject_secret` locally in their browser/CLI (`sdk/prover` / `apps/issuer`), computes `secret_commitment = Poseidon2(1, subject_secret)`, and sends **only** `secret_commitment` to the synthetic issuer. `subject_secret` never leaves the borrower.
2. **Zero-Knowledge Credit Proof (`CreditAuthorizationV1`):** When borrowing on any participating pool, the borrower proves in zero knowledge inside the browser (Web Worker) that:
   - They own `subject_secret` committed inside a leaf in the active Issuer Merkle tree (`depth = 16`).
   - Their hidden `income`, `monthly_debt`, and `assets` satisfy the target market's active on-chain `policy_hash` (`min_income`, `max_dti_bps`, `min_assets`, fixed point without 64-bit wraparound).
   - Their credential is unexpired (`epoch <= expiry_epoch`).
   - Their pseudonymous `credit_id` and per-borrow `nullifier` are deterministically bound to the immutable `CreditController` domain (`proof_domain = Poseidon3(13, 1, credit_domain)`), target market address, borrower address, borrow amount, policy hash, nonce, and day epoch.
3. **Composable Shared Exposure Controller (`CreditController`):** Every participating `LendingMarket` delegates underwriting authorization atomically to `CreditController.authorize_and_reserve`. Before releasing liquidity, `CreditController`:
   - Checks canonical BN254 `Fr` bounds (`< r`) on all 12 public signals (`n` vs `n + r` anti-malleability) and ADR 0003 `owner` / linked-wallet authorization.
   - Verifies Merkle root status against `CredentialRegistry` (`Active`, within epoch window).
   - Verifies `policy_hash` matches the market's active immutable policy in `PolicyRegistry`.
   - Verifies the Groth16 proof via `ZkVerifier`.
   - Consumes the single-use `nullifier` and checks **`global_exposure[credit_id] + amount <= allowance`**, reserving the exposure across **all** markets simultaneously.

---

## 3. Core User Flows

| Persona | Primary Flows | Surfaces |
|---|---|---|
| **Borrower** | Mint/import local ZK Credit Passport, run eligibility & DTI checks locally, generate client-side Groth16 proof (Web Worker), deposit ZUSD collateral & borrow across multiple markets up to shared allowance, monitor shared exposure bar, repay active loans | `/passport`, `/borrow`, `/portfolio`, `/proof` |
| **Liquidity Provider (LP)** | Inspect live market utilization, APR, collateral ratio, active loans, and reserve safety; deposit `ZUSD` SAC into pools and redeem LP shares against NAV (`available_liquidity + outstanding_principal`) | `/markets`, `/markets/[id]` |
| **Protocol Judge / Security Reviewer** | Inspect Caatinga multi-contract dependency graph & live on-chain wiring (`ctg status`), inspect Security Lab invalid-proof / replay / shared-cap demonstrations (clearly badging simulated vs signed on-chain runs), trace every Soroban tx & contract ID dynamically from `deployments/manifest.json` | `/security-lab`, `/protocol` |

---

## 4. Non-Goals & Scope Boundaries (V1 Testnet)

- **Single Settlement & Collateral Asset (`ZUSD` SAC, 7 decimals):** Eliminates external price oracle trust assumptions during V1 hackathon delivery (`collateral >= principal + interest` ensures full solvency).
- **Synthetic Testnet Issuer:** Off-chain attributes (`income`, `monthly_debt`, `assets`, `allowance`) are synthetic hackathon demo fixtures issued by `apps/issuer`, not production bank/KYC feeds.
- **Public Pseudonymous Accounting:** Hidden attributes (`income`, `monthly_debt`, `assets`) never touch chain; borrowed amounts, pool identities, and pseudonymous `credit_id` exposure remain transparent on the Soroban ledger so LPs and the controller can audit solvency.
