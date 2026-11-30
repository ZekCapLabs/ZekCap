# AGENTS.md — ZekCap Protocol (Master Orchestrator Specification & Agent Handoff)

**Privacy-Preserving Zero-Knowledge Credit Passport & Shared Exposure Controller for Composable Stellar DeFi**

> **Document Authority:** This file is the **single source of truth** for the orchestrator and all specialized sub-agents/streams building **ZekCap** (project rename from earlier draft codename *VEIL* to avoid collision with existing crypto projects/wallets; *Freighter* refers strictly to the Stellar browser wallet SDK, never the project name).
>
> **Status:** Proposed architecture — **NOT yet implemented or audited**. Start from an empty repository (`ZekCap/`). Normative requirements use **MUST**; optional P1 enhancements must **NOT** block P0. Do **NOT** assume any code, contract, circuit, or deployment already exists. This document is normative unless a verified toolchain limitation requires a formal Architecture Decision Record (`docs/adr/NNNN-title.md`).

---

## 0. Target Bounty Tracks & Cross-Track Alignment

ZekCap is designed as a single unified project targeting **two** Stellar/Caatinga bounty tracks simultaneously (**subject to organizer confirmation of cross-track eligibility before final submission**):

### Track A — Multi-Contract & Composable DeFi
- **Core Challenge:** Build a composable dApp using **at least 3 Soroban smart contracts** that interact with each other, using **Caatinga** to orchestrate deployments, resolve contract dependencies, and manage versioned artifacts **without manually copying contract IDs**.
- **Mandatory Rules:**
  1. Implement `>= 3` custom smart contracts with **real cross-contract calls** (ZekCap builds **5 custom contract codebases** deployed across **6 custom contract instances**, excluding the existing test SAC).
  2. Define deployment order and contract wiring in Caatinga configuration (`caatinga.config.ts`).
  3. Use Caatinga's multi-contract deployment and `ctg wire` functionality.
  4. Include automated tests covering **cross-contract authorization** (explicit Soroban invocation auth trees, not only `mock_all_auths`).
  5. Document **composability risks**, including dependency upgrades and reentrancy considerations.
- **Mandatory Deliverables & Links:**
  - Public GitHub repository (**Repository link**).
  - Smart contract architecture diagram.
  - `caatinga.config.ts` and generated deployment artifacts/manifests.
  - Reproducible clean deployment procedure.
  - Testnet demonstration with **consistent `ctg status` output**.
  - Demo video (**maximum 3 minutes** — **Video demo link**).
  - **Caatinga friction log** (`docs/CAATINGA_FRICTION_LOG.md`).

### Track B — Zero-Knowledge & Privacy
- **Core Challenge:** Build a Soroban application using zero-knowledge proofs to verify financial eligibility without revealing underlying private data, using **Caatinga** to build/deploy the verification contract and manage deployment artifacts.
- **Mandatory Rules:**
  1. Use Caatinga's ZK workflow (`ctg zk init`, `ctg zk build`) **or justify an alternative** via ADR while still using Caatinga for verifier deployment and artifact management.
  2. Implement an **original circuit** (`CreditAuthorizationV1`), **not** just the default template example.
  3. Deploy the proof verifier to **Stellar Testnet** using Caatinga.
  4. Demonstrate **both** a valid proof being accepted **and** an invalid proof being rejected **on-chain**.
  5. Document the **threat model**, including exact proof guarantees and limitations.
- **Mandatory Deliverables & Links:**
  - Public GitHub repository containing circuit, verifier contract, and proof generation scripts (**Repository link**).
  - Reproducible deployment instructions.
  - **Automated test demonstrating invalid-proof rejection.**
  - Demo video (**maximum 3 minutes** — **Video demo link**).
  - **Caatinga friction log** (`docs/CAATINGA_FRICTION_LOG.md`).

---

## 1. Mission, Scope Tiers & Non-Claims

ZekCap is a **zero-knowledge credit passport and shared exposure controller** for independent collateral-backed lending markets on Stellar Soroban:
- A borrower proves authenticated financial eligibility (`income`, `monthly debt / DTI`, `assets`, `allowance`, `expiry`) without disclosing income, debt, or assets on-chain.
- Two independently deployed lending markets (**Market A** and **Market B**) share one `CreditController` allowance ledger; **even a mathematically valid ZK proof MUST NOT bypass aggregate exposure limits**.
- Demonstrate real token (SAC) transfers, repayment, invalid proof rejection, replay rejection, policy upgrades (`V1 -> V2`), and Caatinga dependency wiring with **zero manual contract ID copying**.
- **Strict Non-Claims:** Do **NOT** claim full anonymity, unsecured creditworthiness, capital-efficient same-asset lending, production readiness, audited security, or guaranteed hackathon placement/cross-track win.

### Scope Priorities

| Tier | Mandatory Scope |
|---|---|
| **P0 (Required for Submission)** | Original Circom circuit (`CreditAuthorizationV1`), real Groth16 BN254 verifier on Stellar Testnet, **5 core contract codebases + mandatory 2nd `lending-market` instance** (6 custom instances + existing test SAC), complete fixed-term loan lifecycle (`deposit`, `withdraw`, `borrow`, `repay`, `settle_default`), borrower-generated CSPRNG secret commitment issuance CLI (`apps/issuer`), local browser proving in Web Worker (`snarkjs`), Caatinga `caatinga.config.ts` + `ctg wire` + consistent `ctg status` + deployment manifests, authorization & invariant tests, usable Next.js + Freighter web demo **including Security Lab**, **Protocol/Deployment Explorer**, **policy upgrade demo (`V1 -> V2`)**, **reproducible benchmark report**, **Caatinga friction log**, full docs, and **<= 3 min demo video**. |
| **P1 (Only after all P0 gates pass)** | Distinct 6th independent `advance-market` contract adapter (Sec. 24), confidential allowance V2 circuit (Sec. 23), issuer rotation demo, reusable workspace/published SDK (`crates/zekcap-sdk`). |
| **P2 (Strictly Excluded from MVP)** | Insurance, confidential exposure amounts, external bank/API integrations, variable interest rates, oracle-based liquidations, DAO/governance tokens, mainnet deployment, cross-chain messaging, ZKML, hosted database/backend auth service. |

---

## 2. Local Environment Reality, Agent Operating Rules & Verification Gates

### Observed Host Environment (Pre-Flight Baseline)
- **OS:** Windows (Active development note: if OneDrive sync or Cyrillic directory segments like `Рабочий стол` cause Rust linker / Next.js `node_modules` file locks during heavy builds, maintain an ASCII staging/build path such as `C:\dev\zekcap` or exclude `target/` and `node_modules/` from OneDrive sync, keeping repository sources synced cleanly).
- **Pre-installed & verified:**
  - `rustc 1.98.0 (88d9e12ae 2026-08-18)`, `cargo`
  - Rust targets: `wasm32-unknown-unknown`, `wasm32v1-none`, `x86_64-pc-windows-msvc`
  - `node v22.13.1`, `npm`, `pnpm`
- **Missing (MUST install & verify in M0):**
  - `stellar` (Stellar CLI)
  - `ctg` (`@caatinga/cli`)
  - `circom` (e.g., official `iden3/circom` Windows binary or Rust build)
  - `snarkjs` + `circomlib`

### Agent Operating Rules & Verification Gates
1. **Verify before coding:** Before writing contracts or circuits, inspect official documentation and pin actual compatible versions of Rust, `soroban-sdk`, Stellar CLI, Caatinga, Circom, `circomlib`, `snarkjs`, Node, and `@stellar/freighter-api`. Record exact installed versions and commands in `docs/TOOLCHAIN.md`.
2. **Inspect Caatinga live CLI:** Run and read `ctg --help`, `ctg zk --help`, `ctg zk init --help`, `ctg zk build --help`, `ctg wire --help`, `ctg status --help` (and inspect the installed template/release). **NEVER** invent CLI flags, config filenames, contract ABIs, testnet addresses, or transaction limits.
3. **Official ZK verifier primitives only:** Start from the official Stellar/Soroban BN254 Groth16 verifier implementation (Protocol 25+ host functions `env.crypto().bn254()`). **NEVER** implement elliptic-curve pairing arithmetic manually.
4. **ZK workflow fallback rule:** If Caatinga's built-in `ctg zk` template cannot produce a genuinely zero-knowledge custom Circom/Groth16 verifier for `CreditAuthorizationV1`, document the exact limitation in an ADR (`docs/adr/0001-zk-workflow.md`) and `docs/CAATINGA_FRICTION_LOG.md`, implement the Circom build cleanly, and **still use Caatinga for verifier contract compilation/deployment, wiring, and artifact management**.
5. **Cross-track verification:** Confirm with hackathon organizers/docs that cross-track submissions (Track A + Track B) are permitted before making any cross-track claims.
6. **Zero fake verification:** Stop and report blockers rather than substituting mocked proof verification in the final demo. A local mock is valid only for isolated unit/math testing and is **never** a substitute for the final real verifier.
7. **Official starting points (verify live availability & current APIs):**
   - `https://developers.stellar.org/`
   - `https://github.com/stellar/soroban-examples`
   - `https://github.com/Dione-b/caatinga`
   - `https://dione-b.github.io/caatinga/`
   - `https://docs.circom.io/`
   - `https://github.com/iden3/snarkjs`
   - `https://github.com/iden3/circomlib`

---

## 3. Orchestrator Strategy & Multi-Agent Parallelism

Whether running a **7-day accelerated sprint** or a **14-day solo schedule**, the orchestrator enforces **Contract-First Parallelism** to prevent integration deadlocks across Circom, Rust/Soroban, Caatinga, and TypeScript:

1. **Sequential Lock Phase (M0 -> M1 — Single Architect Stream ONLY):**
   - Complete M0 feasibility spike (live Testnet Groth16 valid/invalid proof + `ctg wire` check with 2 instances of the same WASM).
   - Lock `crates/protocol-types`, `crates/fixed-point`, `crates/zekcap-sdk` interfaces, 11-signal ABI order, XDR address-binding byte order, domain hashes, and Poseidon parameters (**check whether Soroban Protocol 25 Poseidon host function parameters match `circomlib` BN254 Poseidon before writing `PolicyRegistry` hash logic!**).
   - Produce deterministic **cross-language golden vectors** (Circom <-> TypeScript <-> Rust).
2. **Parallel Fan-Out Phase (M2–M6 — Isolated Streams after M1 locks):**
   - **Stream A (ZK & Issuer):** `circuits/*`, Trusted Setup (`pot` -> `.zkey` -> `verification_key.json`), `apps/issuer`, circuit tests (all 25+ mutation/boundary cases).
   - **Stream B (Trust Registries & Verifier):** `credential-registry`, `policy-registry`, `zk-verifier` + unit & auth tests.
   - **Stream C (Core DeFi & Invariants):** `credit-controller`, `lending-market` + integration & stateful property-invariant tests.
   - **Stream D (Caatinga & DevOps):** `caatinga.config.ts`, `Makefile`, `scripts/{bootstrap,deploy,seed,demo,verify-artifacts}`, manifest/bindings generation, `docs/CAATINGA_FRICTION_LOG.md`.
   - **Stream E (Frontend & Security Lab):** `apps/web` (all 9 canonical routes), `prover.worker.ts`, Freighter integration, Security Lab, Explorer.
   - **Stream F (Independent Adversarial Reviewer / QA):** Works *without* implementation bias against Sections 12, 13, 21, 22, 26 — hunts for `mock_all_auths` blind spots, TTL/archival bugs, `Number` instead of `BigInt`, witness leakage, and README-vs-code drift.
3. **Mandatory Rules for Every Stream:**
   - Update `PROGRESS.md` after every milestone.
   - Record every non-obvious toolchain/architecture choice in `docs/adr/NNNN-title.md`.
   - Record every Caatinga bug, quirk, missing feature, or workaround immediately in `docs/CAATINGA_FRICTION_LOG.md`.
   - Never commit secrets, `.env` keys, private credentials, wallet keys, trusted setup entropy, or multi-megabyte generated proving blobs without a reproducible download/build plan.
   - Never deploy to Mainnet; never spend real funds; ask user approval before using real credentials.
   - Never report a test as passed without running it and capturing exact exit code/output summary. Keep source comments strictly to non-obvious security invariants and public API docs.

---

## 4. Architecture & Diagrams

### System Component Graph

```mermaid
flowchart TD
  B[Browser Wallet & Local Prover] -->|1. CSPRNG secret commitment| I[Local Synthetic Issuer CLI]
  I -->|2. Publish Merkle root| R[Credential Registry]
  I -->|3. Envelope & Merkle path without secret| B
  B -->|4. Proof A + public signals| A[Lending Market A]
  B -->|5. Distinct Proof B| M[Lending Market B]
  A -->|authorize_and_reserve / release| C[Credit Controller]
  M -->|authorize_and_reserve / release| C
  C --> R
  C --> P[Policy Registry]
  C --> V[Groth16 Verifier]
  A -->|Collateral & loan custody| T[Test Stellar Asset Contract - SAC]
  M -->|Collateral & loan custody| T
```

### Contract Ownership Boundaries
- **5 Core Contract Codebases (6 deployed instances):**
  1. `credential-registry` — trusted issuers, monotonic Merkle root versions, activation/revocation state.
  2. `policy-registry` — market owner mapping, immutable policy versions, current active policy per market.
  3. `zk-verifier` — immutable verification key (or explicitly versioned deployment), Groth16 BN254 cryptographic verification only (no registry dependency).
  4. `credit-controller` — global & per-market exposure ledger, reservations, consumed nullifiers, canonical allowance tracking.
  5. `lending-market` (**deployed TWICE: Market A & Market B** with independent state, admins, liquidity pools, and policies) — LP shares, collateral locking, fixed-term loan custody, SAC transfers.
- *(Optional P1)* 6th codebase: `advance-market` independent adapter.
- *(Excluded from custom count)* Existing test SAC token contract.
- **Zero hosted backend / DB for P0:** Issuer CLI runs locally; browser reads ledger state via configured Stellar RPC and proves locally in a Web Worker. **NEVER** upload private witness to RPC, server actions, logs, or analytics.

### Caatinga Deployment & Wiring Topology

```mermaid
flowchart TD
  R[Credential Registry] --> C[Credit Controller]
  P[Policy Registry] --> C
  V[ZK Verifier] --> C
  C --> A[Market A Instance]
  C --> B[Market B Instance]
  T[Existing Test SAC] --> A
  T --> B
  A --> W[Post-deploy ctg wire]
  B --> W
  W --> S[Seed policies, roots & liquidity]
  S --> F[Generated TypeScript bindings]
```

---

## 5. Repository Layout

Adapt exact Caatinga config path/format to pinned release via ADR, keeping this ownership map:

```text
ZekCap/
  AGENTS.md
  PROGRESS.md
  Makefile
  Cargo.toml
  rust-toolchain.toml
  caatinga.config.ts               # exact format per installed ctg CLI
  contracts/
    credential-registry/src/{lib,storage,auth,tests}.rs
    policy-registry/src/{lib,storage,validation,tests}.rs
    zk-verifier/                   # generated or adapted verified BN254 Groth16 backend
    credit-controller/src/{lib,storage,authorization,reservation,tests}.rs
    lending-market/src/{lib,storage,pool,loans,math,tests}.rs
    # advance-market/              # P1 only after all P0 gates pass
  crates/
    protocol-types/src/{lib,policy,loan,signals,errors}.rs
    interfaces/src/lib.rs
    fixed-point/src/lib.rs
    zekcap-sdk/src/{lib,clients,authorization,encoding}.rs
    test-utils/src/lib.rs
  circuits/
    credit_authorization.circom
    components/{credential,merkle,eligibility,encoding,nullifier}.circom
    tests/
    scripts/
    # confidential_allowance.circom  # P1 only
  apps/
    issuer/src/{main,roster,tree,credential}.rs   # or TS/Node CLI per ADR — keep consistent
    web/
      app/{page,layout}.tsx
      app/{passport,markets,borrow,portfolio,proof,security-lab,protocol}/page.tsx
      app/markets/[id]/page.tsx
      components/
      lib/{rpc,wallet,amounts,manifest,proof-codec,errors}.ts
      workers/prover.worker.ts
  sdk/
    credentials/
    prover/
    bindings/                      # Caatinga-generated client bindings
  scripts/{bootstrap,deploy,seed,demo,verify-artifacts}/
  tests/{integration,authorization,invariants,upgrades}/
  security/{adversarial,invariants,fixtures,reports}/
  deployments/testnet/
  benchmarks/
  docs/
    {PRODUCT,ARCHITECTURE,CONTRACTS,CIRCUIT,CRYPTOGRAPHY,ECONOMICS,INVARIANTS,THREAT_MODEL,TESTING,FRONTEND,SDK,CAATINGA,CAATINGA_FRICTION_LOG,DEPLOYMENT,BENCHMARKS,DEMO,MILESTONES,ACCEPTANCE_CRITERIA,TOOLCHAIN,COMPOSABILITY}.md
    adr/
  .github/workflows/
  README.md
  LICENSE
```

- **Git hygiene:** Commit lockfiles, artifact manifests, checksums/hashes, and reproducible download/build instructions for proving artifacts. **NEVER** commit secrets, private credentials, `.env` keys, private witnesses, toxic waste, or unapproved multi-hundred-MB proving artifacts.

---

## 6. Protocol Types, Arithmetic & Time Model

### Units & Arithmetic
- All monetary values are integer **base units** of one configured test SAC (typically 7 decimals — verify token metadata on-chain).
- UI converts canonical decimal strings to/from `BigInt` **without floating point**; **NEVER** use JS `Number` for token amounts or field elements.
- Smart contracts MUST use checked `i128` arithmetic and reject negative or zero amounts where invalid.
- Circuit MUST use nonnegative bounded integers:
  - Monetary amounts: `<= 64 bits`
  - Timestamps & epochs: `<= 64 bits`
  - Basis points (`bps`): `<= 16 bits` and `<= 10000` where ratio requires (`max_dti_bps`, `apr_bps`).
  - `collateral_bps` may exceed `10000` and is capped at `30000`.
  - **Prove** all intermediate multiplication products fit within BN254 scalar field and comparison bit-widths without wraparound.
- **Explicit Rounding Direction:**
  - `collateral` and `interest` MUST round **UP** (`ceil`).
  - LP `shares` minted and `withdraw` redemption amounts MUST round **DOWN** (`floor`).
- Define explicit caps for maximum principal, duration, total share supply, and exposure; reject overflow.

### Authoritative Time
- Use Soroban **ledger timestamp in seconds** (`env.ledger().timestamp()`), NEVER browser clock.
- `epoch = floor(timestamp / 86400)`.
- Proof validity `epoch` MUST equal current on-chain `epoch`.
- Credential `expiry_epoch` check is inclusive (`expiry_epoch >= epoch`).
- Loan `due_at = opened_at + duration_seconds` via checked addition.
- All policy terms are **snapshotted at loan origination** so later policy updates cannot alter active debt.

### Shared Logical Types (adapt cleanly to supported Soroban `#[contracttype]` representations)
- `Policy { market, version, min_income, max_dti_bps, min_assets, collateral_bps, apr_bps, duration_seconds, max_principal, hash, active }`
- `PublicSignals { root, credit_id, allowance, policy_hash, amount, market_binding, borrower_binding, nonce, nullifier, epoch, domain }` *(exact 11-signal order)*
- `Loan { id, borrower, credit_id, principal, interest, collateral, opened_at, due_at, policy_version, status }`
- `Reservation { market, loan_id, credit_id, principal, status }`
- `Status` enum: `Active | Repaid | Defaulted`
- **Stable Numbered Error Enums per Contract** (no private attributes leaked in errors or events):
  `Unauthorized`, `AlreadyInitialized`, `InvalidAmount`, `Overflow`, `InvalidProof`, `InvalidEncoding`, `StaleEpoch`, `InactiveRoot`, `InactivePolicy`, `Replay`, `AllowanceExceeded`, `UnknownMarket`, `DuplicateLoan`, `InsufficientLiquidity`, `InvalidState`, `NotDue`, `InvalidTerms`, `Paused`.

---

## 7. Credential & Local Issuer Design (V2 Secrecy Upgrade Normative)

```mermaid
sequenceDiagram
  participant B as Browser / Local Client
  participant I as Synthetic Issuer CLI
  participant R as Credential Registry
  B->>B: Generate high-entropy subject_secret (OS CSPRNG) & commitment
  B->>I: Send domain-separated secret_commitment + synthetic subject ref
  I->>I: Validate ranges, roster uniqueness, commitment format & expiry
  I->>I: Generate CSPRNG salt, compute Poseidon leaf & depth-16 Merkle tree
  I->>R: Publish new root (issuer/admin auth)
  I-->>B: Credential envelope + Merkle path (NO secret)
  B->>B: Recombine with local secret, verify leaf & Merkle path
```

- **Normative V2 Privacy Rule:** The borrower client generates the high-entropy `subject_secret` locally via OS CSPRNG and sends **ONLY** its domain-separated commitment to the issuer. The issuer knows synthetic financial attributes (`income`, `monthly_debt`, `assets`, `allowance`, `expiry`) **but MUST NOT receive the borrower secret**.
- Issuer CLI persists synthetic roster and monotonic root versions locally in a restricted file using atomic writes and refuses concurrent conflicting updates; enforces **one unique synthetic subject identity per commitment** (prevents trivial Sybil renewal under same roster).
- **Merkle Tree:** Poseidon commitments, fixed depth **16** initially (benchmark circuit constraints & browser proving time at M2; change only via documented ADR).
- **Root Metadata & Lifecycle:** Tracks `issuer`, `version`, `valid_from`, `valid_until`, `status`. One trusted issuer and one active root per epoch in P0; rotating disables prior roots immediately; **no reactivation of retired roots**.
- **Revocation:** Rebuilds tree without revoked leaf and atomically activates replacement root; active borrowers obtain refreshed Merkle paths. Existing active loans remain unaffected; **root rotation MUST NEVER reset exposure**.
- **Renewal & Loss:** Stable `subject_secret` and commitment retained across renewals; secret loss has no automatic reset (recovery requires separately reviewed migration preserving existing debt).
- **Credential JSON Envelope:** Contains schema version, attributes, `salt`, `expiry`, Merkle `path`, `indices`, `root`, issuer metadata (and locally combined `secret` in user's exported sensitive file only). Warn explicitly that the file is sensitive; **no plaintext `localStorage` persistence by default**. Do **NOT** store real PII or credentials in git.
- If an optional local HTTP wrapper is added for demo convenience: bind strictly to loopback, validate schemas, restrict origins, redact request bodies, and **never** accept borrower secrets or real financial data.

---

## 8. Circuit Specification: `CreditAuthorizationV1`

### Parameters & Signals
- **Stack:** Circom + Groth16 over **BN254** + **Poseidon**.
- **Private Witness:** `income`, `monthly_debt`, `assets`, `allowance_witness`, `expiry_epoch`, `subject_secret`, `salt`, `merkle_siblings[16]`, `merkle_path_indices[16]`, plus policy terms (`min_income`, `max_dti_bps`, `min_assets`, `collateral_bps`, `apr_bps`, `duration_seconds`, `max_principal`, `policy_version`) supplied to recompute `policy_hash`.
- **Public Signals (Exact Ordered Array of 11 Elements — verify compiled order from `.sym` / `verification_key.json` / ABI, NEVER assume):**
  1. `root`
  2. `credit_id`
  3. `allowance`
  4. `policy_hash`
  5. `amount`
  6. `market_binding`
  7. `borrower_binding`
  8. `nonce`
  9. `nullifier`
  10. `epoch`
  11. `domain`

### Hashing, Domain Separation & Canonical Encoding
- Use explicit domain-separated Poseidon hashes (fixed arity or documented sponge/chaining with distinct integer tags):
  - `secret_commitment = H(tag_secret, subject_secret)`
  - `leaf = H(tag_leaf, secret_commitment, salt, income, monthly_debt, assets, allowance_witness, expiry_epoch, schema_version)`
  - `credit_id = H(tag_credit, subject_secret, credit_domain)` *(Note V2 Sec. 22: keep `credit_domain` stable across circuit upgrades, distinct from `proof domain`, or migrate exposure atomically)*
  - `nullifier = H(tag_nullifier, subject_secret, domain, market_binding, nonce, borrower_binding, amount, policy_hash, epoch)`
- **Proof `domain`:** Binds network passphrase hash, controller contract address, and circuit version.
- **Canonical Address Binding:** Convert Soroban `Address` via documented XDR byte encoding + deterministic collision-resistant hash-to-field mapping (e.g., SHA-256 over canonical XDR bytes reduced `mod r` with documented big-endian byte order) **shared identically across Rust, TypeScript, and Circom**. Test at least **20 golden vectors**; **NEVER** truncate arbitrary strings.
- **Policy Hash:** Recomputed inside circuit from canonical policy fields (`market_binding`, `version`, `min_income`, `max_dti_bps`, `min_assets`, `collateral_bps`, `apr_bps`, `duration_seconds`, `max_principal`) using exact matching Poseidon parameters. Prefer on-chain recomputation if Soroban Protocol 25 Poseidon host function parameters match `circomlib` exactly; if parameters differ, verify via M0/M1 ADR where trusted admin/market publishes canonical Poseidon `policy_hash` + fields and controller verifies `signals.policy_hash == active_policy.hash`.

### Mandatory Circuit Constraints
1. Merkle inclusion proof to `root` with strict boolean constraints (`b * (b - 1) === 0`) on all direction bits.
2. `secret_commitment` recomputed from `subject_secret` and bound to `leaf` along with `salt`.
3. `allowance === allowance_witness` (public signal equals authenticated witness).
4. `income > 0` and `income >= min_income`.
5. `monthly_debt * 10000 <= income * max_dti_bps` (with strict bit-width range checks on operands and products).
6. `assets >= min_assets`.
7. `amount > 0`, `amount <= allowance`, and `amount <= max_principal`.
8. `expiry_epoch >= epoch`.
9. `policy_hash` recomputed and constrained equal to public `policy_hash`.
10. `credit_id` and `nullifier` recomputed and constrained equal to public signals.
11. **Range constraints** on all numeric inputs and intermediate comparison signals; **zero unconstrained witness assignments**.
12. **Every** public signal (`root`, `credit_id`, `allowance`, `policy_hash`, `amount`, `market_binding`, `borrower_binding`, `nonce`, `nullifier`, `epoch`, `domain`) MUST participate in constraints.
13. Controller independently checks public inputs against live ledger context & exposure (circuit cannot see live exposure).

### Trusted Setup & Encoding Validation
- Use verified **Powers of Tau** sized for measured constraint count; verify ceremony artifacts; generate circuit-specific `.zkey`; record ceremony/contribution hashes and provenance.
- Demo setup is **not** a production MPC ceremony; **NEVER** ship toxic waste.
- Export `verification_key.json` and verifier adapter from the **exact same `.zkey`**.
- Test BN254 scalar field bounds (`< r`), point encoding endianness, curve membership, and subgroup validation per official Soroban verifier; reject malformed inputs cleanly without panic where practical; measure actual serialized proof byte size.

```mermaid
flowchart LR
  W[Private Witness] --> C[Circom Constraints]
  P[Policy & Borrow Request] --> C
  C --> G[Browser Web Worker Groth16 Prover]
  G --> Q[Proof + 11 Public Signals]
  Q --> V[On-Chain BN254 Verifier]
  V --> X[Credit Controller State & Exposure Checks]
```

---

## 9. Contract Specifications (5 Core Codebases + 2nd Market Instance)

### 9.1 `credential-registry`
- **Storage:** `Instance`: `admin`, `initialized`, `paused`; `Persistent`: issuer records, root records (`issuer`, `version`, `valid_from`, `valid_until`, `status`), active root pointer.
- **API:** `init(admin)`, `set_issuer(issuer, enabled)`, `publish_root(issuer, root, version, valid_from, valid_until)`, `rotate_root(...)`, `revoke_root(root)`, `is_active(root, epoch)`, `get_root(root)`.
- **Rules & Events:** Admin/authorized issuer mutations only; issuer cannot revoke another issuer's root. Single issuer MVP uses admin activation control. Enforce monotonically increasing versions; forbid reactivation of retired roots, duplicate versions, invalid intervals, zero roots, unauthorized issuers. Emit `RootPublished`, `RootRevoked`, `IssuerUpdated`. **Fail closed** on missing/archived state.

### 9.2 `policy-registry`
- **Storage:** `Instance`: `admin`, `initialized`; `Persistent`: market owner mapping, immutable historical policy versions `(market, version) -> Policy`, current active version per market.
- **API:** `init(admin)`, `register_market_owner(market, owner)`, `publish_policy(market, terms)`, `activate_policy(market, version)`, `get_active_policy(market)`, `get_policy(market, version)`.
- **Rules & Events:** Market owner/admin authorization; validate parameter bounds (`bps`, `collateral_bps <= 30000`, `collateral >= principal + interest` check for demo safety or policy bounds), `hash`, monotonic versions. **Never overwrite historical policy versions.** Controller accepts **only active policy** for new borrows; repayment remains independent of policy state. Emit `PolicyPublished`, `PolicyActivated`.

### 9.3 `zk-verifier`
- **Design:** Immutable verification key or explicitly versioned verifier deployment; **no dependency on `credential-registry`** (keeps verifier pure, cryptographic, reusable).
- **API:** `verify(proof, signals) -> bool` or typed `Result` per verified official ABI.
- **Rules:** Reject wrong signal count (`!= 11`), non-canonical field values (`>= r`), invalid point encodings, or subgroup check failures. **Zero permissive test fallback** in production/release build. Publish verifier WASM hash, VK hash, and circuit hash. Controller pins approved verifier address + WASM/VK identity + proof domain. Verifier upgrade requires versioned deployment + compatibility checks and must not mutate existing debt state.

### 9.4 `credit-controller`
- **Storage:** `Instance`: `admin`, `credential_registry`, `policy_registry`, `verifier`, `proof_domain`, `credit_domain`, `paused`; `Persistent`: approved markets, `exposure[credit_id]`, `market_exposure[(market, credit_id)]`, `reservations[(market, loan_id)]`, `consumed_nullifiers[nullifier]`, canonical `allowance[(credit_id, credential_version)]` (and optional default freeze flag).
- **API:** `init(...)`, `register_market(market)`, `disable_market(market)`, `authorize_and_reserve(market, loan_id, borrower, amount, proof, signals)`, `release(market, loan_id, outcome)`, `get_exposure(credit_id)`, `get_market_exposure(market, credit_id)`, `get_reservation(market, loan_id)`, `is_nullifier_used(nullifier)`.
- **Critical Security & Auth Rules:**
  - Require **both** registered `market.require_auth()` (actual Soroban contract-auth semantics) **and** `borrower.require_auth()` bound to the exact call arguments. **NEVER trust a supplied `market` address without auth.**
  - Validate: not paused, registered & enabled market, unique `(market, loan_id)` reservation, active Merkle `root` for current ledger `epoch`, active current `Policy` for `market`, exact `proof_domain`, `market_binding`, `borrower_binding`, `amount`, `allowance`, non-zero/valid `nonce`, unused `nullifier`, valid `zk-verifier.verify(proof, signals)`.
  - Check `global_exposure + principal <= authenticated_allowance` (also update/validate canonical allowance from current credential version; if allowance was reduced below existing exposure, block new borrows until exposure falls below reduced allowance — **never invalidate existing loans**).
  - Persist `reservation`, `exposure`, `market_exposure`, and `consumed_nullifier` **only after all checks pass**, inside the atomic market borrow transaction.
  - `disable_market` blocks new reservations while **allowing legitimate `release` calls** for active loans.
  - `release` releases the **exact recorded principal once** (never a caller-supplied arbitrary amount) and requires `market.require_auth()` from the originating market.
  - Default releases exposure **only after** collateral settlement; optionally freeze `credit_id` on default until admin review.
  - **Persistent Storage & Archival Strategy:** Nullifiers, active reservations, and exposure MUST live in `Persistent` storage with explicit TTL extension on read/write + documented archival restoration procedure. **NEVER treat missing/archived state as unused or zero.**
  - **Documented Trust Boundary:** Approved markets are trusted for honest settlement reporting in P0 (admin-restricted registration; P1 restricts market WASM/governance or adds controller-mediated settlement).

### 9.5 `lending-market` (Deployed Twice: Market A & Market B)
- **Storage:** `Instance`: `admin`, `controller`, `asset`, `policy_registry`, `paused`, `next_loan_id`, `available_liquidity`, `outstanding_principal`, `total_shares`, `locked_collateral_total`; `Persistent`: `lp_shares[lp]`, `loans[loan_id]`.
- **API:** `init(...)`, `deposit(lp, amount, min_shares)`, `withdraw(lp, shares, min_amount)`, `borrow(borrower, amount, max_collateral, max_interest, proof, signals)`, `repay(borrower, loan_id)`, `settle_default(loan_id)`, `get_loan(loan_id)`, `get_pool()`, `get_shares(lp)`.
- **Accounting & Formulas:**
  - Same stable test SAC for collateral & loan in P0 (deliberate demo simplification to avoid price oracle dependency).
  - Fixed term, fixed simple interest; **no** partial repayment, **no** early interest discount:
    - `interest = ceil(principal * apr_bps * duration_seconds / (10000 * 31536000))`
    - `collateral = ceil(principal * collateral_bps / 10000)`
    - Require `collateral >= principal + interest` for demo policies.
  - **LP NAV & Shares:**
    - `NAV = available_liquidity + outstanding_principal` (excludes `locked_collateral_total` and unearned interest).
    - Initial deposit: `shares = deposit_base_units`; subsequent deposits: `shares = floor(deposit * total_shares / NAV)`. Reject `shares == 0` and `< min_shares`.
    - Withdraw: `amount = floor(shares * NAV / total_shares)`; require `available_liquidity >= amount` and `>= min_amount`.
    - Handle `NAV == 0` / `total_shares == 0` explicitly without division by zero.
    - Interest recognized into `available_liquidity` **only on repayment or default settlement**.
  - **Borrow Flow:** Validate pool `available_liquidity >= amount`, quote vs `max_collateral`/`max_interest` slippage caps -> call `controller.authorize_and_reserve(...)` -> transfer collateral from `borrower` to market -> transfer `principal` to `borrower` -> update `available_liquidity`, `outstanding_principal`, `locked_collateral_total`, record `Loan` -> emit event.
  - **Repay Flow:** `borrower.require_auth()` -> load `Active` loan -> transfer `principal + interest` from `borrower` -> update pool & mark `Repaid` -> return `collateral` to `borrower` -> call `controller.release(...)` -> emit event.
  - **Default Flow (Permissionless after `due_at`):** Check `ledger_timestamp >= due_at` and `Active` status -> seize `min(collateral, principal + interest)` into pool, return surplus (`collateral - debt`) to `borrower`, mark `Defaulted` -> call `controller.release(...)` -> emit event. Document race: if repay happens after `due_at` before `settle_default`, first successful terminal tx wins.
  - **Invariants & Reentrancy:** `token_balance >= available_liquidity + locked_collateral_total` (strictly exclude unsolicited donations from share pricing); `sum(lp_shares) == total_shares`; `outstanding_principal == sum(active_loan.principal)`. Use checks-effects-interactions compatible with atomic subcalls, verify Soroban runtime reentrancy rules, avoid callbacks/cycles, and **never swallow failed subcalls**. Pause halts new borrows/deposits while keeping `repay` and `settle_default` operational.

### Execution & State Diagrams

```mermaid
sequenceDiagram
  participant B as Borrower
  participant M as Lending Market
  participant C as Credit Controller
  participant R as Registries
  participant V as ZK Verifier
  participant T as Test SAC
  B->>M: borrow(borrower, amount, limits, proof, signals)
  M->>C: authorize_and_reserve(market, loan_id, borrower, amount, proof, signals)
  C->>R: check active root & active policy
  C->>V: verify(proof, signals)
  C->>C: consume nullifier, reserve exposure, snapshot allowance
  M->>T: transfer collateral (Borrower -> Market)
  M->>T: transfer principal (Market -> Borrower)
  M->>M: persist Active Loan & emit event
```

```mermaid
stateDiagram-v2
  [*] --> Active: atomic borrow
  Active --> Repaid: full principal + interest repaid
  Active --> Defaulted: timestamp >= due_at & collateral settled
  Repaid --> [*]
  Defaulted --> [*]
```

---

## 10. Caatinga Orchestration, Deployment & Friction Log

- **Configuration (`caatinga.config.ts`):** Define topological deployment order:
  1. `credential-registry`
  2. `policy-registry`
  3. `zk-verifier`
  4. `credit-controller`
  5. `lending-market` Instance A (**Market A**)
  6. `lending-market` Instance B (**Market B**)
  *(+ P1 `advance-market` if implemented)*
- **Workflow & Commands (verify exact flags via `ctg --help` at M0):**
  - ZK build/deploy via `ctg zk init` / `ctg zk build` (or ADR-documented Circom build + Caatinga verifier deploy/artifact tracking).
  - Post-deploy dependency linking via `ctg wire` (initializing contracts, registering Market A & Market B in `credit-controller`, setting market owners in `policy-registry`, pinning dependencies).
  - Consistent `ctg status` check on Testnet after deployment and wiring.
  - Generate TypeScript frontend bindings cleanly into `sdk/bindings/` (zero manual contract ID copying anywhere in scripts or frontend).
- **Deployment Manifest (`deployments/testnet/...`):** Records `network`, `contractIds`, `codeHashes` (WASM hashes), `versions`, `dependencyAddresses`, `deploymentTxHashes`, `circuitHash`, `vkHash`, `timestamp`, `toolVersions`. Never store signing secrets.
- **Script Safety:** `scripts/{bootstrap,deploy,seed,demo,verify-artifacts}` MUST verify target network before signing, be idempotent or fail loudly on incompatible deployments, separate `deployer`, `admin`, `issuer`, `lp`, and `borrower` accounts, verify WASM hashes post-deploy, and keep local vs testnet manifests separate.
- **Required Track Deliverable — `docs/CAATINGA_FRICTION_LOG.md`:** Continuously log every real developer friction point encountered with `ctg` (Windows issues, dual-instance deployment of `lending-market`, `ctg zk` limitations, `ctg wire` syntax/ergonomics, `ctg status` quirks, binding generation) with exact command, error/behavior, impact, and workaround/ADR link.

---

## 11. Frontend V2 Specification & Mandatory Security Lab

- **Stack:** Next.js + TypeScript + Tailwind/shadcn (dark neutral palette with violet accents, accessible, mobile responsive) + pinned `@stellar/freighter-api` + generated Caatinga bindings / typed RPC adapter.
- **Canonical Routes (V2):**
  - `/` — Protocol Overview (live fetched metrics, loading/error/empty states — never fabricated TVL).
  - `/passport` — Local JSON Credential Import, commitment/local secret handling, issuer trust vs cryptographic validity preview, private attributes behind explicit reveal toggle, public privacy leakage warning.
  - `/markets` — Both Market A & Market B pools, available liquidity, policy terms, wallet network indicator.
  - `/markets/[id]` — Deposit / Withdraw LP shares + Borrow flow for specific market.
  - `/borrow` — Unified Borrow Studio: `quote -> proof -> local verify -> simulate -> sign -> submit -> confirm` (changing `amount`, `borrower`, `market`, `nonce`, `policy`, or `epoch` automatically invalidates cached proof).
  - `/portfolio` — Active & terminal loans (`Active`/`Repaid`/`Defaulted`), due dates, locked collateral, fixed interest, `Repay` action (plus `/loans` redirect/alias).
  - `/proof` — Proof Studio: artifact SHA-256 hashes, 11 public signals inspection table, proving time, local verification check (never logs or uploads private witness).
  - `/security-lab` — **MANDATORY P0 Security Lab:** Predefined synthetic adversarial test cases (`valid proof`, `corrupted proof`, `replay`, `wrong borrower`, `excessive aggregate exposure`, `revoked root`, `old policy`, `unauthorized market`). Runs real RPC simulation or isolated testnet transactions (explicit user signing consent required); labels **Simulation** distinctly from **On-Chain Execution**; shows expected vs observed outcome, typed error enum, tx hash (only if submitted), CPU/resource usage, and before/after state. **Never fabricates success or rejection.**
  - `/protocol` — Deployment & Protocol Explorer (plus `/explorer`, `/demo` redirects/aliases): Manifest-derived dependency graph, contract IDs, code/WASM hashes, VK hash, wiring status, real Stellar Expert / RPC explorer links. Unknown fields display `Unavailable`.
- **Key Components & Services:**
  - Components: `WalletButton`, `NetworkBanner`, `PassportCard`, `CredentialImport`, `PrivacyDisclosure`, `MarketCard`, `LoanQuote`, `ExposureMeter`, `ProofWorkerPanel`, `PublicSignalsTable`, `TransactionStatus`, `LoanTable`, `LiquidityForm`, `DeploymentGraph`, `ErrorBoundary`.
  - Hooks/Lib: `useWallet`, `useMarket`, `useExposure`, `useLoans`, `useProof`, `useTransaction`; `rpc.ts`, `wallet.ts`, `amounts.ts`, `manifest.ts`, `proof-codec.ts`, `errors.ts`.
- **Proving Worker & Security Hygiene:**
  - `apps/web/workers/prover.worker.ts` runs `snarkjs` off main thread with explicit progress states (`loading artifacts`, `computing witness`, `proving`, `local verification`, `ready`, `failed/cancelled`).
  - Fetch `.wasm` and `.zkey` verified against pinned SHA-256 hashes; cache public artifacts only; best-effort worker memory cleanup on exit (never falsely claim secure memory erasure in JS).
  - **NEVER** prompt for seed phrase; **NEVER** log private witness to console, URL params, telemetry, server actions, crash reports, or RPC requests.
  - **Network Guard:** Block signing if Freighter is not on configured Stellar Testnet; prevent double submission while pending; on timeout, query tx status before retry; refresh chain state after confirmation.

---

## 12. Testing, Authorization, Invariants & Verification Matrix

### Makefile Targets (Wrapper Commands — Verify Underlying CLI Before Implementing)
`bootstrap`, `build`, `test`, `test-circuit`, `test-security`, `deploy-testnet`, `wire`, `seed`, `demo`, `benchmark`, `frontend`, `verify-artifacts`.

### Suggested Coverage Targets & Mandatory Quality Rules
- Suggested counts (report **actual** executed counts, random seeds, exit codes; **coverage & correctness override raw count**): ~80 contract tests, ~25 circuit cases, ~20 integration cases, ~20 adversarial cases, ~20 golden vectors, up to **10,000** randomized invariant sequences (run full 10k against pure-Rust reference model + maximum feasible runtime count on full Soroban `Env`, and report exact numbers).
- **CI Gates:** `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, Rust unit/integration/auth/invariant tests, circuit tests (actual proof generation + verification, not witness-only), TypeScript `typecheck`, `lint`, `build`, and browser smoke tests. Keep testnet signing keys out of untrusted PR CI.

| Layer | Mandatory Test Cases |
|---|---|
| **Circuit** | Valid witness; wrong Merkle sibling/direction/root; modified income/debt/assets/allowance; expiry boundary (`==` vs `-1`); DTI exact equality and `+1` over; zero income; `amount == 0` / `> max_principal` / `> allowance`; wrong `policy_hash`; wrong `market_binding`/`borrower_binding`/`domain`/`nonce`; out-of-range values & field wrap attempts; **mutating each of the 11 public signals individually rejects existing proof**. |
| **Encoding** | Rust / TS / Circom golden vectors for Poseidon, XDR `address_binding`, `credit_domain`, `proof_domain`, `policy_hash`, field endianness, 11-signal array order, proof serialization; reject malformed / non-canonical scalars & curve points. |
| **Credential Registry** | Unauthorized issuer/admin; duplicate root/version; root rotation & revocation; retired root reactivation blocked; expired root; disabled issuer; missing/archived state fails closed. |
| **Policy Registry** | Invalid bounds; unauthorized update; immutable historical versions; active version switch; market mismatch. |
| **ZK Verifier** | Real valid proof accepted; corrupted proof rejected; wrong VK rejected; wrong signal count rejected; malformed points/non-canonical scalars rejected; changed public inputs rejected; **real Testnet on-chain acceptance & on-chain rejection evidence**. |
| **Credit Controller** | Unregistered market; forged market address; missing `borrower` auth; missing `market` auth; same-market replay; cross-market replay; wrong amount; stale epoch/root/policy; aggregate limit exact boundary (`== allowance`) and `+1`; duplicate reservation; unauthorized release; double release; disabled market (blocks borrow, allows release); allowance reduction below active exposure; renewal retains existing exposure. |
| **Lending Market** | Initial & subsequent LP deposits; rounding (`ceil` debt/collateral, `floor` shares/withdraw); zero NAV/supply guards; insufficient liquidity; slippage violations; collateral transfer failure; disbursement failure; full repay; double repay; early default rejection; default surplus return; withdrawals cannot touch locked collateral; donation exclusion/sync; paused borrow; repay/default operational while paused. |
| **Integration** | Two independent markets sharing one controller; `3000 (A) + 2500 (B)` accepted, `5000 (B)` rejected under `10000` allowance; repay `3000 (A)` then fresh `5000 (B)` accepted; failed SAC transfer rolls back nullifier & exposure atomically; old V1 loan survives V2 policy upgrade unchanged; independent market state. |
| **Frontend** | Wallet rejection; wrong network guard; malformed credential JSON; worker failure; artifact SHA-256 mismatch; stale quote invalidates cached proof; RPC timeout recovery; invalid proof handling; WCAG accessibility & mobile layout. |
| **Deployment** | Clean-room deploy from zero; artifact dependency resolution; `ctg wire` permissions; `ctg status` consistency; manifest verification; idempotent/safe rerun; zero hardcoded contract IDs. |

### Strict Authorization & On-Chain Rejection Rules
- **No `mock_all_auths` shortcuts for security claims:** Use mocked auth only for isolated arithmetic/setup. Adversarial & integration tests MUST verify **exact Soroban invocation auth trees** (`env.auths()` / real `require_auth` expectations) across `Market -> Controller -> Verifier` and `Market -> SAC`.
- **On-Chain Invalid Proof Evidence:** If RPC simulation blocks submitting an invalid proof, capture a safe on-chain invocation where the verifier actually executes and returns `false` / rejects on-chain (or submit a pre-estimated tx cleanly where permitted without harming testnet accounts), recording exact network, contract ID, tx hash, ledger, status, and expected/observed result. **Never label RPC simulation rejection as on-chain rejection.**

### Stateful Property Invariants
Model controller + both markets in a reference state machine across randomized sequences (`deposit`, `withdraw`, `borrow`, `repay`, `settle_default`, `rotate_root`, `upgrade_policy`, failed auth, time advance) and verify after **every step**:
1. `controller.exposure == sum(active_reservations.principal) == sum(market_exposures)`.
2. No newly approved reservation exceeds current authenticated allowance.
3. Consumed `nullifier` is **never** accepted again.
4. Terminal loans (`Repaid`, `Defaulted`) are immutable.
5. `market.locked_collateral_total == sum(active_loans.collateral)`.
6. `market.outstanding_principal == sum(active_loans.principal)`.
7. `market.total_shares == sum(lp_shares)`.
8. `sac.balance(market) >= available_liquidity + locked_collateral_total`.
9. Failed transactions preserve 100% of prior state across all contracts.
10. Policy upgrades never alter existing active loan terms.

---

## 13. Threat Model, Composability Risks & Storage TTL

- **Protected Assets:** Private witness (`income`, `debt`, `assets`, `subject_secret`), issuer root authority, `.zkey` integrity, on-chain VK, SAC token custody, exposure ledger, historical policy versions, deployment/admin keys.
- **Threat Actors:** Dishonest borrower (over-borrowing, replay, malformed proofs), proof copier/front-runner, malicious or compromised market, compromised issuer/admin, malicious frontend/artifact CDN, passive RPC observer.
- **Core Mitigations:** Borrower-generated commitment (`subject_secret` never leaves client), authenticated Merkle roots, domain + market + borrower + amount + policy + epoch nullifier binding, atomic controller reservations, checked `i128` math, admin-restricted market wiring, immutable policy snapshots, SHA-256 pinned artifacts, local Web Worker proving, persistent storage + TTL extension.
- **Documented Residual Risks & Limitations:**
  1. Synthetic issuer truthfulness & off-chain identity uniqueness are trusted.
  2. Credential sharing (selling/lending private secret + envelope) cannot be prevented purely on-chain.
  3. Public `credit_id` links borrowing activity across participating markets; public `allowance` & `amount` reveal financial lower/upper bounds.
  4. Wallet addresses, tx timings, and metadata are public on Stellar ledger.
  5. P0 trusts approved market contract code for settlement truth (`release` honesty).
  6. Groth16 trusted setup trust assumption; admin key compromise risk; browser compromise / JS memory side-channel risks.
  7. External off-protocol debts are invisible; ZK eligibility does not guarantee repayment.
  8. Same-asset collateral is a deliberate demo simplification, not economically viable underwriting.
- **Composability & Reentrancy (Required for Track A + `docs/COMPOSABILITY.md`):**
  - Document exact Soroban runtime reentrancy semantics after verifying `soroban-sdk` docs.
  - Eliminate cyclic cross-contract call graphs (`Market -> Controller -> Registries/Verifier`; never `Controller -> Market`).
  - Handle dependency upgrades (policy versions vs controller pinning vs market registration governance) without breaking active loans or migrating exposure dangerously.
- **Storage TTL & Archival Strategy:**
  - All critical state (`loans`, `reservations`, `exposure`, `consumed_nullifiers`, `roots`, `policies`, `lp_shares`) MUST use `Persistent` storage.
  - Extend TTL on every read/write and provide maintenance/restoration checks before execution. **Fail closed** on missing/archived state; never recreate zeroed nullifier/exposure records silently.

---

## 14. Synthetic Demo Data, 10-Step Demo Flow & Video Script (<= 3 Min)

### Canonical Demo Numbers (convert to SAC base units, e.g. `10^7`)
- **Synthetic Borrower:** `income = 8000`, `monthly_debt = 960` (`12%` DTI = `1200 bps`), `assets = 50000`, `allowance = 10000`.
- **Market A (Conservative):** `min_income = 5000`, `max_dti_bps = 2000` (20%), `min_assets = 20000`, `collateral_bps = 13000` (130%), `apr_bps = 500` (5%), `duration = 90 days`, `max_principal = 10000`.
- **Market B (Flexible):** `min_income = 2500`, `max_dti_bps = 3500` (35%), `min_assets = 10000`, `collateral_bps = 15000` (150%), `apr_bps = 800` (8%), `duration = 180 days`, `max_principal = 10000`.
- **Policy V2 Upgrade Demo (Market B or A):** Tighten e.g. `min_income` or `apr_bps` / `max_dti_bps` so V1 proofs for new borrows are rejected while active V1 loans repay under original snapshotted terms.

### Mandatory 10-Step Live Demo Narrative (Fit Into <= 3:00 Video!)
1. Show borrower-generated commitment + private synthetic credential issued locally (no secret sent to issuer).
2. Import credential in `/passport` and generate local ZK proof in Web Worker (inspect 11 public signals, verify witness stays off RPC).
3. Borrow **`3000`** on **Market A** and **`2500`** on **Market B** using two distinct proofs (show real SAC transfers + `ExposureMeter = 5500 / 10000`).
4. Generate a **valid proof for `5000`**: show verifier accepts cryptographically, **controller rejects** because remaining allowance is `4500`.
5. Show Security Lab / Testnet evidence for **corrupted invalid proof rejection** and **consumed-nullifier replay rejection** separately.
6. **Repay** `3000` (+ fixed interest) on **Market A**: verify global exposure drops by exactly `3000` (to `2500`) and locked collateral returns.
7. Generate fresh proof for **`5000`** and borrow successfully on **Market B** (`exposure = 7500 / 10000`).
8. Activate stricter **Policy V2**: reject old V1 policy proof for new loans while preserving and repaying existing V1 loans unchanged.
9. Show **Caatinga deployment graph** (`/protocol`), generated `caatinga.artifacts` / manifest, `ctg wire` evidence, consistent **`ctg status`** output, and real Stellar Testnet explorer tx hashes.
10. Show Security Report, Benchmark metrics, and honest limitations disclosure.

---

## 15. Optional P1 Extensions (Begin ONLY After All P0 Gates Pass)

1. **P1-A: Confidential Allowance V2 Circuit (Sec. 23):**
   - Separate circuit + versioned verifier + `exposure_version` monotonic counter on `CreditController`.
   - Public signals replace `allowance` with `(current_exposure, exposure_version)`; circuit proves `current_exposure + amount <= private_allowance`.
   - Add race, concurrent-borrow, version-overflow, and cross-version replay tests. Never retroactively convert public allowances without coherent migration.
2. **P1-B: Independent `advance-market` Adapter (Sec. 24):**
   - Separate 6th custom contract implementing fixed short-term flat-fee advance reusing `crates/zekcap-sdk` and wired via Caatinga into existing `CreditController` without migrating state.
3. **P1-C: Issuer Rotation & Published Reusable SDK.**

---

## 16. Milestones & Exit Gates (`M0` – `M9`)

Each milestone requires inspecting repo state, running tests, and updating `PROGRESS.md` with exact commands, output summaries, and artifact paths.

| Gate | Target (7-Day / 14-Day) | Mandatory Acceptance Evidence |
|---|---|---|
| **M0: Feasibility** | Day 1 / D1–2 | Installed & pinned versions in `docs/TOOLCHAIN.md`; `ctg --help` / `ctg zk` / `ctg wire` / `ctg status` inspected; `docs/adr/0001-...`; **real Groth16 BN254 verifier deployed on Testnet accepting a valid proof & rejecting an invalid proof**; Caatinga dual-instance deployment & wiring verified. |
| **M1: Encoding** | Day 1 / D2 | Deterministic cross-language golden vectors (`Rust <-> TS <-> Circom`), canonical XDR address-binding, domain hashes, scalar reduction, malformed input rejection. |
| **M2: Circuit & Setup** | Day 2 / D2–4 | Original `CreditAuthorizationV1` circuit, verified signal order vs ABI, trusted setup ceremony hashes, `apps/issuer` commitment flow, all circuit negative/mutation tests passing with **real proofs**. |
| **M3: Registries & Verifier** | Day 3 / D3–5 | `credential-registry`, `policy-registry`, `zk-verifier` implemented; explicit auth tree, monotonic root/policy rotation, non-canonical scalar/point rejection tests passing. |
| **M4: Controller** | Day 3–4 / D5–7 | `credit-controller` global/per-market exposure, replay prevention, allowance reduction rules, rollback on failure, persistent TTL tests passing. |
| **M5: Markets & Invariants** | Day 4 / D7–9 | `lending-market` complete lifecycle, two independent instances + real SAC integration tests (`3000+2500`, reject `5000`, repay, accept `5000`), auth-tree tests without `mock_all_auths`, stateful property-invariant suite passing. |
| **M6: Caatinga Orchestration** | Day 5 / D9–10 | Clean-room deployment via `caatinga.config.ts` & `ctg wire`, consistent `ctg status` output, generated bindings, `seed` script, V1->V2 policy upgrade demo on Testnet, **no manual contract IDs**. |
| **M7: Security & Docs** | Day 5–6 / D10–12 | Attack matrix executed, TTL/archival restoration verified, `THREAT_MODEL.md`, `COMPOSABILITY.md` (with upgrade & reentrancy analysis), `ECONOMICS.md`, `CAATINGA_FRICTION_LOG.md`. |
| **M8: Frontend & Security Lab** | Day 6 / D11–13 | All 9 canonical Next.js routes live against real Testnet contracts via Freighter + Web Worker prover; **Security Lab** distinguishing simulation vs on-chain results; `/protocol` reading manifest dynamically. |
| **M9: Submission & Benchmarks** | Day 7 / D13–14 | Measured `BENCHMARKS.md` (constraints, `.zkey`/WASM sizes, proof bytes, browser p50/p95 with hardware/browser/warmup, Soroban CPU/mem/fees, deploy & confirm latency), clean CI pass, Testnet tx evidence, **<= 3 min demo video**, `README.md`, submission pitch. |

---

## 17. Benchmarks, Deliverables & Definition of Done

### Benchmark Report Requirements (`docs/BENCHMARKS.md` & `benchmarks/`)
Measure and report **only real, reproducible numbers** (include exact commands, hardware specs, browser version, sample size, warmup count):
- R1CS constraint count & Merkle depth
- Proving `.wasm` & `.zkey` sizes + serialized proof byte length
- Browser proving latency `p50` / `p95` (aspiration `< 5s`, never fabricated)
- On-chain verifier CPU instructions, memory bytes, and stroop fees
- Full `borrow` and `repay` resource profiles
- Compiled contract WASM sizes
- End-to-end deployment time & transaction confirmation latency
- Exact test counts per layer & invariant sequence counts + RNG seeds

### Final Submission Pitch (Adaptable to Form)
> **ZekCap** is a privacy-preserving credit coordination layer for Stellar DeFi. Borrowers prove authenticated financial eligibility without disclosing income, debt, or assets. Independent lending markets consume a shared credit controller that prevents aggregate borrowing beyond an authenticated allowance. Original zero-knowledge circuits, atomic Soroban cross-contract execution, and Caatinga-managed multi-contract deployments make verifiable financial privacy a composable protocol primitive.

### Final Definition of Done (Cross-Track Verification)
1. **Track A + Track B Core:** Original ZK circuit with genuine witness privacy; Caatinga ZK workflow (or documented ADR alternative) + verifier deployed via Caatinga; valid AND invalid proof on-chain evidence + automated invalid-proof rejection test; `>= 3` custom contracts (5 codebases, 6 custom instances) with real cross-contract calls, topological deployment order, `caatinga.config.ts`, `ctg wire` evidence, consistent `ctg status` output, cross-contract authorization tests, and composability/upgrade/reentrancy analysis.
2. **End-to-End Cleanliness:** Clean checkout reproducible setup works on Testnet; **zero manual contract ID copying** anywhere; **zero secrets in git**; all P0 tests pass (`cargo fmt`, `clippy -D warnings`, Rust, circuit, frontend, browser smoke); frontend interacts with real Testnet contracts; **Caatinga friction log** complete; **<= 3 min demo video** recorded; README honestly lists limitations and separates completed features from roadmap.
3. **Final Agent Report Requirement:** Must list exact implemented features, exact commands executed, actual test results/counts, known bugs, deviations/ADRs, remaining blockers, and exact artifact/manifest/tx-hash locations.

---

## 18. Immediate First Action (M0 Execution)

1. Inspect workspace state (`ZekCap/`) and verify `PROGRESS.md`, `docs/CAATINGA_FRICTION_LOG.md`, and `docs/RESEARCH_REPORT.md` exist.
2. Install missing CLI dependencies (`stellar`, `@caatinga/cli`, `circom` manually on Windows `PATH`, `snarkjs`, `cargo-scout-audit`) and record exact pinned versions + `ctg --help` / `ctg zk --help` / `ctg wire --help` / `ctg status --help` outputs in `docs/TOOLCHAIN.md`.
3. Confirm Soroban Protocol version on Stellar Testnet (`getNetwork` — Protocol 25/26/27+) and run the **M0 Feasibility Spike**: deploy the BN254 Groth16 verifier via Caatinga, test `ctg wire` with dual market instances (`marketA`, `marketB`), verify real on-chain valid acceptance and invalid rejection, and verify Poseidon parameter compatibility (`circomlib` vs `stellar/rs-soroban-poseidon`).
4. Create `docs/adr/0001-bn254-and-caatinga-orchestration.md` before building `crates/protocol-types` and `CreditAuthorizationV1`.

---

## 19. Research-Hardened Engineering Refinements (76 Verified Sources)

All rules below are derived directly from the 5-iteration technical research audit recorded in [docs/RESEARCH_REPORT.md](./docs/RESEARCH_REPORT.md) and are **normative** for implementation:

### 19.1 Curve, Caatinga ZK Workflow & Poseidon Compatibility
- **Verified Caatinga Constraint:** `Dione-b/caatinga` (`docs/zk.md`) restricts `ctg zk` to **`curve: "bls12381"` only** (`BN254` fails `ctg zk` config validation) and requires manual `circom` binary installation on `PATH` on Windows. Meanwhile, `circomlib` Poseidon constants are tuned for **BN254** (compiling under `-p bls12381` silently reduces constants mod BLS12-381, mismatching `circomlibjs`).
- **Normative Resolution for ZekCap:** Keep **BN254** (`circom` + `snarkjs` + `circomlib`) paired with `stellar/rs-soroban-poseidon` (BN254 `T = 2..6` matching `circomlib`) and Soroban Protocol 25/26 native host functions (`CAP-0074`, `CAP-0075`, `CAP-0080`). Deploy, wire (`ctg wire`), status-check (`ctg status`), and generate TS bindings for `zk-verifier` through `caatinga.config.ts` just like all other contracts, and document the justified BN254 workflow in `docs/adr/0001-bn254-and-caatinga-orchestration.md` and `docs/CAATINGA_FRICTION_LOG.md` (explicitly allowed by Track B rules).
- **Protocol 26 (`CAP-0080`) Acceleration:** Check Testnet protocol version at M0; when `soroban-sdk` exposes `bn254.g1_msm()` (Protocol 26+), prefer `g1_msm` for the 11-input `vk_x` linear combination to cut CPU instructions well below ~29M (`100M` mainnet per-tx limit).

### 19.2 Canonical Scalar Bounds (`n` vs `n + r` Replay Prevention)
- **Verified Host Trap (`soroban-examples` PR #396 & `CryptoHazmat` docs):** `Bn254Fr::from_bytes` and `poseidon_permutation` **silently reduce 32-byte / `U256` inputs modulo `r`**. Submitting `nullifier + r` passes Groth16 verification for the same proof while presenting different raw bytes to storage guards.
- **Mandatory Guard:** Define `R_BE` (`0x30644e72e131a029b85045b68181585d2833e84879b9709143e1f593f0000001`) in shared `crates/protocol-types` and enforce strict big-endian `< R_BE` on **every one of the 11 public signals** in **both** `zk-verifier` and `credit-controller` BEFORE field conversion, Poseidon hashing, or storage indexing. Include explicit `rejects_non_canonical_n_plus_r` tests.

### 19.3 Exact Byte Serialization (`snarkjs` <-> Soroban BN254)
- **Verified Layout (`edenbd1/semaphore-stellar`):**
  - `Bn254G1Affine` (64 bytes): `be32(X) || be32(Y)` (uncompressed big-endian; `[0u8; 64]` = point at infinity).
  - `Bn254G2Affine` (128 bytes): `be32(X[1]) || be32(X[0]) || be32(Y[1]) || be32(Y[0])` (**Fp2 imaginary coefficient first**, EVM EIP-197 layout).
  - `Bn254Fr` / Public Signals (32 bytes): big-endian `be32(dec)`, strictly `< R_BE`.
- **Rust Test Vectors:** Because `Bn254Fr` lacks `FromStr`, generate Rust test constants programmatically from `BigInt` via `scripts/gen-test-vectors.mjs` (never hand-transcribe 77-digit scalars).

### 19.4 Verifier Packaging & Anti-Desync Hygiene
- `contracts/zk-verifier/Cargo.toml` MUST declare `crate-type = ["cdylib", "rlib"]` and gate `#[contract]` / `#[contractimpl]` behind `#[cfg(feature = "build-contract")]` (or equivalent library feature) so sibling contracts can execute the real `zk-verifier` in `cargo test` without leaking a duplicate `verify` export.
- **Anti-Desync Check:** Never rely on `ctg deploy` alone after rebuilding proving keys (since `ctg deploy` skips already-deployed contract IDs). Scripts MUST verify deployed WASM/VK hashes against repo artifacts and invoke `ctg upgrade zk-verifier --if-changed` + regenerate test vectors when keys change.
- **CLI Alias Guard:** `ctg invoke` misparses huge bare decimal strings as Stellar identity aliases (`CAATINGA_ADDRESS_ALIAS_UNRESOLVED`); escape bare integers (`\123...`) or invoke via TypeScript SDK (`@caatinga/core` / `@stellar/stellar-sdk`).

### 19.5 Cross-Contract Auth, SAC Safety & Reentrancy Hardening
- **Direct `SAC.transfer` Over `transfer_from`:** `lending-market` MUST pull borrower collateral via `sac.transfer(&borrower, &market, &collateral)` inside the borrower's Soroban authorization tree (avoiding `transfer_from` + lingering `approve` allowances per CoinFabrik / Aquarius audit `[I-3]`).
- **Concurrent Borrow Auth Tree Safety:** In `credit-controller.authorize_and_reserve`, authenticate the calling market via `market.require_auth()` (direct caller check) and authenticate the borrower via `borrower.require_auth_for_args(...)` bound to `(market, borrower, amount, signals)` (or derive deterministic `loan_id` from `(market, borrower, nonce)` / `nullifier`) so concurrent same-ledger transactions do not race on monotonic `next_loan_id` inside signed sub-invocations.
- **Caatinga Single-Invoker Browser Boundary:** Because `@caatinga/client` supports single-invoker browser signing (`CAATINGA_MULTI_AUTH_REQUIRED` on multi-signer `signAuthEntry`), keep user-initiated `borrow` / `repay` / `deposit` / `withdraw` flows single-wallet-signed (`Market` uses contract auth to call `Controller`). Where custom XDR assembly/test tampering is needed (e.g., Security Lab or on-chain invalid-proof submission), use `@stellar/stellar-sdk` directly.
- **Arithmetic & Static Audit:** Always validate `amount > 0` and `balance >= amount` explicitly before `i128::checked_sub` (`Codespect SRB-TOK-01`), handle SEP-41 `MuxedAddress` / SAC issuer assumptions (`AUTH_CLAWBACK_ENABLED`, `AUTH_REVOCABLE`, `CAP-77`), and run `cargo scout-audit` (`CoinFabrik/scout-soroban`) alongside `cargo clippy -- -D warnings`.
- **Reentrancy Statement (`docs/COMPOSABILITY.md`):** Cite Soroban host's synchronous prohibition of cross-contract reentrancy (only custom account `__check_auth` can re-enter), while enforcing checks-effects-interactions and single admin-registered SAC to eliminate stale cross-contract reads and untrusted return risks.

### 19.6 Storage TTL & Archival Strategy
- **Reads Do NOT Extend TTL:** Every mutating entrypoint (and explicit maintenance helper) MUST invoke `extend_ttl(threshold, extend_to)` on both `Instance` storage and all touched `Persistent` keys (`exposure`, `market_exposure`, `reservations`, `consumed_nullifiers`, `loans`, `lp_shares`, `roots`, `policies`), validating extension targets against `max_live_until_ledger()`.
- Never store security-critical state in `Temporary` storage; never rely on TTL expiry as an access-control deadline (check explicit ledger `epoch` / `due_at` / `valid_until`).
- Frontend RPC client MUST inspect `rpc.Api.isSimulationRestore(sim)` and surface `restorePreamble` cleanly with an explicit one-time `RestoreFootprintOp` UX if entries archived after idle periods.

### 19.7 Browser Proving (`snarkjs`), Wallet (`Varial` / `Freighter`) & On-Chain Rejection Evidence
- **Worker Execution:** Inside `apps/web/workers/prover.worker.ts`, invoke `snarkjs.groth16.fullProve(..., { singleThread: true })` (or auto-fallback to `singleThread: true` when nested Worker Threads / `SharedArrayBuffer` COOP/COEP headers are absent) and `{ memorySize: 0 }` on witness calculation if needed.
- **Artifact Validation:** Before passing fetched `.wasm`/`.zkey` buffers to `snarkjs`, verify HTTP `200`, `.wasm` magic bytes (`0x00 0x61 0x73 0x6d` — catching HTML 404 fallback responses), and exact SHA-256 digest against the manifest.
- **Wallet SDK Guard:** Support `@stellar/freighter-api` / `@stellar/varial-sdk`, explicitly check `result.error`, guard network passphrase, and **verify `result.signerAddress === expectedAddress`** after `signTransaction()` (prevents silent account-switch mismatch inside extension popup).
- **Real On-Chain Invalid Proof Capture:** Because `simulateTransaction` blocks transactions that panic/fail during simulation, capture Track B's mandatory on-chain rejection proof evidence by either (a) invoking `zk-verifier.verify(...)` returning `false` on-chain or (b) assembling resources/footprint from a valid borrow simulation (with sufficient instruction leeway) and tampering proof/signal bytes prior to signing & `sendTransaction`, recording the real Testnet `txHash` and ledger. Never label RPC simulation rejection as on-chain rejection.

### 19.8 Showstopper Prevention Rules (Arithmetic, XDR, Config & Operations)
- **`rs-soroban-poseidon` 5-Input Arity Cap (`T = 2..6`):** `stellar/rs-soroban-poseidon` Poseidon supports **only 1 to 5 inputs per call** (`T = 2..6`), whereas `circomlib` lacks `Poseidon2`. Therefore, multi-field hashes (`leaf` = 8 fields, `nullifier` = 8 fields, `policy_hash` = 9 fields) MUST be constructed via **2-layer / chained Poseidon calls of `<= 5` inputs each** (e.g., `h1 = Poseidon5(...)`, `h2 = Poseidon5(...)`, `final = Poseidon2(h1, h2)`), guaranteeing 100% parity between `circomlib`, `circomlibjs`, and on-chain `rs-soroban-poseidon`.
- **Exact `ScVal::Address` XDR Tagging:** In Rust, `address.to_xdr(&env)` serializes a full **`ScVal::Address(ScAddress)`** (not raw `ScAddress` and not the 32-byte payload). TypeScript `address-binding` MUST serialize `xdr.ScVal.scvAddress(Address.fromString(addr).toScAddress()).toXDR()` and test both `G...` and `C...` golden vectors at M1.
- **80-Bit DTI Multiplication Width in Circom:** Because `income` and `monthly_debt` are up to `64 bits` and `max_dti_bps` / `10000` are up to `16 bits`, products `monthly_debt * 10000` and `income * max_dti_bps` reach **80 bits**. DTI comparison (`LessEqThan`) and operand range checks MUST use **`>= 80`-bit comparators** (`LessEqThan(80)`), never `64`-bit comparators (which overflow cleanly on realistic 7-decimal SAC balances).
- **Dual-Instance `lending-market` in `caatinga.config.ts` & One-Way Cargo DAG:** Verify at M0 how `caatinga.config.ts` handles two distinct keys (`marketA`, `marketB`) pointing to the same `lending-market` WASM/path (for `ctg build`, `ctg deploy`, `ctg wire`, `ctg generate`), and keep Cargo dependencies strictly **acyclic** (`crates/protocol-types` + `crates/interfaces` `#[contractclient]` -> registries/verifier -> `credit-controller` -> `lending-market`; `credit-controller` MUST NEVER depend on `lending-market`). Also keep compiled WASM sizes strictly under Soroban's contract limit and build with `stellar contract build` (`wasm32v1-none`, `stellar-cli` major >= `soroban-sdk` major).
- **UTC Midnight `Epoch` Boundary & `cargo test` Timestamp Init:** Because `epoch = floor(timestamp / 86400)`, UI MUST warn borrowers when `< 120 seconds` remain before `00:00 UTC` (preventing proof-build vs tx-inclusion `StaleEpoch`), and all Rust tests MUST explicitly set `env.ledger().set_timestamp(...)` rather than leaving ledger time at default `0`.
- **Next.js + `snarkjs` Polyfills & Fallback:** Configure Next.js webpack fallbacks (`fs: false`, `path: false`, `os: false`) for browser bundles and verify `prover.worker.ts` builds cleanly in M8 Day 1 (keep `vite-react` / client-only route shell as verified Caatinga fallback if Turbopack/SSR causes bundler friction).
- **Submission & Operations Gate:** Confirm organizer cross-track eligibility, exact deadline, payout/KYC ownership with teammate, and budget dedicated rehearsal time so the demo video strictly obeys the **`<= 3:00` maximum length**.


