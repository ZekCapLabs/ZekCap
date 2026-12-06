# ZekCap — Zero-Knowledge Circuit Specification (`CreditAuthorizationV1`)

---

## 1. Circuit Identity & Build Summary

- **Circuit Template:** `CreditAuthorizationV1(depth)` with `depth = 16` (`65,536` leaves)
- **Source Entry:** [circuits/credit_authorization.circom](../circuits/credit_authorization.circom)
- **Modular Components:**
  - [circuits/components/encoding.circom](../circuits/components/encoding.circom)
  - [circuits/components/credential.circom](../circuits/components/credential.circom)
  - [circuits/components/merkle.circom](../circuits/components/merkle.circom)
  - [circuits/components/eligibility.circom](../circuits/components/eligibility.circom)
  - [circuits/components/nullifier.circom](../circuits/components/nullifier.circom)
- **Compiler & Curve:** `circom 2.2.3 -p bn128 --O2`, Groth16 (`snarkjs 0.7.6`)
- **Compiled Metrics:**
  - Non-linear R1CS constraints: `9,387`
  - Linear R1CS constraints: `0`
  - Wires: `9,394`
  - Public inputs (`nPublic`): `12`
  - Embedded On-Chain VK Hash (`verification_key.json` SHA-256): `8f4dc23a95389e5d7746ab8f5d7f2fb91d7198fb68c4c05f4489769afa316d3e`

---

## 2. Public Signal Ordering (`[0..11]`)

Every component — Circom (`public [...]`), TypeScript (`sdk/credentials/codec.ts`), Rust (`PublicSignals` in `crates/protocol-types`), and Soroban (`zk-verifier` / `credit-controller`) — locks the **exact 12-element public signal layout**:

| Index | Signal Name | Meaning | Soroban Rust Field Type |
|---|---|---|---|
| `0` | `root` | Issuer depth-16 Merkle root | `BytesN<32>` |
| `1` | `credit_id` | Pseudonymous credit identifier `Poseidon3(5, subject_secret, credit_domain)` | `BytesN<32>` |
| `2` | `allowance` | Global cross-market borrowing limit (7-decimal stroops) | `i128` (serialized BE `Fr` 32B) |
| `3` | `policy_hash` | 2-layer Poseidon hash of target market's active `PolicyTerms` + `market_binding` + `version` | `BytesN<32>` |
| `4` | `amount` | Requested borrow principal (7-decimal stroops) | `i128` (serialized BE `Fr` 32B) |
| `5` | `market_binding` | `SHA-256(ScVal::Address(market).to_xdr()) mod r` | `BytesN<32>` |
| `6` | `borrower_binding` | `SHA-256(ScVal::Address(borrower).to_xdr()) mod r` | `BytesN<32>` |
| `7` | `nonce` | Prover-chosen non-zero per-borrow nonce | `BytesN<32>` |
| `8` | `nullifier` | Replay-prevention tag binding `subject_secret`, `domain`, market, borrower, amount, policy, nonce, epoch | `BytesN<32>` |
| `9` | `epoch` | UTC day index (`floor(ledger_timestamp / 86400)`) | `u64` (serialized BE `Fr` 32B) |
| `10` | `domain` | `proof_domain = Poseidon3(13, 1, credit_domain)` pinned on-chain | `BytesN<32>` |
| `11` | `owner` | Main wallet binding (`address_binding(main_wallet)` or `0` for public demo, ADR 0003) | `BytesN<32>` |

---

## 3. Private Witness Inputs (Never Leave Client)

- **Identity & Membership:** `subject_secret`, `salt`, `path_elements[16]`, `path_indices[16]`
- **Financial Attributes:** `income`, `monthly_debt`, `assets`, `expiry_epoch`
- **Underwriting & Domain Inputs:** `credit_domain`, `policy_version`, `min_income`, `max_dti_bps`, `min_assets`, `collateral_bps`, `apr_bps`, `duration_seconds`, `max_principal`

---

## 4. Constraint Guarantees

1. **Domain Separation (`domain` pin):** Enforces `domain === Poseidon3(13, 1, credit_domain)` (`TAG_PROOF_DOMAIN = 13`, circuit version `1`). A prover cannot pass an arbitrary private `credit_domain` to mint a Sybil `credit_id` because `domain` (`public[10]`) must equal the single immutable value configured in `CreditController`.
2. **Borrower Commitment Membership:** Recomputes `secret_commitment = Poseidon2(1, subject_secret)`, recomputes `leaf` via the 2-layer Poseidon leaf cascade (`TAG_LEAF_1 = 2`, `TAG_LEAF_2 = 3`, `TAG_LEAF_FINAL = 4`), and walks the 16-level binary Merkle path with explicit bit checks (`b * (1 - b) === 0`) to equal `root`.
3. **Policy Integrity:** Recomputes `policy_hash` via the 2-layer Poseidon policy cascade (`TAG_POLICY_1 = 9`, `TAG_POLICY_2 = 10`, `TAG_POLICY_3 = 11`, `TAG_POLICY_FINAL = 12`) binding `market_binding`, `policy_version`, and all 7 numeric policy terms.
4. **Overflow-Safe Eligibility & Range Checks (`Num2Bits`):**
   - Range-checks every financial value (`income`, `monthly_debt`, `assets`, `allowance`, `amount`, `min_income`, `min_assets`, `max_principal`, `epoch`, `expiry_epoch`, `duration_seconds`) into bounded unsigned bits (`Num2Bits(64)` / `Num2Bits(16)`), preventing BN254 modular wraparound (`r - 1`).
   - Enforces `amount > 0`, `amount <= max_principal`, `amount <= allowance`, `income >= min_income`, `assets >= min_assets`, `epoch <= expiry_epoch`.
   - Enforces exact fixed-point DTI check **`monthly_debt * 10000 <= income * max_dti_bps`** using **`Num2Bits(80)` + `LessEqThan(81)`** (`max ~ 2^64 * 10000 < 2^78`), eliminating 64-bit multiplication overflow bugs (`circom/issues/130`).
5. **Non-Zero Nonce & Deterministic Nullifier:** Enforces `nonce != 0` via `IsZero()` constraint and recomputes `credit_id` + 2-layer nullifier (`TAG_NULL_1 = 6`, `TAG_NULL_2 = 7`, `TAG_NULL_FINAL = 8`).
6. **Non-Linear Constraint Discipline:** All `circomlib` arity-2 Poseidon hashes run with width `<= 5` matching `soroban-poseidon`.

---

## 5. Circuit Artifacts & Reproducible Verification

| Artifact | File Size | SHA-256 |
|---|---|---|
| `credit_authorization.r1cs` | `5,118,972` bytes | `0faf7bb25997ee90f0cda56f843ee92e5e99344fbab5a7ef3ca6ce735bd0ae30` |
| `credit_authorization.wasm` | `3,642,048` bytes | `fc572e2299d759f0a95d6d7e7538aa76115ae7d751293a694b5b47a4304fc58b` |
| `credit_authorization_final.zkey` | `7,882,233` bytes | `f9e0b8f534b521afb2cceb6406b5aac86994a3e742c0a39977569ac9b608324f` |
| `verification_key.json` | `5,309` bytes | `8f4dc23a95389e5d7746ab8f5d7f2fb91d7198fb68c4c05f4489769afa316d3e` |

Run `npx vitest run circuits/tests/credit_authorization.test.ts` to verify all circuit soundness tests (including single-bit mutations across all `12` signals, `0x00` vs `+1` DTI boundaries, expiry boundaries, Merkle tampering, and wraparound rejection).

---

## 6. `CreditAuthorizationV3` (ADR 0005)

Source: [circuits/credit_authorization_v3.circom](../circuits/credit_authorization_v3.circom). Same stack as V1: Circom 2.2.3, Groth16 over BN254, circomlib Poseidon with at most 5 inputs per call, Merkle depth 16. Values below come from [circuits/artifacts-v3/manifest.json](../circuits/artifacts-v3/manifest.json).

- **Non-linear constraints:** `12,058`
- **Public signals (18, in this order):** `root`, `credit_id`, `owner`, `allowance_usd`, `policy_hash`, `tier_id`, `market_binding`, `borrower_binding`, `principal`, `request_usd`, `prior_risk_usd`, `duration`, `quote_expiry`, `nonce`, `nullifier`, `epoch`, `domain`, `history_version`
- **Private witness:** subject secret, salt, income, monthly debt, liquid and total assets, liabilities, relationship start, issuance and expiry epochs, risk flags, Merkle path, and the tier policy fields that hash to `policy_hash`

The circuit checks the eligibility fields bound into `policy_hash`: minimum income, debt-to-income, minimum liquid and net assets, relationship age, required risk flags, risk ratio, ability to repay for haircut tiers, duration bounds, and `request_usd + prior_risk_usd <= allowance_usd`. The per-loan USD cap `max_loan_usd` is hashed into `policy_hash` in-circuit and enforced on-chain in `CreditControllerV3::authorize_and_reserve` (`principal_usd <= max_loan_usd` at fresh oracle prices), alongside live risk at fresh oracle prices, repayment history behind `history_version`, nullifiers, and the active root and policy. See [THREAT_MODEL.md section 5](./THREAT_MODEL.md#5-v3-additions-adr-0005).

> Note on historical V1 manifest metadata: `circuits/artifacts/manifest.json` (`CreditAuthorizationV1`) accurately records `nPublic: 12` and `constraints: 9387`, matching the compiled `.r1cs` and on-chain `zkVerifier.vk_metadata()`, while its `publicSignalNames` array lists only the original 11 pre-`owner` names (`owner` is signal index 11 in [circuits/credit_authorization.circom](../circuits/credit_authorization.circom)). Historical manifest artifacts are preserved untouched.

| Artifact | File size | SHA-256 |
|---|---|---|
| `credit_authorization_v3.r1cs` | `7,483,428` bytes | `9a6660964c2fcbaf8cf8bc87a91c6ec04a2808eb1d77b0b4964766f52f27c6d4` |
| `credit_authorization_v3.wasm` | `3,060,796` bytes | `ed873f40a824571d64b615570419e3d483aa17259829787ab7d709604ddf1275` |
| `credit_authorization_v3_final.zkey` | `11,361,184` bytes | `8aeff91f5b2fc562c6449bd3296569f36e10de8ce760416c29c2c6d8763f7680` |
| `verification_key.json` | `6,491` bytes | `ddd006a7dbbc429f7d3925bc58731cbfcc87f7f3e54aaecf55d0aec3c8d008fb` |

Phase 2 setup: single party (`zekcap-v3-demo-ceremony-2026-12-03`) on `ppot_0080_14.ptau`, `zkey verify` passed. Not a production multi-party ceremony.

Tests: `npx vitest run circuits/tests/credit_authorization_v3.test.ts` (real proofs, every public signal mutated) and `cargo test -p zk-verifier-v3` (each of the 18 signals mutated, swapped proof points, corrupted bytes, `n + r`, wrong signal count).
