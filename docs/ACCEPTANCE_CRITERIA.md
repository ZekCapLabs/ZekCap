# Requirements and Evidence

Each row quotes one rule or deliverable of the bounty and points to the evidence. Status is "Met", "Partial" or "Open".

## Multi-Contract & Composable DeFi

| Requirement | Evidence | Status |
|---|---|---|
| Implement at least three smart contracts with real cross-contract calls | 5 contracts, 6 instances. `lending-market` calls `policy-registry`, `credit-controller` and the SAC. `credit-controller` calls `credential-registry`, `policy-registry` and `zk-verifier`. See [loans.rs](../contracts/lending-market/src/loans.rs) and [authorization.rs](../contracts/credit-controller/src/authorization.rs) | Met |
| Define deployment order and contract wiring in the Caatinga configuration | [caatinga.config.ts](../caatinga.config.ts): `dependsOn`, `${contracts.*.contractId}` constructor arguments, `postDeploy` (including `init_domains`), `postDeployRead` reading every dependency link back from the chain | Met |
| Use Caatinga's multi-contract deployment and ctg wire functionality | `ctg deploy` and `ctg wire` in [scripts/deploy.ts](../scripts/deploy.ts), transcript in [caatinga-status.md](./evidence/caatinga-status.md) | Met |
| Include tests covering cross-contract authorization | [authorization.rs](../tests/protocol-suite/tests/authorization.rs) and [integration.rs](../tests/protocol-suite/tests/integration.rs) with explicit nested `MockAuth` trees, negative cases in [credit-controller tests](../contracts/credit-controller/src/tests.rs) | Met |
| Document composability risks, including dependency upgrades and reentrancy considerations | [COMPOSABILITY.md](./COMPOSABILITY.md): reentrancy in section 2, upgrades in section 4, open risks in section 5 | Met |
| Public GitHub repository | https://github.com/integral-830/ZekCap | Met |
| Smart contract architecture diagram | [README section 3](../README.md), [ARCHITECTURE.md](./ARCHITECTURE.md) | Met |
| caatinga.config.ts and generated deployment artifacts | [caatinga.config.ts](../caatinga.config.ts), [caatinga.artifacts.json](../caatinga.artifacts.json), [manifest.json](../deployments/testnet/manifest.json), `sdk/bindings/*` | Met |
| Reproducible clean deployment procedure | [DEPLOYMENT.md](./DEPLOYMENT.md), `scripts/deploy.ts --clean`. Last full run 2026-12-02 | Met |
| Testnet demonstration with consistent ctg status output | [caatinga-status.md](./evidence/caatinga-status.md), [demo-evidence.json](../deployments/testnet/demo-evidence.json) | Met |
| Demo video (maximum 3 minutes) | Script in [DEMO.md](./DEMO.md) | Open |
| Caatinga friction log | [CAATINGA_FRICTION_LOG.md](./CAATINGA_FRICTION_LOG.md), 9 entries | Met |

## Zero-Knowledge & Privacy

| Requirement | Evidence | Status |
|---|---|---|
| Use Caatinga's ZK workflow (ctg zk init, ctg zk build) or justify an alternative | Alternative justified in [ADR 0001](./adr/0001-bn254-and-caatinga-orchestration.md), both commands executed in [ctg-zk-transcript.md](./evidence/ctg-zk-transcript.md) | Met |
| Implement an original circuit, not just the default template example | [credit_authorization.circom](../circuits/credit_authorization.circom), 9,387 constraints, 12 public signals | Met |
| Deploy a proof verifier to Stellar testnet using Caatinga | `zkVerifier` in [caatinga.artifacts.json](../caatinga.artifacts.json), [verifier source](../contracts/zk-verifier/src/lib.rs) | Met |
| Demonstrate a valid proof being accepted and an invalid proof being rejected on-chain | Accepted: borrows in [demo-evidence.json](../deployments/testnet/demo-evidence.json). Rejected: seven FAILED transactions in [rejection-evidence.json](../deployments/testnet/rejection-evidence.json) | Met |
| Document the threat model, including what the proof guarantees and its limitations | [THREAT_MODEL.md](./THREAT_MODEL.md): guarantees G1 to G8, what is not guaranteed, residual risks | Met |
| Public GitHub repository containing the circuit, verifier contract and proof generation scripts | [circuits](../circuits), [contracts/zk-verifier](../contracts/zk-verifier), [sdk/prover](../sdk/prover) | Met |
| Reproducible deployment instructions | [DEPLOYMENT.md](./DEPLOYMENT.md) | Met |
| Automated test demonstrating invalid-proof rejection | [circuit tests](../circuits/tests/credit_authorization.test.ts) and [verifier tests](../contracts/zk-verifier/src/tests.rs), run in CI | Met |
| Demo video (maximum 3 minutes) | Script in [DEMO.md](./DEMO.md) | Open |
| Caatinga friction log | [CAATINGA_FRICTION_LOG.md](./CAATINGA_FRICTION_LOG.md) | Met |

## Required Links

| Link | Value |
|---|---|
| Repository | https://github.com/integral-830/ZekCap |
| Video demo | Open |
