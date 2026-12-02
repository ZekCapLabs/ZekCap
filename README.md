# ZekCap — Privacy-Preserving ZK Credit Passport & Shared Global Exposure Controller

> **Dual-Track Stellar Testnet Hackathon Submission:**  
> - **Track A:** *Multi-Contract & Composable DeFi* (`6` Caatinga-orchestrated contracts across `5` Soroban crates)  
> - **Track B:** *Zero-Knowledge & Privacy* (Original `CreditAuthorizationV1(16)` BN254 Groth16 circuit verified on-chain via Soroban Protocol 30 CAP-0074 pairing + `soroban-poseidon`)

---

Live demo: https://zekcap.79-137-204-191.nip.io. Requirement-by-requirement evidence: [docs/ACCEPTANCE_CRITERIA.md](./docs/ACCEPTANCE_CRITERIA.md).

### Try it in a minute

1. Install [Freighter](https://www.freighter.app/) and switch it to Testnet.
2. Open https://zekcap.79-137-204-191.nip.io/passport and go through the checklist. One button is active at a time: connect, get test XLM, get test ZUSD, use a demo passport.
3. Continue to borrow, press "Prove that I qualify", sign, then repay on the next screen.

Demo passports are public synthetic data, see [ADR 0002](./docs/adr/0002-public-demo-passports.md).

## 1. Overview & Motivation

ZekCap solves the core privacy-vs-solvency trilemma in decentralized lending:

1. **Zero-Knowledge Financial Privacy:** Borrowers keep raw income, monthly debt, liquid assets, and client-owned `subject_secret` private inside their browser/local CLI. Inside an isolated single-thread Web Worker, the `CreditAuthorizationV1(16)` Groth16 circuit (`9,351` R1CS constraints) proves:
   - Merkle membership under an Issuer-published root in `CredentialRegistry`
   - Exact debt-to-income (`DTI`) ratio & asset/income thresholds against the market's active immutable `policy_hash` (with 80-bit range checks preventing 64-bit wraparound)
   - Binding to the canonical `CreditController` `proof_domain`, target market XDR address, borrower address, non-zero nonce, and UTC day epoch
2. **Unified Cross-Market Shared Credit Cap:** Independent `LendingMarket` pools (`Market A` Conservative and `Market B` Flexible) delegate underwriting atomically to a single shared **`CreditController`**, preventing Sybil split-borrows (`3,000` on Market A + `2,500` on Market B succeeds at `5,500`, whereas an additional valid `5,000` proof fails `AllowanceExceeded` under a `10,000` global limit).

---

## 2. Live Stellar Testnet Deployments (`Protocol 30`)

Orchestrated reproducibly via [caatinga.config.ts](./caatinga.config.ts) (`ctg deploy`, `ctg wire`, `ctg generate`, `ctg status --strict`, `ctg smoke`):

| Component | Testnet Contract ID | WASM SHA-256 (Prefix) | Role |
|---|---|---|---|
| `ZUSD` SAC (`7` decimals) | `CAJ4FL2URH2AUFGJZPBV375HPOHLN57NFEKOLRMFQCWCAOWGXTCLA5CR` | Stellar Asset Contract | Settlement & escrow asset |
| `credentialRegistry` | `CABPBU4VNKFAS5W5Y6G2LVC42YOYU7FJWUBBEJQKOYB7N6LLAPROL7UC` | `ce41acbd` | Issuer allowlist, monotonic Merkle roots (`Retired`/`Revoked` locks) |
| `policyRegistry` | `CA4VDAMFCOG7HDQXRB7M7ZFKZ7SGMIVFWUFWSVEPXJPVC24RDK76WW6V` | `0c299286` | Versioned immutable per-market terms & 2-layer Poseidon policy hashes |
| `zkVerifier` | `CBHMMPSJELLZ3CNDPB5DJGO6BL6NII6AE2R4WFUISGFBU6Q4SEKDMJPC` | `f6147716` | BN254 Groth16 pairing verifier (`nPublic = 11`, `< BN254_R` canonical check) |
| `creditController` | `CBSKSFVWD5K6ETPYIFEUEG5K6PJRAG3G65VN6IREB5JTE2LN2MVDFGQG` | `b1a6fd91` | Global shared `credit_id` exposure ledger & nullifier registry |
| `marketA` (`lending-market`) | `CAFLK3PXFNNC6ZWPBRPZCTXE4GFYLWB7GTSCGOMQCA5BNRWUJBC7YUK5` | `d7377b6a` | Conservative Pool (`5.00% APR`, `130% Collat`, `<= 20% DTI`, `90d`) |
| `marketB` (`lending-market`) | `CCF2ZFWFFVSQEIAS2KXERUPGD2GK5V6IYCEX22US4X2B3ZCBUZAQ36DD` | `d7377b6a` | Flexible Pool (`8.00% APR`, `150% Collat`, `<= 35% DTI`, `180d`) |

---

## 3. Architecture & Cross-Contract Call Flow

```mermaid
flowchart LR
  U["Borrower wallet"] -->|borrow, repay| MA["marketA"]
  U -->|borrow, repay| MB["marketB"]
  W["Browser prover"] -->|proof and 11 public signals| U
  MA -->|authorize_and_reserve, release| CC["creditController"]
  MB -->|authorize_and_reserve, release| CC
  MA -->|get_active_policy| PR["policyRegistry"]
  MB -->|get_active_policy| PR
  CC -->|is_active, get_root| CR["credentialRegistry"]
  CC -->|get_active_policy| PR
  CC -->|verify| ZV["zkVerifier"]
  MA -->|transfer| T["ZUSD SAC"]
  MB -->|transfer| T
  I["Issuer CLI"] -->|publish_root| CR
```

Call order and authorization inside one borrow:

```text
Borrower Signature (root SorobanAuthEntry)
  └── LendingMarket.borrow(borrower, amount, max_collateral, max_interest, proof, signals)
        ├── PolicyRegistry.get_active_policy(market)
        ├── CreditController.authorize_and_reserve(market, loan_id, borrower, amount, proof, signals)
        │     ├── [market.require_auth() + borrower.require_auth_for_args(...)]
        │     ├── CredentialRegistry.is_active(root, epoch)
        │     ├── PolicyRegistry.get_active_policy(market)
        │     └── ZkVerifier.verify(proof, pub_signals) [CAP-0074 BN254 Pairing]
        └── SAC.transfer(borrower -> market, collateral)
```

Runtime calls form a **strictly acyclic DAG** with Soroban `Persistent` TTL state management, Checks-Effects-Interactions, and atomic cross-contract rollback on transfer or authorization failures. See [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) and [docs/COMPOSABILITY.md](./docs/COMPOSABILITY.md).

---

### Attacks Rejected by the Network

These are not RPC simulations. `scripts/demo-rejections.ts` reuses the footprint and auth tree of a legitimate borrow, so validators execute the contracts and the transactions end with status `FAILED`. Error codes come from the diagnostic events of each transaction.

| Attack | Contract error | Ledger | Transaction |
|---|---|---|---|
| Valid public signals with Groth16 points A and C swapped | `#5 InvalidProof` | 6023198 | [`3e9bf364`](https://stellar.expert/explorer/testnet/tx/3e9bf364ca463e9309a15d4af0ce780552a780c8a1511dc463e28affed7abfe3) |
| Nullifier replaced with nullifier + r, the same BN254 field element in different bytes | `#6 InvalidEncoding` | 6023200 | [`79a56600`](https://stellar.expert/explorer/testnet/tx/79a566000b3b0a1be191e9224fd589b24a992cf6d869a05a82151bdf083dca24) |
| Another account submits the borrower's valid, unused proof as its own | `#5 InvalidProof` | 6023202 | [`f8751361`](https://stellar.expert/explorer/testnet/tx/f8751361ff587e5f3a304a641b93fff69851ba1f691c0a2a6b87c526b7feef5e) |
| The proof that opened the 3,000 ZUSD loan on Market A is submitted again | `#10 Replay` | 6023206 | [`2e0674b0`](https://stellar.expert/explorer/testnet/tx/2e0674b071ffb294ed1913b072091dc381d51d9c715e277a556adb8fc178467a) |
| Valid 5,000 ZUSD proof on Market B while 3,000 (A) + 2,500 (B) of the 10,000 allowance is in use | `#11 AllowanceExceeded` | 6023210 | [`485bccdd`](https://stellar.expert/explorer/testnet/tx/485bccdd6e0744395feac6bc3eb6c72a16499b3de7aeb671d8affaf0abaf85e1) |
| Valid, unused proof for policy version 3 submitted after version 4 became active | `#9 InactivePolicy` | 6023215 | [`a8eec389`](https://stellar.expert/explorer/testnet/tx/a8eec38937b8ca46ad1b9a1e6268e168552cd77132259c772d2794bb4be8a090) |

Details and state snapshots: [rejection-evidence.json](./deployments/testnet/rejection-evidence.json).

---

## 4. Quickstart & Clean Reproduction

### Prerequisites
- `rustc 1.98.0` (`wasm32v1-none` target), `stellar` CLI `>= 28` (tested on `30.0.1`), `ctg` (`@caatinga/cli@3.14.0`), `circom 2.2.3`, `snarkjs 0.7.6`, `node v22.13.1`. See [docs/TOOLCHAIN.md](./docs/TOOLCHAIN.md).

```powershell
# 1. Install workspace dependencies
#    Note: Canonical Testnet circuit artifacts (circuits/artifacts/* & apps/web/public/artifacts/*)
#    are already committed to match the live Testnet zkVerifier. Only run build-circuit.mjs +
#    gen-vk.mjs if performing a fresh clean deployment (build-circuit.mjs auto-downloads & verifies
#    ppot_0080_14.ptau if missing).
npm ci
node circuits/scripts/build-circuit.mjs --check-ptau

# 2. Run Rust, Circuit, Golden-Vector, Auth-Tree & 10,000-Step Invariant Tests
cargo fmt --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
npx vitest run
npx tsc --noEmit

# 3. Bootstrap Testnet identities & deploy/wire/verify all 6 Soroban contracts
npx tsx scripts/bootstrap.ts
npx tsx scripts/deploy.ts --clean
npx tsx scripts/seed.ts
npx tsx scripts/demo.ts
npx tsx scripts/demo-rejections.ts
npx tsx scripts/demo-access.ts
npx tsx scripts/verify-artifacts.ts

# 4. Run benchmarks, verify browser smoke suite & launch Next.js Frontend
npx tsx scripts/benchmark.ts
npm --prefix apps/web ci
npm --prefix apps/web run typecheck
npm --prefix apps/web run lint
npm --prefix apps/web run build
npx tsx scripts/smoke-web.ts
npm --prefix apps/web run start
```

---

## 5. Track A & Track B Deliverables Matrix

| Deliverable | Track | Path / Evidence |
|---|---|---|
| Composable multi-contract system (`>= 3` contracts) | Track A | `contracts/{credential-registry,policy-registry,zk-verifier,credit-controller,lending-market}` |
| `caatinga.config.ts` & generated artifacts | Track A | [caatinga.config.ts](./caatinga.config.ts), [caatinga.artifacts.json](./caatinga.artifacts.json), `sdk/bindings/*` |
| Cross-contract authorization tests | Track A | [tests/protocol-suite/tests/authorization.rs](./tests/protocol-suite/tests/authorization.rs) |
| Composability, reentrancy & upgrade risk analysis | Track A | [docs/COMPOSABILITY.md](./docs/COMPOSABILITY.md) |
| Original ZK circuit (`CreditAuthorizationV1`) & prover scripts | Track B | [circuits/credit_authorization.circom](./circuits/credit_authorization.circom), `sdk/prover/*`, `apps/issuer/*` |
| Automated + On-Chain Invalid Proof Rejection | Track B | `contracts/zk-verifier/src/tests.rs`, `circuits/tests/credit_authorization.test.ts`, [demo-evidence.json](./deployments/testnet/demo-evidence.json) (`verify -> false`), [rejection-evidence.json](./deployments/testnet/rejection-evidence.json) (6 FAILED transactions), `/security-lab` |
| ZK Threat Model (guarantees & residual risks) | Track B | [docs/THREAT_MODEL.md](./docs/THREAT_MODEL.md) |
| Measured Performance Benchmarks | Both | [docs/BENCHMARKS.md](./docs/BENCHMARKS.md), [benchmarks/latest.json](./benchmarks/latest.json) |
| Security Audit & TTL Persistence Tests | Both | [security/reports/SECURITY_AUDIT.md](./security/reports/SECURITY_AUDIT.md), [tests/protocol-suite/tests/ttl_persistence.rs](./tests/protocol-suite/tests/ttl_persistence.rs) |
| Caatinga Friction Log | Both | [docs/CAATINGA_FRICTION_LOG.md](./docs/CAATINGA_FRICTION_LOG.md) |
| CI & Automated Web Smoke Suite | Both | [.github/workflows/ci.yml](./.github/workflows/ci.yml), [tests/frontend/web-utils.test.ts](./tests/frontend/web-utils.test.ts), [scripts/smoke-web.ts](./scripts/smoke-web.ts) |
| `<= 3 min` Demo Script & Video Walkthrough | Both | [docs/DEMO.md](./docs/DEMO.md) |

---

## 6. Documented Limitations

- **Synthetic Testnet Issuer:** Credentials in Testnet demo runs are issued via a synthetic local issuer (`apps/issuer`) rather than live institutional OpenBanking / KYC feeds.
- **Approved Market Trust Boundary:** `CreditController` relies on admin-registered `LendingMarket` contracts to release reservations cleanly on repayment or default settlement.
- **Single Settlement Asset & Demo Trusted Setup:** Market A & B use 7-decimal `ZUSD` SAC for both principal and over-collateralization (`>= 100% + max interest`), and Phase 2 `.zkey` was produced via a reproducible single-party setup rather than a multi-party ceremony.

---

## 7. Completed Scope (P0) vs Roadmap (P1 / Future)

- **Completed (P0, `M0`–`M9` on Stellar Testnet):**
  - Original BN254 Groth16 circuit `CreditAuthorizationV1(16)` (`9,351` R1CS constraints, 11 canonical public signals, SHA-256 verified artifacts & Web Worker single-thread browser prover)
  - 5 Soroban contract crates deployed across 6 wired Testnet instances (`credentialRegistry`, `policyRegistry`, `zkVerifier`, `creditController`, `marketA`, `marketB`) + `ZUSD` SAC
  - Unified cross-market shared exposure accounting, replay nullifiers, non-canonical `< BN254_R` guards, strict nested `MockAuth` auth trees, persistent TTL extensions, atomic SAC rollback, `V1 -> V2` policy upgrades
  - Live Testnet evidence for valid proofs, split-borrow `AllowanceExceeded` (`#11`), on-chain invalid-proof rejection (`verify == false`), repay release, and policy upgrade safety
  - Next.js App Router UI (`9` canonical routes + aliases) with Freighter wallet guard, `/security-lab` interactive P0 probes, `/protocol` Caatinga & Stellar Expert explorer, and automated Chromium smoke suite
- **Post-Submission Roadmap (Optional P1 / Future Extensions — Not Deployed in MVP):**
  - **Confidential Allowance V2 Circuit:** Replace public `allowance` with private witness check against `CreditController` `(current_exposure, exposure_version)`.
  - **Independent `advance-market` Adapter:** Standalone 6th contract codebase integrating fixed-fee advances into `CreditController`.
  - **Production Hardening:** Multi-party Phase 2 trusted setup ceremony, institutional KYC/OpenBanking issuer attestations, multi-asset collateralization, and automated issuer key-rotation tooling.

---

## 8. License

ZekCap source code is released under the [MIT License](./LICENSE). Third-party dependencies keep their own licenses; `snarkjs` and `circomlib` are GPL-3.0.
