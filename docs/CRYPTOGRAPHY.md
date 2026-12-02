# ZekCap — Cryptography & Cross-Language Encoding Specification

---

## 1. Elliptic Curve & Field Boundaries (`BN254`)

ZekCap uses **BN254 (`bn128`)** Groth16 proofs (`circomlibjs` + `snarkjs` + Soroban Protocol 30 CAP-0074/0075/0080 BN254 host functions & `soroban-poseidon 28.0.0`):

- **Base Field Prime $F_p$** (G1 / G2 curve coordinates `pi_a`, `pi_b`, `pi_c`):  
  `21888242871839275222246405745257275088696311157297823662689037894645226208583`
- **Scalar Field Order $F_r$** (all R1CS witnesses, Poseidon field elements, and 12 public signals):  
  `21888242871839275222246405745257275088548364400416034343698204186575808495617`

### Critical Distinction: $F_p$ vs $F_r$ and $n$ vs $n + r$
1. **Curve Coordinates vs Public Signals:** Some valid BN254 G1/G2 point coordinates lie in $[F_r, F_p)$. Codecs **must not** reject $F_p$ proof coordinates with $F_r$ bounds — `hex32FromBaseField` validates `< BN254_FP`, while `assertCanonicalScalar` and Soroban `is_canonical_bn254_fr` validate `< BN254_FR_MODULUS_BE` strictly for public scalars.
2. **Non-Canonical `n + r` Rejection:** Soroban `Bn254Fr::from_bytes` reduces 32-byte inputs modulo $r$ silently (`soroban-examples` PR #396). Both `zk-verifier` (`verify_embedded_proof`) and `credit-controller` (`PublicSignals::validate_canonical`) check exact big-endian `< BN254_FR_MODULUS_BE` **before** host conversion or nullifier storage.
3. **BN254 G2 Point Wire Order:**
   - G1 (`64` bytes): `be32(X) || be32(Y)`
   - G2 (`128` bytes, $F_{p^2}$ imaginary limb first): `be32(X[1]) || be32(X[0]) || be32(Y[1]) || be32(Y[0])`

---

## 2. Domain Separation Tags & 2-Layer Poseidon (`T <= 6`)

`soroban-poseidon 28.0.0` mirrors `circomlib` Poseidon constants **up to 5 inputs (`T = 6`)**. Every hash in ZekCap respects arity `<= 5` via structured 2-layer cascades with explicit domain tags:

| Tag Constant | Integer Value | Formula |
|---|---|---|
| `TAG_SECRET` | `1` | `secret_commitment = Poseidon2(1, subject_secret)` |
| `TAG_LEAF_1` | `2` | `left = Poseidon5(2, secret_commitment, salt, income, monthly_debt)` |
| `TAG_LEAF_2` | `3` | `right = Poseidon5(3, assets, allowance, expiry_epoch, schema_version)` |
| `TAG_LEAF_FINAL` | `4` | `leaf = Poseidon4(4, left, right, owner)` |
| `TAG_CREDIT` | `5` | `credit_id = Poseidon3(5, subject_secret, credit_domain)` |
| `TAG_NULL_1` | `6` | `null_l = Poseidon5(6, subject_secret, domain, market_binding, nonce)` |
| `TAG_NULL_2` | `7` | `null_r = Poseidon5(7, borrower_binding, amount, policy_hash, epoch)` |
| `TAG_NULL_FINAL` | `8` | `nullifier = Poseidon3(8, null_l, null_r)` |
| `TAG_POLICY_1` | `9` | `pA = Poseidon4(9, market_binding, version, min_income)` |
| `TAG_POLICY_2` | `10` | `pB = Poseidon5(10, max_dti_bps, min_assets, collateral_bps, apr_bps)` |
| `TAG_POLICY_3` | `11` | `pC = Poseidon3(11, duration_seconds, max_principal)` |
| `TAG_POLICY_FINAL` | `12` | `policy_hash = Poseidon4(12, pA, pB, pC)` |
| `TAG_PROOF_DOMAIN` | `13` | `proof_domain = Poseidon3(13, circuit_version_num, credit_domain)` |

---

## 3. Canonical XDR Address & Network Bindings

Addresses (`G...` accounts and `C...` contracts) are encoded using their canonical **`ScVal::Address` XDR bytes** (never mutable ASCII/StrKey assumptions), mapped cleanly into $F_r$:

- `address_binding(addr) = SHA-256(b"ZEKCAP:ADDR:V1:" || ScVal::Address(addr).to_xdr()) mod r`
- `credit_domain(passphrase, controller) = SHA-256(b"ZEKCAP:CREDIT:V1:" || passphrase || b":" || ScVal::Address(controller).to_xdr()) mod r`
- `empty_leaf = SHA-256(b"ZEKCAP:EMPTY_LEAF_V1") mod r`
- Reduction `sha256_to_fr`: computes 256-bit `SHA-256` digest as big-endian unsigned integer modulo `BN254_R` (ensuring `<= 2^-128` statistical bias? Actually `2^256 mod r`: note $r \approx 2^{253.8}$, well-defined deterministic hash-to-field domain projection used identically across TypeScript and Soroban Rust).

All 3 languages (**Circom**, **TypeScript**, and **Rust**) are locked by `tests/encoding/golden-vectors.json` verified on both `vitest` (`golden-vectors`) and `cargo test` (`crates/zekcap-sdk/tests/golden_vectors.rs`).
