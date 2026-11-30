# ZekCap — Zero-Knowledge Circuit Specification (`CreditAuthorizationV1`)

---

## 1. Circuit Identity & Build Summary

- **Circuit Template:** `CreditAuthorizationV1(depth)` with `depth = 16` (`65,536` leaves)
- **Source Entry:** [circuits/credit_authorization.circom](../../circuits/credit_authorization.circom)
- **Modular Components:**
  - [circuits/components/encoding.circom](../../circuits/components/encoding.circom)
  - [circuits/components/credential.circom](../../circuits/components/credential.circom)
  - [circuits/components/merkle.circom](../../circuits/components/merkle.circom)
  - [circuits/components/eligibility.circom](../../circuits/components/eligibility.circom)
  - [circuits/components/nullifier.circom](../../circuits/components/nullifier.circom)
- **Compiler & Curve:** `circom 2.2.3 -p bn128 --O2`, Groth16 (`snarkjs 0.7.6`)
- **Compiled Metrics:**
  - Non-linear R1CS constraints: `9,351`
  - Linear R1CS constraints: `0`
  - Wires: `9,357`
  - Public inputs (`nPublic`): `11`
  - Embedded On-Chain VK Hash (`verification_key.json` SHA-256): `e1c3c52b5e33ec8b94891bca133031049a977cc4520731248e36a5514d66e943`

---

## 2. Public Signal Ordering (`[0..10]`)

Every component — Circom (`public [...]`), TypeScript (`sdk/credentials/codec.ts`), Rust (`PublicSignals` in `crates/protocol-types`), and Soroban (`zk-verifier` / `credit-controller`) — locks the **exact 11-element public signal layout**:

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
| `credit_authorization.r1cs` | `4,968,304` bytes | `7daa630fe6d40e2a346e0706ea9be77052f18ace6157cdbe9bf75dac8f693aa4` |
| `credit_authorization.wasm` | `3,641,734` bytes | `cb6167b8ed657f0d1e216d1455e934669b6bed48b6c746543a229794167e8db9` |
| `credit_authorization_final.zkey` | `7,625,093` bytes | `796cbe2d6c4b492f9883572da170920cf4537728b10e45d80f34d615066529ab` |
| `verification_key.json` | `5,110` bytes | `e1c3c52b5e33ec8b94891bca133031049a977cc4520731248e36a5514d66e943` |

Run `npx vitest run circuits/tests/credit_authorization.test.ts` to verify all `22` circuit soundness tests (including single-bit mutations across all `11` signals, `0x00` vs `+1` DTI boundaries, expiry boundaries, Merkle tampering, and wraparound rejection).
