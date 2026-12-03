# ZekCap — Privacy-Preserving ZK Credit Passport & Shared Global Exposure Controller

> **Dual-Track Stellar Testnet Hackathon Submission:**  
> - **Track A:** *Multi-Contract & Composable DeFi* (`6` Caatinga-orchestrated contracts across `5` Soroban crates)  
> - **Track B:** *Zero-Knowledge & Privacy* (Original `CreditAuthorizationV1(16)` BN254 Groth16 circuit verified on-chain via Soroban Protocol 30 CAP-0074 pairing + `soroban-poseidon`)

---

Live demo: https://zekcap.79-137-204-191.nip.io. Requirement-by-requirement evidence: [docs/ACCEPTANCE_CRITERIA.md](./docs/ACCEPTANCE_CRITERIA.md).

### Try it in a minute

1. Install [Varial](https://varialwallet.com) and switch it to Testnet.
2. Open https://zekcap.79-137-204-191.nip.io/passport and go through the checklist. One button is active at a time: connect, get test XLM, get test ZUSD, use a demo passport.
3. Continue to borrow, press "Prove that I qualify", sign, then repay on the next screen.

Demo passports are public synthetic data, see [ADR 0002](./docs/adr/0002-public-demo-passports.md).

---

## UI Walkthrough & Screenshots

End-to-end walkthrough script & evidence timeline: [docs/DEMO.md](./docs/DEMO.md).

<p align="center">
  <a href="https://github.com/integral-830/ZekCap/releases/download/demo-v1.0/zekcap-demo-en.mp4">
    <img src="./docs/screenshots/zekcap-demo-preview.webp" alt="ZekCap Walkthrough — Varial Wallet, Local Groth16 Proof, Borrow, Stellar Expert & Repay" width="100%" />
  </a><br />
  <a href="https://github.com/integral-830/ZekCap/releases/download/demo-v1.0/zekcap-demo-en.mp4">
    <strong>▶ Full 1080p Demo Video (1m 59s, English Narration — GitHub Release MP4)</strong>
  </a>
</p>

<table>
  <tr>
    <td width="50%" align="center">
      <a href="./docs/screenshots/01-hero.png"><img src="./docs/screenshots/01-hero.png" alt="ZekCap Hero Overview" /></a><br />
      <sub><strong>Overview</strong> — Private credit entry & live pool liquidity</sub>
    </td>
    <td width="50%" align="center">
      <a href="./docs/screenshots/02-passport.png"><img src="./docs/screenshots/02-passport.png" alt="Step 1 ZK Credit Passport in RAM" /></a><br />
      <sub><strong>Step 1 · ZK Passport</strong> — Volatile browser RAM storage & global credit gauge</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <a href="./docs/screenshots/03-borrow-varial.png"><img src="./docs/screenshots/03-borrow-varial.png" alt="Step 2 Borrow and Varial Wallet Confirmation" /></a><br />
      <sub><strong>Step 2 · Borrow & Varial</strong> — Local 12-signal Groth16 proof & Testnet tx confirmation</sub>
    </td>
    <td width="50%" align="center">
      <a href="./docs/screenshots/04-borrow-tx-stellar-expert.png"><img src="./docs/screenshots/04-borrow-tx-stellar-expert.png" alt="Confirmed Borrow TX on Stellar Expert" /></a><br />
      <sub><strong>On-Chain Proof</strong> — Confirmed <code>borrow()</code> call on Stellar Expert (Ledger #6044050)</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <a href="./docs/screenshots/05-portfolio-repay.png"><img src="./docs/screenshots/05-portfolio-repay.png" alt="Step 3 Shared Limit, Horizon Sync and Repay" /></a><br />
      <sub><strong>Step 3 · Portfolio & Repay</strong> — Shared cross-market exposure & Stellar Horizon activity</sub>
    </td>
    <td width="50%" align="center">
      <a href="./docs/screenshots/06-proof-workbench.png"><img src="./docs/screenshots/06-proof-workbench.png" alt="ZK Proof Workbench 12 Public Signals" /></a><br />
      <sub><strong>Proof Workbench</strong> — 9,387 R1CS constraints, SHA-256 <code>vk_metadata()</code> parity & 12 signals</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <a href="./docs/screenshots/07-security-lab.png"><img src="./docs/screenshots/07-security-lab.png" alt="Security Lab 7 Failed Testnet Transactions" /></a><br />
      <sub><strong>Security Lab</strong> — 7 on-chain <code>FAILED</code> attack txs + live verification probes</sub>
    </td>
    <td width="50%" align="center">
      <a href="./docs/screenshots/08-caatinga-protocol.png"><img src="./docs/screenshots/08-caatinga-protocol.png" alt="Protocol Architecture and Caatinga Registry" /></a><br />
      <sub><strong>Track A · Caatinga Registry</strong> — 6 wired Soroban contracts with dynamic manifest binding</sub>
    </td>
  </tr>
</table>

---

## 1. Overview & Motivation

ZekCap solves the core privacy-vs-solvency trilemma in decentralized lending:

1. **Zero-Knowledge Financial Privacy:** Borrowers keep raw income, monthly debt, liquid assets, and client-owned `subject_secret` private inside their browser/local CLI. Inside an isolated single-thread Web Worker, the `CreditAuthorizationV1(16)` Groth16 circuit (`9,387` R1CS constraints, `12` public signals including ADR 0003 wallet `owner`) proves:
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
| `credentialRegistry` | `CCNHBB4HIG76FGETHNP7Z7CJS7DWABFIU7S3TQPB5DGXJRTHPGF65FNI` | `f17d3beb` | Issuer allowlist, monotonic Merkle roots (`Retired`/`Revoked` locks) |
| `policyRegistry` | `CBJD3WDVTWECG5PLGS4MOATHZ4KWR4JJEK5UUGRENPFX7BMVYUBLI35U` | `0f691633` | Versioned immutable per-market terms (`collateral_bps >= 10,000`) & 2-layer Poseidon policy hashes |
| `zkVerifier` | `CAPITEYDPZ5BQW2KB2XPAT462UDTGAO37YGLOZXXTEUWAM53XO3R2OMD` | `86ccefe3` | BN254 Groth16 pairing verifier (`nPublic = 12`, `< BN254_R` canonical check) |
| `creditController` | `CCXETRIZBG5CQ5TV23ZEQQGJG6E2QXWBWSA7XFM2KQKLRN2N7TJBDPUS` | `3773f325` | Global shared `credit_id` exposure ledger, ADR 0003 wallet links, canonical allowance check & nullifier registry |
| `marketA` (`lending-market`) | `CDS4PMMVB4ZEPY7OMLOZLFF6K3I5BXOTHMB566ZOGZ3VDB3LQGZ2GWSO` | `f4a1d555` | Conservative Pool (`5.00% APR`, `130% Collat`, `<= 20% DTI`, `90d`, pull-surplus liquidation) |
| `marketB` (`lending-market`) | `CBRTLA4XW4IPAN6MP6H3HSKTS6ELL3YAZLHWA66ZOLSHCLDIGPM2TYNZ` | `f4a1d555` | Flexible Pool (`8.00% APR`, `150% Collat`, `<= 35% DTI`, `180d`, pull-surplus liquidation) |
| `xlmMarketQ` (`xlm-market`) | `CBUOA5ABXHDTWGGZPR5EH5DVZI5WDHVEOIJHIJAYZ77RRHP3FKOSXPV7` | `cb3eff30` | Quartz tier: borrow tUSDC against native XLM at `150%`, liquidation below `120%`, `8% APR`, `30d` (ADR 0004) |
| `xlmMarketO` (`xlm-market`) | `CDVYYFEFGWT74W3F2UBDD5TZKPPSFAVQRAJFXRDGQHPDDYWTM55JAHSZ` | `cb3eff30` | Onyx tier: `130%` XLM collateral, liquidation below `104%`, `9% APR`, `30d` |
| `tUSDC` SAC (synthetic, `7` decimals) | `CBSYP5KJCWTHBG2CC2DFJUTMGEWULUPFNX5AC4ZMEASDF4URFDZCTJVI` | Stellar Asset Contract | Project-issued test token, not Circle USDC |
| Reflector oracle (external) | `CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63` | SEP-40, USD, 14 decimals | Live XLM and USDC prices, 5 min resolution, read at execution |

---

## 3. Architecture & Cross-Contract Call Flow

```mermaid
flowchart LR
  U["Borrower wallet"] -->|borrow, repay| MA["marketA"]
  U -->|borrow, repay| MB["marketB"]
  W["Browser prover"] -->|proof and 12 public signals| U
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
| Valid public signals with Groth16 points A and C swapped | `#5 InvalidProof` | 6040406 | [`46e154f1`](https://stellar.expert/explorer/testnet/tx/46e154f1e0a83476cc096ca489b237bc0d0adbda8c0a41f878064c144f5ac931) |
| Nullifier replaced with nullifier + r, the same BN254 field element in different bytes | `#6 InvalidEncoding` | 6040408 | [`b07593e6`](https://stellar.expert/explorer/testnet/tx/b07593e6dd66f49bad95ca55eaeee0c45d48b089e3370290b54dec91cb38a0e4) |
| Another account submits the borrower's valid, unused proof as its own | `#5 InvalidProof` | 6040411 | [`107f7c34`](https://stellar.expert/explorer/testnet/tx/107f7c34f3929214c47b9fd43276513a3f0a898e2924501ef98cd547792a7d27) |
| Another account uses a stolen passport file with its own unlinked wallet | `#23 WalletNotLinked` | 6040414 | [`441b4f16`](https://stellar.expert/explorer/testnet/tx/441b4f16f560571924a0ecee60b6c151d9302515fd41baac9ca0936a95975830) |
| The proof that opened the 3,000 ZUSD loan on Market A is submitted again | `#10 Replay` | 6040421 | [`eb8b89bf`](https://stellar.expert/explorer/testnet/tx/eb8b89bfc7b6e16ad105867d76c72f65a6bebff80a058e88dea6f02a3b24d61c) |
| Valid 5,000 ZUSD proof on Market B while 3,000 (A) + 2,500 (B) of the 10,000 allowance is in use | `#11 AllowanceExceeded` | 6040426 | [`94108ea8`](https://stellar.expert/explorer/testnet/tx/94108ea8713af957026c08953874a39f0eb83362e62cc511b4a0bf86fb150238) |
| Valid, unused proof for policy version 3 submitted after version 4 became active | `#9 InactivePolicy` | 6040431 | [`f2657f84`](https://stellar.expert/explorer/testnet/tx/f2657f84fcc5775203b5b28007e044f46cf59f0fbd95d09cccc581b52ac90585) |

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
| Automated + On-Chain Invalid Proof Rejection | Track B | `contracts/zk-verifier/src/tests.rs`, `circuits/tests/credit_authorization.test.ts`, [demo-evidence.json](./deployments/testnet/demo-evidence.json) (`verify -> false`), [rejection-evidence.json](./deployments/testnet/rejection-evidence.json) (7 FAILED transactions), `/security-lab` |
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
  - Original BN254 Groth16 circuit `CreditAuthorizationV1(16)` (`9,387` R1CS constraints, `12` canonical public signals incl. ADR 0003 `owner`, SHA-256 verified artifacts & Web Worker single-thread browser prover)
  - 6 Soroban contract crates deployed across 8 wired Testnet instances (`credentialRegistry`, `policyRegistry`, `zkVerifier`, `creditController`, `marketA`, `marketB`, `xlmMarketQ`, `xlmMarketO`) + `ZUSD` and `tUSDC` SACs
  - **First V3 slice (ADR 0004):** borrow tUSDC against native XLM priced live by the Reflector oracle, Quartz and Onyx tiers, permissionless liquidation below maintenance or after the due date, collateral top-up. Live run: [deployments/testnet/xlm-evidence.json](./deployments/testnet/xlm-evidence.json). The reputation tiers, junior first-loss tranche and the other three debt assets of the V3 spec ([docs/specs/V3-MIGRATION.md](./docs/specs/V3-MIGRATION.md)) are not deployed yet.
  - Unified cross-market shared exposure accounting, replay nullifiers, non-canonical `< BN254_R` guards, strict nested `MockAuth` auth trees, persistent TTL extensions, atomic SAC rollback, `V1 -> V2` policy upgrades
  - Live Testnet evidence for valid proofs, split-borrow `AllowanceExceeded` (`#11`), on-chain invalid-proof rejection (`verify == false`), repay release, and policy upgrade safety
  - Next.js App Router UI (`9` canonical routes + aliases) with Varial wallet guard, `/security-lab` interactive P0 probes, `/protocol` Caatinga & Stellar Expert explorer, and automated Chromium smoke suite
- **Post-Submission Roadmap (Optional P1 / Future Extensions — Not Deployed in MVP):**
  - **Confidential Allowance V2 Circuit:** Replace public `allowance` with private witness check against `CreditController` `(current_exposure, exposure_version)`.
  - **Independent `advance-market` Adapter:** Standalone 6th contract codebase integrating fixed-fee advances into `CreditController`.
  - **Production Hardening:** Multi-party Phase 2 trusted setup ceremony, institutional KYC/OpenBanking issuer attestations, multi-asset collateralization, and automated issuer key-rotation tooling.

---

## 8. License

ZekCap source code is released under the [MIT License](./LICENSE). Third-party dependencies keep their own licenses; `snarkjs` and `circomlib` are GPL-3.0.
