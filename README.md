# ZekCap: Privacy-Preserving DeFi Lending

ZekCap lets a borrower prove they qualify for a loan without putting their income, debt or assets on-chain. The proof is generated in the browser. Independent lending markets share one credit controller, so a borrower cannot take their full limit from every market at once. Lower-collateral tiers open only after repayment history is recorded on-chain.

Runs on Stellar Testnet (Protocol 30). Not audited. Test tokens only.

- **Live on Testnet:** https://zekcap.tech
- **Demo video:** [V3 walkthrough, 2m01s (1080p)](https://github.com/Zerovant-Labs/ZekCap/releases/download/demo-v3.0/zekcap-v3-demo-en.mp4) ([compact <10 MB](https://github.com/Zerovant-Labs/ZekCap/releases/download/demo-v3.0/zekcap-v3-demo-en-compact.mp4)). Recording script and screenshots: [docs/DEMO.md](./docs/DEMO.md).

<p align="center">
  <a href="https://github.com/Zerovant-Labs/ZekCap/releases/download/demo-v3.0/zekcap-v3-demo-en.mp4">
    <img src="./docs/screenshots/zekcap-demo-preview.webp" alt="ZekCap V3 demo video preview" width="100%" />
  </a>
</p>

### Contents

| | Section | What it covers |
|---|---|---|
| 01 | [ZekCap: Privacy-Preserving DeFi Lending](#zekcap-privacy-preserving-defi-lending) | Product introduction, live application and demo video |
| 02 | [Problem & Solution](#problem--solution) | Why ZekCap exists and its economic utility |
| 03 | [Protocol Architecture](#protocol-architecture) | V3 architecture and cross-contract interactions |
| 04 | [Zero-Knowledge Proof System](#zero-knowledge-proof-system) | Original circuits, guarantees and Caatinga workflow |
| 05 | [Live Testnet Evidence](#live-testnet-evidence) | Successful borrowing, repayment and proof verification |
| 06 | [Security & Adversarial Testing](#security--adversarial-testing) | Rejected attacks and automated tests |
| 07 | [Application Walkthrough](#application-walkthrough) | Screenshots and user onboarding |
| 08 | [Performance Benchmarks](#performance-benchmarks) | Measured cryptographic and execution performance |
| 09 | [Quickstart](#quickstart) | Minimal local setup and test instructions |
| 10 | [Documentation](#documentation) | All technical documents and evidence in one index |
| 11 | [Limitations & Trust Assumptions](#limitations--trust-assumptions) | Transparent disclosure of current limitations |
| 12 | [License](#license) | MIT and third-party licensing |

---

## Problem & Solution

On-chain lending today has two options. Overcollateralized loans need no identity but lock more value than they lend. Credit-based loans need the lender to see the borrower's finances, which on a public ledger means everyone sees them. A second problem: if each lender checks eligibility alone, one borrower can take the full limit from every lender.

ZekCap separates the two questions. Privacy decides eligibility: a zero-knowledge proof shows that income, debt-to-income and assets meet a market's policy, and only pass or fail reaches the chain. Financial backing decides capacity: collateral, a shared USD limit and recorded repayment history decide how much a borrower can take.

- **Private eligibility.** Income, debt and assets stay in the browser. The chain sees a credit ID, the USD allowance, the requested amount, the borrower's prior risk and the tier.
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
  C -->|exposure, credit domain| L["creditController (V1)"]
  C -->|verify| Z["zkVerifierV3"]
  O --> R["Reflector oracle"]
```

Calls form an acyclic graph: markets call the controller and vaults, never the reverse. A failed transfer reverts the whole transaction, including the nullifier and the reservation. V3 contracts have no upgrade entry point; a new tier policy is a new version and open loans keep their snapshot.

| Core V3 contract | Testnet ID |
|---|---|
| `zkVerifierV3` | `CD6V5JVTVBFWAW66FVV2J6443TT7ZZLM5HIQS354IIXJAKSRXXVMNG7X` |
| `creditControllerV3` | `CB3RW7J5Y5BKENJMMUCN4Q4WHWKS4VAT4A6DNIQHOKQUXPEEOO5JJFDO` |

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
| V3 verifier, valid 18-signal proof | returned `true` | [`a83f9842`](https://stellar.expert/explorer/testnet/tx/a83f98423c9cd32b465d6863a4c8c8277d8486332b50d0c78259b96dc6c39e9c) |
| Same proof, principal + 1 | returned `false` | [`9c24383b`](https://stellar.expert/explorer/testnet/tx/9c24383b1ebdf8272d2ccc65b4c9f7b21f5dc0d995a3a4b97a9ca516614e01ca) |
| Borrow 300 tUSDC, Quartz 150%, 30 days | loan opened | [`bc34832a`](https://stellar.expert/explorer/testnet/tx/bc34832a53e1e7ffbb59d3289d1e42021bfb1c50fd6294f863943b52df32ccea) |
| Borrow 200 tEURC, Onyx 130%, prior risk includes the tUSDC loan | loan opened | [`eb85d9e2`](https://stellar.expert/explorer/testnet/tx/eb85d9e2c793903ca0ba57c8682074b8ad22ae24917a65aca9a1298a4bb9337d) |
| Repay both loans, XLM returned | repaid | [`651aba5d`](https://stellar.expert/explorer/testnet/tx/651aba5d90fdaaf9929649ede5d837cee94b049ad49a05fe647238b59b19aa42), [`819fa430`](https://stellar.expert/explorer/testnet/tx/819fa430bf5ea34bc87e1cf4b5e229d07a19d30ce4fad4311be43391cb7228cc) |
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
| Valid public signals with Groth16 points A and C swapped | `#5 InvalidProof` | 6104937 | [`ed0a3288`](https://stellar.expert/explorer/testnet/tx/ed0a3288cc260b1539133227acf7da31248e55bf441c3bce2d3185daa53164a3) |
| Nullifier replaced with nullifier + r (same field element, different bytes) | `#6 InvalidEncoding` | 6104939 | [`3aa4603c`](https://stellar.expert/explorer/testnet/tx/3aa4603cce42876b52eac5a74f5d344e6bdb7ecc4f2ae41c40c4ab346ae3682a) |
| Another account submits the borrower's valid, unused proof | `#5 InvalidProof` | 6104941 | [`612d9394`](https://stellar.expert/explorer/testnet/tx/612d9394d11fb7ffb2b561c8627c31cec955e37fa7f9f853b3675b08ca5234d4) |
| Stolen passport file used from an unlinked wallet | `#23 WalletNotLinked` | 6104944 | [`db6a2499`](https://stellar.expert/explorer/testnet/tx/db6a2499217a506d01dddb7f934d7da1667c104a932711d0e19b8448751f448d) |
| The proof that opened a 3,000 ZUSD loan submitted again | `#10 Replay` | 6104953 | [`e18bfe7f`](https://stellar.expert/explorer/testnet/tx/e18bfe7fb0c12510008f3902c104845f4962b96f517db200b28111cbd09761e7) |
| Valid 5,000 ZUSD proof while 5,500 of a 10,000 allowance is in use across two markets | `#11 AllowanceExceeded` | 6104958 | [`d4b08a28`](https://stellar.expert/explorer/testnet/tx/d4b08a28a6f7628b6d651d628d9c19d4ad96cf715a6db675305b8b513b59e6bf) |
| Valid proof for policy version 3 after version 4 became active | `#9 InactivePolicy` | 6104963 | [`6870e35f`](https://stellar.expert/explorer/testnet/tx/6870e35f4027a4238ebb819578c98aa68a05c818808b61e9042183f62dc3aa0e) |

State snapshots: [rejection-evidence.json](./deployments/testnet/rejection-evidence.json). The `/security-lab` page in the app links these transactions and runs live V3 verifier probes.

### Automated tests

- `cargo test --workspace`: contract unit tests, nested auth trees, TTL persistence, stress attacks and a 10,000-step invariant model against both markets and the controller.
- `npx vitest run`: circuit soundness with real proofs (every public signal mutated), Rust/TypeScript/Circom golden vectors, issuer flow.
- CI gates: `cargo fmt --check`, `cargo clippy -- -D warnings`, `tsc`, web lint and build ([ci.yml](./.github/workflows/ci.yml)).

Layer-by-layer coverage: [docs/TESTING.md](./docs/TESTING.md). Tool results and attack matrix: [internal security assessment](./security/reports/SECURITY_AUDIT.md).

---

## Application Walkthrough

1. Install a Stellar wallet and switch it to Testnet. [Varial](https://varialwallet.com) is the tested one; LOBSTR, xBull, Albedo, Hana and phone wallets over WalletConnect go through the same signing checks. Status per wallet: [docs/WALLETS.md](./docs/WALLETS.md).
2. Open [/onboarding](https://zekcap.tech/onboarding): connect, get test XLM, load a public demo passport ([ADR 0002](./docs/adr/0002-public-demo-passports.md): synthetic data, no privacy).
3. **Borrow:** pick tUSDC, tEURC, tUSDT0 or tETH, a tier and a term, press "Prove that I qualify", sign once. Repay from the dashboard; the XLM comes back in the same transaction.
4. **Lend:** open Vaults and deposit into the Lend or Cover tranche of any asset. No passport needed.

<table>
  <tr>
    <td width="50%" align="center"><img src="./docs/screenshots/06-proof-workbench.png" alt="Proof studio" /><br /><sub>Proof studio: CreditAuthorizationV3 (12,058 R1CS constraints, 18 signals) and SHA-256 hashes</sub></td>
    <td width="50%" align="center"><img src="./docs/screenshots/07-security-lab.png" alt="Security Lab" /><br /><sub>Security Lab: 10/10 live V3 contract checks and on-chain FAILED probes</sub></td>
  </tr>
</table>

More V3 walkthrough screenshots and the script: [docs/DEMO.md](./docs/DEMO.md#screenshots).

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
| Architecture | [ARCHITECTURE](./docs/ARCHITECTURE.md), [CONTRACTS](./docs/CONTRACTS.md), [COMPOSABILITY](./docs/COMPOSABILITY.md) (call graph, reentrancy, upgrades), [INVARIANTS](./docs/INVARIANTS.md) |
| Zero knowledge | [CIRCUIT](./docs/CIRCUIT.md), [CRYPTOGRAPHY](./docs/CRYPTOGRAPHY.md), [SDK](./docs/SDK.md), [ADR 0001](./docs/adr/0001-bn254-and-caatinga-orchestration.md) (BN254 circuit outside `ctg zk`), [ctg zk transcript](./docs/evidence/ctg-zk-transcript.md) |
| Caatinga and deployment | [CAATINGA](./docs/CAATINGA.md), [CAATINGA_FRICTION_LOG](./docs/CAATINGA_FRICTION_LOG.md), [DEPLOYMENT](./docs/DEPLOYMENT.md) (all contract IDs and WASM hashes), [ctg status and ctg smoke](./docs/evidence/caatinga-status.md), [TOOLCHAIN](./docs/TOOLCHAIN.md) |
| Testnet evidence | [v3-evidence.json](./deployments/testnet/v3-evidence.json) (latest live run), [rejection-evidence.json](./deployments/testnet/rejection-evidence.json), [manifest.json](./deployments/testnet/manifest.json) |
| Security and testing | [THREAT_MODEL](./docs/THREAT_MODEL.md), [TESTING](./docs/TESTING.md), [internal security assessment](./security/reports/SECURITY_AUDIT.md) (not a third-party audit) |
| Performance | [BENCHMARKS](./docs/BENCHMARKS.md), [benchmarks/v3.json](./benchmarks/v3.json) |
| Frontend and demo | [FRONTEND](./docs/FRONTEND.md), [DEMO](./docs/DEMO.md) |
| Decisions and history | [ADRs](./docs/adr/), [MILESTONES](./docs/MILESTONES.md), [PROGRESS](./PROGRESS.md) |
| Bounty submission | [SUBMISSION](./docs/SUBMISSION.md): requirement-by-requirement evidence |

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
- **Public metadata.** Credit ID, USD allowance, amount, prior risk, tier, wallet address and timing are public.

Full list: [docs/THREAT_MODEL.md](./docs/THREAT_MODEL.md).

---

## License

ZekCap source code is released under the [MIT License](./LICENSE).

Third-party components keep their own licenses. The circuits include templates from [circomlib](https://github.com/iden3/circomlib) (GPL-3.0), and the browser prover uses [snarkjs](https://github.com/iden3/snarkjs) and [circomlibjs](https://github.com/iden3/circomlibjs) (GPL-3.0). The compiled circuit artifacts and the web bundle that contain them are distributed under the terms of GPL-3.0. Other dependencies include `@stellar/stellar-sdk` (Apache-2.0) and `@caatinga/cli` (MIT).
