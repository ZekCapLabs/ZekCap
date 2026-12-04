# ZekCap: Privacy-Preserving DeFi Lending

ZekCap lets a borrower prove they qualify for a loan without putting their income, debt or assets on-chain. The proof is generated in the browser. Independent lending markets share one credit controller, so a borrower cannot take their full limit from every market at once. Lower-collateral tiers open only after repayment history is recorded on-chain.

Runs on Stellar Testnet (Protocol 30). Not audited. Test tokens only.

- **Live app:** https://zekcap.79-137-204-191.nip.io (Testnet, [Varial](https://varialwallet.com) wallet)
- **Repository:** https://github.com/integral-830/ZekCap
- **Demo video:** [V1 walkthrough, 1m59s](https://github.com/integral-830/ZekCap/releases/download/demo-v1.0/zekcap-demo-en.mp4). The V3 recording follows the script in [docs/DEMO.md](./docs/DEMO.md).

<p align="center">
  <a href="https://github.com/integral-830/ZekCap/releases/download/demo-v1.0/zekcap-demo-en.mp4">
    <img src="./docs/screenshots/zekcap-demo-preview.webp" alt="ZekCap demo video preview" width="100%" />
  </a>
</p>

### Contents

| | Section | What it covers |
|---|---|---|
| 01 | [ZekCap: Privacy-Preserving DeFi Lending](#zekcap-privacy-preserving-defi-lending) | Product introduction, live application and demo video |
| 02 | [Hackathon Submission & Compliance](#hackathon-submission--compliance) | Track A and Track B requirements with direct evidence |
| 03 | [Problem & Solution](#problem--solution) | Why ZekCap exists and its economic utility |
| 04 | [Protocol Architecture](#protocol-architecture) | V3 architecture and cross-contract interactions |
| 05 | [Zero-Knowledge Proof System](#zero-knowledge-proof-system) | Original circuits, guarantees and Caatinga workflow |
| 06 | [Live Testnet Evidence](#live-testnet-evidence) | Successful borrowing, repayment and proof verification |
| 07 | [Security & Adversarial Testing](#security--adversarial-testing) | Rejected attacks and automated tests |
| 08 | [Application Walkthrough](#application-walkthrough) | Screenshots and user onboarding |
| 09 | [Performance Benchmarks](#performance-benchmarks) | Measured cryptographic and execution performance |
| 10 | [Quickstart](#quickstart) | Minimal local setup and test instructions |
| 11 | [Documentation](#documentation) | Categorized technical documentation index |
| 12 | [Limitations & Trust Assumptions](#limitations--trust-assumptions) | Transparent disclosure of current limitations |
| 13 | [License](#license) | MIT and third-party licensing |

### Key documents

| Document | What it shows |
|---|---|
| [ACCEPTANCE_CRITERIA.md](./docs/ACCEPTANCE_CRITERIA.md) | Every bounty rule and deliverable with its evidence |
| [CAATINGA_FRICTION_LOG.md](./docs/CAATINGA_FRICTION_LOG.md) | Required deliverable: 12 entries of real `ctg` friction |
| [ctg-zk-transcript.md](./docs/evidence/ctg-zk-transcript.md) | `ctg zk init` and `ctg zk build` runs on this circuit |
| [ADR 0001](./docs/adr/0001-bn254-and-caatinga-orchestration.md) | Why the circuit is built on BN254 outside `ctg zk`, and what Caatinga still does |
| [THREAT_MODEL.md](./docs/THREAT_MODEL.md) | What the proofs guarantee, what they do not, residual risks |
| [DEPLOYMENT.md](./docs/DEPLOYMENT.md) | Clean-room deployment, contract IDs and WASM hashes |
| [v3-evidence.json](./deployments/testnet/v3-evidence.json) | Latest live Testnet run |
| [caatinga-status.md](./docs/evidence/caatinga-status.md) | `ctg status --strict` and `ctg smoke` for all 21 instances |
| [COMPOSABILITY.md](./docs/COMPOSABILITY.md) | Call graph, reentrancy, dependency upgrades |
| [BENCHMARKS.md](./docs/BENCHMARKS.md) | Measured constraints, proving time, on-chain cost |
| [Internal security assessment](./security/reports/SECURITY_AUDIT.md) | Tooling results and adversarial test matrix (not a third-party audit) |

---

## Hackathon Submission & Compliance

Full matrix with file links: [docs/ACCEPTANCE_CRITERIA.md](./docs/ACCEPTANCE_CRITERIA.md).

| Track A: Multi-Contract & Composable DeFi | Evidence |
|---|---|
| At least 3 contracts with real cross-contract calls | 13 codebases, 21 instances. A V3 borrow calls oracle router, tier policy registry, credit controller, vault and two token contracts in one transaction ([call graph](./docs/COMPOSABILITY.md#6-v3-call-graph-and-upgrade-notes-adr-0005)) |
| Deployment order and wiring in Caatinga config | [caatinga.config.ts](./caatinga.config.ts): `dependsOn`, `${contracts.*.contractId}` arguments, `postDeploy`, `postDeployRead` |
| `ctg deploy` and `ctg wire`, no manual contract IDs | [scripts/deploy.ts](./scripts/deploy.ts), [caatinga.artifacts.json](./caatinga.artifacts.json), [manifest.json](./deployments/testnet/manifest.json) |
| Consistent `ctg status` on Testnet | [caatinga-status.md](./docs/evidence/caatinga-status.md): 21 instances, all `fresh`, exit 0 |
| Cross-contract authorization tests | [authorization.rs](./tests/protocol-suite/tests/authorization.rs) (nested `MockAuth` trees), V3 auth trees in [lending-market-v3 tests](./contracts/lending-market-v3/src/tests.rs) and [credit-controller-v3 tests](./contracts/credit-controller-v3/src/tests.rs) |
| Composability risks: upgrades and reentrancy | [COMPOSABILITY.md](./docs/COMPOSABILITY.md) |

| Track B: Zero-Knowledge & Privacy | Evidence |
|---|---|
| Caatinga ZK workflow or a justified alternative | [ADR 0001](./docs/adr/0001-bn254-and-caatinga-orchestration.md), [ctg-zk-transcript.md](./docs/evidence/ctg-zk-transcript.md). Verifiers are deployed, wired and status-checked by Caatinga |
| Original circuit | [credit_authorization_v3.circom](./circuits/credit_authorization_v3.circom): 12,058 constraints, 18 public signals |
| Verifier on Testnet via Caatinga | `zkVerifierV3` `CANEGFTR72P7YDZ5GD3FWRARNY6HT6ZZJ42DROI6LYNTBLVMRCT5BSYZ` |
| Valid proof accepted and invalid proof rejected on-chain | `verify` returned [`true`](https://stellar.expert/explorer/testnet/tx/a91f919e2fd0a86b5d3ad9d18a09efad9d4cc172d65b53a49981af7e1efd4c21) and [`false`](https://stellar.expert/explorer/testnet/tx/f909846ad9599d0d9e9c40023b046c931feeca705bda280c652ea9abd0a4ef5f); 7 FAILED attack transactions below |
| Automated invalid-proof test | [zk-verifier-v3 tests](./contracts/zk-verifier-v3/src/tests.rs) mutate each of the 18 signals; [circuit tests](./circuits/tests/credit_authorization_v3.test.ts) |
| Threat model | [THREAT_MODEL.md](./docs/THREAT_MODEL.md) |

---

## Problem & Solution

On-chain lending today has two options. Overcollateralized loans need no identity but lock more value than they lend. Credit-based loans need the lender to see the borrower's finances, which on a public ledger means everyone sees them. A second problem: if each lender checks eligibility alone, one borrower can take the full limit from every lender.

ZekCap separates the two questions. Privacy decides eligibility: a zero-knowledge proof shows that income, debt-to-income and assets meet a market's policy, and only pass or fail reaches the chain. Financial backing decides capacity: collateral, a shared USD limit and recorded repayment history decide how much a borrower can take.

- **Private eligibility.** Income, debt and assets stay in the browser. The chain sees a credit ID, the requested amount and the tier.
- **One limit across markets.** `creditControllerV3` keeps one USD risk figure per credit ID across four asset markets and V1 debt. A valid proof is refused if it would push the total over the authenticated allowance.
- **Earned collateral discounts.** Quartz (150%) and Onyx (130%) are open to any passport. Sapphire (100%), Emerald (90%) and Diamond (70%) need on-time repayments recorded by the controller. Any late payment, default or liquidation blocks them.
- **Lenders choose their risk.** Each asset has a vault with a senior Lend tranche and a junior first-loss Cover tranche.

Economics and tier parameters: [docs/ECONOMICS.md](./docs/ECONOMICS.md). Design record: [ADR 0005](./docs/adr/0005-v3-full-migration.md).

---

## Protocol Architecture

```mermaid
flowchart LR
  W["Browser prover"] -->|proof and 18 signals| U["Borrower wallet"]
  U -->|borrow, repay| M["marketV3 (x4: tUSDC, tEURC, tUSDT0, tETH)"]
  M -->|authorize_and_reserve, record_repayment| C["creditControllerV3"]
  M -->|fund_loan, receive_repayment| V["lendingVault (x4)"]
  M -->|pair| O["oracleRouter"]
  M -->|get_active| T["tierPolicyRegistry"]
  M -->|XLM collateral| X["XLM SAC"]
  V -->|debt token| D["test asset SAC"]
  C --> CR["credentialRegistry"]
  C --> T
  C --> A["assetRegistry"]
  C --> O
  C -->|exposure, wallet links| L["creditController (V1)"]
  C -->|verify| Z["zkVerifierV3"]
  O --> R["Reflector oracle"]
```

Calls form an acyclic graph: markets call the controller and vaults, never the reverse. A failed transfer reverts the whole transaction, including the nullifier and the reservation. V3 contracts have no upgrade entry point; a new tier policy is a new version and open loans keep their snapshot.

| Core V3 contract | Testnet ID |
|---|---|
| `zkVerifierV3` | `CANEGFTR72P7YDZ5GD3FWRARNY6HT6ZZJ42DROI6LYNTBLVMRCT5BSYZ` |
| `creditControllerV3` | `CD4RVM6QXNIUORKMPQR3WLQ3AEWWWB4C5CYNQJNTUE67QFHIWS4TIBQP` |

All 21 IDs and WASM hashes: [docs/DEPLOYMENT.md](./docs/DEPLOYMENT.md#4-testnet-contract-ids). V1 diagram and auth tree: [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md), [docs/COMPOSABILITY.md](./docs/COMPOSABILITY.md).

---

## Zero-Knowledge Proof System

Both circuits are original and written for ZekCap: `CreditAuthorizationV1` (9,387 constraints, 12 signals) for the V1 markets and `CreditAuthorizationV3` (12,058 constraints, 18 signals) for the current protocol. `CreditAuthorizationV3` is written in Circom 2.2.3 and proved with Groth16 over BN254 (snarkjs, single-thread Web Worker in the browser). It proves, against a Merkle root published by the issuer and a hashed tier policy:

- income, debt-to-income, liquid and net assets meet the tier;
- the requested USD amount plus the borrower's prior risk fits the allowance;
- the proof is bound to the market, borrower, wallet owner, principal, duration, quote expiry, history version, epoch and proof domain, so it cannot be reused elsewhere.

The controller then checks what the circuit cannot see: live exposure at fresh oracle prices, repayment history, nullifiers and the active root and policy. Details: [docs/CIRCUIT.md](./docs/CIRCUIT.md), [docs/CRYPTOGRAPHY.md](./docs/CRYPTOGRAPHY.md).

### How Caatinga is used

```mermaid
flowchart LR
  CI["Circom circuit"] --> SJ["snarkjs: zkey and verification key"]
  SJ --> VK["VK embedded in zk-verifier-v3"]
  RS["Rust contracts"] --> B["ctg build"]
  VK --> B
  B --> DP["ctg deploy"] --> WI["ctg wire"] --> GE["ctg generate"] --> ST["ctg status --strict"] --> SM["ctg smoke"]
  ST --> TN["Stellar Testnet"]
```

| Command | Purpose in ZekCap |
|---|---|
| `ctg zk init`, `ctg zk build` | Run on this circuit; `ctg zk` supports BLS12-381 only, see [transcript](./docs/evidence/ctg-zk-transcript.md) and [ADR 0001](./docs/adr/0001-bn254-and-caatinga-orchestration.md) |
| `ctg build`, `ctg deploy` | Build all 13 codebases, deploy 21 instances in dependency order |
| `ctg wire` | Register markets, vaults, issuer and owners; read every link back from the chain |
| `ctg generate` | TypeScript bindings in `sdk/bindings/` used by scripts and the web app |
| `ctg status --strict`, `ctg smoke` | Check deployed hashes, binding freshness and live reads |

Friction found along the way: [docs/CAATINGA_FRICTION_LOG.md](./docs/CAATINGA_FRICTION_LOG.md). Full workflow: [docs/CAATINGA.md](./docs/CAATINGA.md).

---

## Live Testnet Evidence

From `scripts/demo-v3.ts`, recorded in [v3-evidence.json](./deployments/testnet/v3-evidence.json).

| Step | Result | Transaction |
|---|---|---|
| V3 verifier, valid 18-signal proof | returned `true` | [`a91f919e`](https://stellar.expert/explorer/testnet/tx/a91f919e2fd0a86b5d3ad9d18a09efad9d4cc172d65b53a49981af7e1efd4c21) |
| Same proof, principal + 1 | returned `false` | [`f909846a`](https://stellar.expert/explorer/testnet/tx/f909846ad9599d0d9e9c40023b046c931feeca705bda280c652ea9abd0a4ef5f) |
| Borrow 300 tUSDC, Quartz 150%, 30 days | loan opened | [`38aab8e5`](https://stellar.expert/explorer/testnet/tx/38aab8e5a37dc73912219d8f8eea25582c2af143a0cd15a0fb1d897728a0d379) |
| Borrow 200 tEURC, Onyx 130%, prior risk includes the tUSDC loan | loan opened | [`a28a421f`](https://stellar.expert/explorer/testnet/tx/a28a421f763297b1164ff6757c2f65b335ed9b4c2e962608fa40d1a46558e939) |
| Repay both loans, XLM returned | repaid | [`8cc9ecef`](https://stellar.expert/explorer/testnet/tx/8cc9ecef00bfa827c1fe38a9eed6158a78b79ae94a75eb5896aef260f1a22db4), [`87420722`](https://stellar.expert/explorer/testnet/tx/8742072295ed9f3c58517488bce7df86d951920813a0a3fcffd3a1f5268033c6) |
| Valid proof that understates existing risk | `#69 RiskBoundExceeded` | simulation |
| Replay of a used proof | `#50 Replay` | simulation |
| Sapphire 100% without repayment history | `#64 TierLocked` | simulation |
| Liquidation of a healthy loan | `#72 NotLiquidatable` | simulation |

Rows marked "simulation" were refused by RPC simulation and never submitted. The table below lists refusals that were executed by validators.

---

## Security & Adversarial Testing

### Attacks rejected by the network

These are not simulations. `scripts/demo-rejections.ts` reuses the footprint and auth tree of a legitimate V1 borrow, so validators execute the contracts and each transaction ends with status `FAILED`. Error codes come from the diagnostic events.

| Attack | Contract error | Ledger | Transaction |
|---|---|---|---|
| Valid public signals with Groth16 points A and C swapped | `#5 InvalidProof` | 6040406 | [`46e154f1`](https://stellar.expert/explorer/testnet/tx/46e154f1e0a83476cc096ca489b237bc0d0adbda8c0a41f878064c144f5ac931) |
| Nullifier replaced with nullifier + r (same field element, different bytes) | `#6 InvalidEncoding` | 6040408 | [`b07593e6`](https://stellar.expert/explorer/testnet/tx/b07593e6dd66f49bad95ca55eaeee0c45d48b089e3370290b54dec91cb38a0e4) |
| Another account submits the borrower's valid, unused proof | `#5 InvalidProof` | 6040411 | [`107f7c34`](https://stellar.expert/explorer/testnet/tx/107f7c34f3929214c47b9fd43276513a3f0a898e2924501ef98cd547792a7d27) |
| Stolen passport file used from an unlinked wallet | `#23 WalletNotLinked` | 6040414 | [`441b4f16`](https://stellar.expert/explorer/testnet/tx/441b4f16f560571924a0ecee60b6c151d9302515fd41baac9ca0936a95975830) |
| The proof that opened a 3,000 ZUSD loan submitted again | `#10 Replay` | 6040421 | [`eb8b89bf`](https://stellar.expert/explorer/testnet/tx/eb8b89bfc7b6e16ad105867d76c72f65a6bebff80a058e88dea6f02a3b24d61c) |
| Valid 5,000 ZUSD proof while 5,500 of a 10,000 allowance is in use across two markets | `#11 AllowanceExceeded` | 6040426 | [`94108ea8`](https://stellar.expert/explorer/testnet/tx/94108ea8713af957026c08953874a39f0eb83362e62cc511b4a0bf86fb150238) |
| Valid proof for policy version 3 after version 4 became active | `#9 InactivePolicy` | 6040431 | [`f2657f84`](https://stellar.expert/explorer/testnet/tx/f2657f84fcc5775203b5b28007e044f46cf59f0fbd95d09cccc581b52ac90585) |

State snapshots: [rejection-evidence.json](./deployments/testnet/rejection-evidence.json). The same probes run live from `/security-lab` in the app.

### Automated tests

- `cargo test --workspace`: contract unit tests, nested auth trees, TTL persistence, stress attacks and a 10,000-step invariant model against both markets and the controller.
- `npx vitest run`: circuit soundness with real proofs (every public signal mutated), Rust/TypeScript/Circom golden vectors, issuer flow.
- CI gates: `cargo fmt --check`, `cargo clippy -- -D warnings`, `tsc`, web lint and build ([ci.yml](./.github/workflows/ci.yml)).

Layer-by-layer coverage: [docs/TESTING.md](./docs/TESTING.md). Tool results and attack matrix: [internal security assessment](./security/reports/SECURITY_AUDIT.md).

---

## Application Walkthrough

1. Install [Varial](https://varialwallet.com) and switch it to Testnet.
2. Open [/onboarding](https://zekcap.79-137-204-191.nip.io/onboarding): connect, get test XLM, load a public demo passport ([ADR 0002](./docs/adr/0002-public-demo-passports.md): synthetic data, no privacy).
3. **Borrow:** pick tUSDC, tEURC, tUSDT0 or tETH, a tier and a term, press "Prove that I qualify", sign once. Repay from the dashboard; the XLM comes back in the same transaction.
4. **Lend:** open Vaults and deposit into the Lend or Cover tranche of any asset. No passport needed.

<table>
  <tr>
    <td width="50%" align="center"><img src="./docs/screenshots/06-proof-workbench.png" alt="Proof workbench" /><br /><sub>Proof workbench: public signals and artifact hashes</sub></td>
    <td width="50%" align="center"><img src="./docs/screenshots/07-security-lab.png" alt="Security Lab" /><br /><sub>Security Lab: on-chain FAILED attacks and live probes</sub></td>
  </tr>
</table>

More screenshots and the video script: [docs/DEMO.md](./docs/DEMO.md).

---

## Performance Benchmarks

Measured on an AMD Ryzen 5 7500F, Node v22.13.1. Reproduce with `npx tsx scripts/benchmark-v3.ts`.

| Metric | V3 value |
|---|---|
| R1CS constraints / public signals | 12,058 / 18 |
| Proving key / circuit WASM | 11.4 MB / 3.1 MB |
| Single-thread proving (Node), p50 / p95 | 2,098 ms / 2,181 ms |
| `zkVerifierV3.verify` on Testnet | 33.9M instructions, 13,953 stroops |
| Full borrow on Testnet | 47.0M instructions |
| Repay on Testnet | 4.3M instructions, 32,114 stroops |

Full tables, contract sizes and fee breakdown: [docs/BENCHMARKS.md](./docs/BENCHMARKS.md).

---

## Quickstart

Requires Rust 1.98 with `wasm32v1-none`, Node 22, Stellar CLI 30 and `ctg` 3.14 ([docs/TOOLCHAIN.md](./docs/TOOLCHAIN.md)). Circuit artifacts matching the live verifiers are committed.

```powershell
npm ci
cargo test --workspace
npx vitest run
npm --prefix apps/web ci
npm --prefix apps/web run build
npm --prefix apps/web run start
```

The app reads the committed manifest and talks to the live Testnet contracts. To deploy your own copy from zero, follow [docs/DEPLOYMENT.md](./docs/DEPLOYMENT.md).

---

## Documentation

| Area | Documents |
|---|---|
| Product and economics | [PRODUCT](./docs/PRODUCT.md), [ECONOMICS](./docs/ECONOMICS.md), [MIGRATION](./docs/MIGRATION.md) (V1 to V3) |
| Architecture | [ARCHITECTURE](./docs/ARCHITECTURE.md), [CONTRACTS](./docs/CONTRACTS.md), [COMPOSABILITY](./docs/COMPOSABILITY.md), [INVARIANTS](./docs/INVARIANTS.md) |
| Zero knowledge | [CIRCUIT](./docs/CIRCUIT.md), [CRYPTOGRAPHY](./docs/CRYPTOGRAPHY.md), [SDK](./docs/SDK.md) |
| Caatinga and deployment | [CAATINGA](./docs/CAATINGA.md), [CAATINGA_FRICTION_LOG](./docs/CAATINGA_FRICTION_LOG.md), [DEPLOYMENT](./docs/DEPLOYMENT.md), [TOOLCHAIN](./docs/TOOLCHAIN.md) |
| Security and testing | [THREAT_MODEL](./docs/THREAT_MODEL.md), [TESTING](./docs/TESTING.md), [internal security assessment](./security/reports/SECURITY_AUDIT.md) |
| Frontend and demo | [FRONTEND](./docs/FRONTEND.md), [DEMO](./docs/DEMO.md), [BENCHMARKS](./docs/BENCHMARKS.md) |
| Decisions and history | [ADRs](./docs/adr/), [MILESTONES](./docs/MILESTONES.md), [ACCEPTANCE_CRITERIA](./docs/ACCEPTANCE_CRITERIA.md) |

---

## Limitations & Trust Assumptions

- **Testnet only, not audited.** The security report is an internal assessment, not a third-party audit.
- **Trusted issuer.** The proof shows the borrower holds a credential from the registered issuer. It does not show the issuer's data is true. The Testnet issuer is a local CLI with synthetic data.
- **Snapshots, not locks.** Income and assets are checked when the credential is issued. Nothing stops a borrower from moving assets after the loan; collateral and the shared limit carry that risk.
- **Sybil resistance comes from the issuer.** One person with several credentials gets several limits. The protocol only links activity that shares a credit ID.
- **Single-party trusted setup.** Both proving keys come from a reproducible single-party Phase 2 setup, not a multi-party ceremony.
- **Synthetic assets and proxy feeds.** tUSDC, tEURC, tUSDT0 and tETH are project-issued test tokens priced through the real USDC, EURC, USDT and ETH Reflector feeds.
- **Liquidation needs a buyer.** `scripts/keeper-v3.ts` is not run as a service; an unhealthy loan stays open until someone acts.
- **History tiers are untested live.** No Testnet account has the 10 to 100 qualifying loans that Sapphire to Diamond require; the Rust suite covers them with ledger time travel.
- **Public metadata.** Credit ID, amount, tier, wallet address and timing are public.

Full list: [docs/THREAT_MODEL.md](./docs/THREAT_MODEL.md).

---

## License

ZekCap source code is released under the [MIT License](./LICENSE).

Third-party components keep their own licenses. The circuits include templates from [circomlib](https://github.com/iden3/circomlib) (GPL-3.0), and the browser prover uses [snarkjs](https://github.com/iden3/snarkjs) and [circomlibjs](https://github.com/iden3/circomlibjs) (GPL-3.0). The compiled circuit artifacts and the web bundle that contain them are distributed under the terms of GPL-3.0. Other dependencies include `@stellar/stellar-sdk` (Apache-2.0) and `@caatinga/cli` (MIT).
