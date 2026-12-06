# ZekCap — Client, Issuer & Prover SDK Reference

---

## 1. Cross-Language Encoding Codec (`sdk/credentials/codec.ts`)

`sdk/credentials/codec.ts` guarantees bit-for-bit scalar & hash parity with `crates/zekcap-sdk/src/encoding.rs` and `circuits/components/encoding.circom`:

- `poseidonHash(inputs)` — BN254 Poseidon matching `circomlibjs` and `soroban-poseidon` (`arity 1..5`).
- `addressBinding(address)` — `SHA-256(b"ZEKCAP:ADDR:V1:" || ScVal::Address(address).to_xdr()) mod r`.
- `computeCreditDomain(networkPassphrase, controllerAddress)` — canonical credit ledger domain separator.
- `proofDomainFromCreditDomain(creditDomain, circuitVersionNum)` — `Poseidon3(13, circuitVersionNum, creditDomain)`.
- `computeSecretCommitment(subjectSecret)` — `Poseidon2(1, subjectSecret)`.
- `computeLeaf(input)` — 2-layer leaf hash combining private attributes, secret commitment, and expiry.
- `computeCreditId(subjectSecret, creditDomain)` — `Poseidon3(5, subjectSecret, creditDomain)`.
- `computeNullifier(input)` — 2-layer replay-prevention nullifier over secret, domain, market, nonce, borrower, amount, policy hash, and epoch.
- `computePolicyHash(terms)` — 2-layer policy digest matching on-chain `PolicyRegistry.compute_policy_hash`.
- `encodeSnarkjsProofToHex(proof)` — encodes G1 `pi_a`/`pi_c` in $F_p$ (`be32(X) || be32(Y)`) and G2 `pi_b` in $F_{p^2}$ (`be32(X[1]) || be32(X[0]) || be32(Y[1]) || be32(Y[0])`).
- `encodePublicSignalsArray(signals)` — validates canonical `< BN254_R` on all `12` V1 signals (`18` in `encodePublicSignalsV3`) before converting to 32-byte big-endian hex.
- `epochFromTimestamp(timestampSeconds)` — authoritative UTC day epoch (`floor(timestampSeconds / 86400)`).

---

## 2. Browser & Node Prover SDK (`sdk/prover/`)

- **`proveCreditAuthorizationV1(request, options)`** (`sdk/prover/witness.ts` / `index.ts`):
  - Computes canonical `marketBinding`, `borrowerBinding`, `creditId`, `proofDomain`, `policyHash`, `nullifier`, and exact 24-input circuit witness.
  - Supports `{ singleThread: true }` for reliable browser Web Worker execution (`apps/web/workers/prover.worker.ts`) without `SharedArrayBuffer` / COOP-COEP requirements.
  - Sets `WITNESS_CALC_OPTIONS` (`sdk/prover/options.ts`), because `circom_runtime` otherwise allocates an unused 2 GiB placeholder memory per witness calculation.
  - Self-verifies generated Groth16 proofs against `verification_key.json` locally before encoding Soroban payloads.

---

## 3. Local Issuer & Sparse Tree (`apps/issuer/src/`)

- **Privacy-Preserving Enrollment Flow (`roster.ts`):**
  1. Borrower runs `createBorrowerCommitmentPayload(subjectRef)` locally (`CSPRNG` `subject_secret`, zero exposure of `subject_secret` to issuer).
  2. Issuer executes `issueOrRenewCredential(rosterPath, issuerAddr, req)` passing only `secretCommitmentHex`, income, debt, assets, allowance, and expiry.
  3. Sparse `16`-level Poseidon Merkle tree (`tree.ts`) updates deterministically with lockfile atomic writes and Sybil duplicate rejection.
  4. Borrower combines signed/published Merkle inclusion proof with local secret via `recombineEnvelopeWithSecret`.

---

## 4. Generated Soroban Bindings (`sdk/bindings/`)

Generated declaratively via `ctg generate --network testnet` (`caatinga.config.ts`) for all 6 Testnet contract instances:
`credentialRegistry`, `policyRegistry`, `zkVerifier`, `creditController`, `marketA`, `marketB`.
