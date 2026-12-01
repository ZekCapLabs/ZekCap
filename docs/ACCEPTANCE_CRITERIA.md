# ZekCap — Hackathon & Engineering Acceptance Criteria

---

## Track A — Multi-Contract & Composable DeFi Checklist

| Requirement | Proof Artifact / Verification Location |
|---|---|
| Implement `>= 3` smart contracts with real cross-contract calls | `5` Soroban crates (`6` deployed instances: `credentialRegistry`, `policyRegistry`, `zkVerifier`, `creditController`, `marketA`, `marketB`); `LendingMarket -> PolicyRegistry + SAC + CreditController -> CredentialRegistry + PolicyRegistry + ZkVerifier` |
| Define deployment order and contract wiring in Caatinga config | [caatinga.config.ts](../caatinga.config.ts) (`dependsOn`, `${contracts.<name>.contractId}`, `postDeploy`, `smoke.reads`) |
| Use Caatinga multi-contract deployment & `ctg wire` functionality | `scripts/deploy.ts` invokes `ctg build`, `ctg deploy`, `ctg wire`, `ctg generate`, `ctg status --strict`, `ctg smoke` |
| Include tests covering cross-contract authorization | `tests/protocol-suite/tests/authorization.rs` (strict nested `MockAuth` auth trees without `mock_all_auths`, borrower auth mismatch, market spoofing, wrong controller auth) |
| Document composability risks (dependency upgrades, reentrancy) | [docs/COMPOSABILITY.md](./COMPOSABILITY.md) + atomic rollback & policy upgrade tests |
| Smart contract architecture diagram | [docs/ARCHITECTURE.md](./ARCHITECTURE.md) |
| `caatinga.config.ts` & generated deployment artifacts | `caatinga.config.ts`, `caatinga.artifacts.json`, `sdk/bindings/*`, `deployments/testnet/manifest.json` |
| Reproducible clean deployment procedure | [docs/DEPLOYMENT.md](./DEPLOYMENT.md), `Makefile`, `scripts/bootstrap.ts`, `scripts/deploy.ts --clean`, `scripts/seed.ts` |
| Testnet demonstration with consistent `ctg status` output | `ctg status --network testnet --strict` (`✓` deployed + `fresh` bindings for all 6 instances) |
| Demo video script (`<= 3 minutes`) | [docs/DEMO.md](./DEMO.md) |
| Caatinga friction log | [docs/CAATINGA_FRICTION_LOG.md](./CAATINGA_FRICTION_LOG.md) |

---

## Track B — Zero-Knowledge & Privacy Checklist

| Requirement | Proof Artifact / Verification Location |
|---|---|
| Use Caatinga ZK workflow or justify alternative | [docs/adr/0001-bn254-and-caatinga-orchestration.md](./adr/0001-bn254-and-caatinga-orchestration.md) & `FL-001` in [CAATINGA_FRICTION_LOG.md](./CAATINGA_FRICTION_LOG.md) |
| Implement an original circuit (not default template) | `circuits/credit_authorization.circom` (`CreditAuthorizationV1(16)`, `9,351` constraints, custom eligibility/DTI/Merkle/nullifier/domain separation) |
| Deploy proof verifier to Stellar Testnet using Caatinga | `zkVerifier` deployed & tracked via `caatinga.artifacts.json` + `vk_metadata()` verification |
| Demonstrate valid proof accepted & invalid proof rejected on-chain | `scripts/demo.ts` (`deployments/testnet/demo-evidence.json`), `scripts/demo-rejections.ts` (`deployments/testnet/rejection-evidence.json`) + `zk-verifier` unit tests + `/security-lab` |
| Document threat model (guarantees & limitations) | [docs/THREAT_MODEL.md](./THREAT_MODEL.md) |
| Public repository with circuit, verifier contract, and proof scripts | `circuits/`, `contracts/zk-verifier/`, `sdk/prover/`, `apps/issuer/` |
| Automated test demonstrating invalid-proof rejection | `circuits/tests/credit_authorization.test.ts`, `contracts/zk-verifier/src/tests.rs` (including corrupted proofs and `n + r` non-canonical rejection) |
| Reproducible deployment instructions & Caatinga friction log | [docs/DEPLOYMENT.md](./DEPLOYMENT.md), [docs/CAATINGA_FRICTION_LOG.md](./CAATINGA_FRICTION_LOG.md) |
