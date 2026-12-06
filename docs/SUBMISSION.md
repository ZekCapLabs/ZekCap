# Caatinga Bounty Submission

ZekCap is submitted to two Stellar Caatinga bounty tracks: Multi-Contract & Composable DeFi, and Zero-Knowledge & Privacy. Each row below quotes one rule or deliverable and points to the evidence. Status is "Met", "Partial" or "Open". Checked against the deployment of 2026-12-06 (`ctg status --strict`: 21 instances, all `fresh`).

## Summary

| Track | Core evidence |
|---|---|
| Multi-Contract & Composable DeFi | 13 codebases, 21 instances wired by [caatinga.config.ts](../caatinga.config.ts) and `ctg wire`; current [ctg status and ctg smoke](./evidence/caatinga-status.md); auth tree tests; [COMPOSABILITY.md](./COMPOSABILITY.md) |
| Zero-Knowledge & Privacy | Original [CreditAuthorizationV3](../circuits/credit_authorization_v3.circom) circuit (12,058 constraints, 18 signals); `zkVerifierV3` deployed by Caatinga; on-chain [`true`](https://stellar.expert/explorer/testnet/tx/a83f98423c9cd32b465d6863a4c8c8277d8486332b50d0c78259b96dc6c39e9c) and [`false`](https://stellar.expert/explorer/testnet/tx/9c24383b1ebdf8272d2ccc65b4c9f7b21f5dc0d995a3a4b97a9ca516614e01ca); [THREAT_MODEL.md](./THREAT_MODEL.md) |

## Multi-Contract & Composable DeFi

| Requirement | Evidence | Status |
|---|---|---|
| Implement at least three smart contracts with real cross-contract calls | 13 codebases, 21 instances. A V3 borrow calls `oracle-router` (which calls Reflector and `asset-registry`), `tier-policy-registry`, `credit-controller-v3` (which calls `credential-registry`, `tier-policy-registry`, `asset-registry`, `oracle-router`, the V1 `credit-controller` and `zk-verifier-v3`), `lending-vault` and two token contracts. See [lending-market-v3](../contracts/lending-market-v3/src/lib.rs), [credit-controller-v3](../contracts/credit-controller-v3/src/lib.rs) and the [call graph](./COMPOSABILITY.md#6-v3-call-graph-and-upgrade-notes-adr-0005) | Met |
| Define deployment order and contract wiring in the Caatinga configuration | [caatinga.config.ts](../caatinga.config.ts): `dependsOn`, `${contracts.*.contractId}` constructor arguments, `postDeploy` (market, vault and issuer registration), `postDeployRead` reading every V1 and V3 link back from the chain | Met |
| Use Caatinga's multi-contract deployment and ctg wire functionality | `ctg deploy` and `ctg wire` in [scripts/deploy.ts](../scripts/deploy.ts); two instances of `lending-market`, two of `xlm-market`, four of `lending-vault` and four of `lending-market-v3` from one config | Met |
| Include tests covering cross-contract authorization | V1: [authorization.rs](../tests/protocol-suite/tests/authorization.rs) and [integration.rs](../tests/protocol-suite/tests/integration.rs) with explicit nested `MockAuth` trees. V3: `borrow_auth_tree_is_borrower_rooted` in [lending-market-v3 tests](../contracts/lending-market-v3/src/tests.rs), `reserves_and_requires_market_and_bound_borrower_auth` in [credit-controller-v3 tests](../contracts/credit-controller-v3/src/tests.rs), market-only calls in [lending-vault tests](../contracts/lending-vault/src/tests.rs) | Met |
| Document composability risks, including dependency upgrades and reentrancy considerations | [COMPOSABILITY.md](./COMPOSABILITY.md): reentrancy in section 2, upgrades in section 4, open risks in section 5, V3 in section 6 | Met |
| Public GitHub repository | https://github.com/Zerovant-Labs/ZekCap | Met |
| Smart contract architecture diagram | [README](../README.md#protocol-architecture), [ARCHITECTURE.md](./ARCHITECTURE.md) (V1 in section 1, V3 in section 5) | Met |
| caatinga.config.ts and generated deployment artifacts | [caatinga.config.ts](../caatinga.config.ts), [caatinga.artifacts.json](../caatinga.artifacts.json), [manifest.json](../deployments/testnet/manifest.json), `sdk/bindings/*` | Met |
| Reproducible clean deployment procedure | [DEPLOYMENT.md](./DEPLOYMENT.md), `scripts/deploy.ts --clean` | Met |
| Testnet demonstration with consistent ctg status output | [caatinga-status.md](./evidence/caatinga-status.md): `ctg status --strict` (21 instances, exit 0) and `ctg smoke` (exit 0), 2026-12-06; live run in [v3-evidence.json](../deployments/testnet/v3-evidence.json) | Met |
| Demo video (maximum 3 minutes) | V3 walkthrough (2m01s, Varial wallet + 18-signal Groth16 + DEX swap + Repay + Vaults + Security Lab) in [demo-v3.0 release](https://github.com/Zerovant-Labs/ZekCap/releases/tag/demo-v3.0); script and screenshots in [DEMO.md](./DEMO.md) | Met |
| Caatinga friction log | [CAATINGA_FRICTION_LOG.md](./CAATINGA_FRICTION_LOG.md), 12 entries | Met |

## Zero-Knowledge & Privacy

| Requirement | Evidence | Status |
|---|---|---|
| Use Caatinga's ZK workflow (ctg zk init, ctg zk build) or justify an alternative | Alternative justified in [ADR 0001](./adr/0001-bn254-and-caatinga-orchestration.md); both commands executed in [ctg-zk-transcript.md](./evidence/ctg-zk-transcript.md). Both verifiers are still built, deployed, wired and status-checked by Caatinga | Met |
| Implement an original circuit, not just the default template example | [credit_authorization_v3.circom](../circuits/credit_authorization_v3.circom): 12,058 constraints, 18 public signals ([CIRCUIT.md section 6](./CIRCUIT.md#6-creditauthorizationv3-adr-0005)). Earlier [credit_authorization.circom](../circuits/credit_authorization.circom): 9,387 constraints, 12 signals | Met |
| Deploy a proof verifier to Stellar testnet using Caatinga | `zkVerifierV3` `CD6V5JVTVBFWAW66FVV2J6443TT7ZZLM5HIQS354IIXJAKSRXXVMNG7X` and `zkVerifier` in [caatinga.artifacts.json](../caatinga.artifacts.json) | Met |
| Demonstrate a valid proof being accepted and an invalid proof being rejected on-chain | V3: `verify` returned `true` in [`a83f9842`](https://stellar.expert/explorer/testnet/tx/a83f98423c9cd32b465d6863a4c8c8277d8486332b50d0c78259b96dc6c39e9c) and `false` for principal + 1 in [`9c24383b`](https://stellar.expert/explorer/testnet/tx/9c24383b1ebdf8272d2ccc65b4c9f7b21f5dc0d995a3a4b97a9ca516614e01ca); V3 borrows in [v3-evidence.json](../deployments/testnet/v3-evidence.json). V1: seven FAILED transactions in [rejection-evidence.json](../deployments/testnet/rejection-evidence.json) | Met |
| Document the threat model, including what the proof guarantees and its limitations | [THREAT_MODEL.md](./THREAT_MODEL.md): guarantees, what is not guaranteed, residual risks, V3 additions in section 5 | Met |
| Public GitHub repository containing the circuit, verifier contract and proof generation scripts | [circuits](../circuits), [contracts/zk-verifier-v3](../contracts/zk-verifier-v3), [sdk/prover](../sdk/prover), [build-circuit-v3.mjs](../circuits/scripts/build-circuit-v3.mjs) | Met |
| Reproducible deployment instructions | [DEPLOYMENT.md](./DEPLOYMENT.md) | Met |
| Automated test demonstrating invalid-proof rejection | [zk-verifier-v3 tests](../contracts/zk-verifier-v3/src/tests.rs) (each of 18 signals mutated, swapped points, corrupted bytes, `n + r`, wrong count), [V3 circuit tests](../circuits/tests/credit_authorization_v3.test.ts), V1 equivalents; run in CI | Met |
| Demo video (maximum 3 minutes) | See Track A row | Met |
| Caatinga friction log | [CAATINGA_FRICTION_LOG.md](./CAATINGA_FRICTION_LOG.md) | Met |

## Required Links

| Link | Value |
|---|---|
| Repository | https://github.com/Zerovant-Labs/ZekCap |
| Live app (Testnet) | https://zekcap.tech |
| Video demo | https://github.com/Zerovant-Labs/ZekCap/releases/download/demo-v3.0/zekcap-v3-demo-en.mp4 (compact <10 MB: https://github.com/Zerovant-Labs/ZekCap/releases/download/demo-v3.0/zekcap-v3-demo-en-compact.mp4) |
