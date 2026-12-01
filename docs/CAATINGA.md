# ZekCap — Caatinga Multi-Contract Orchestration (`ctg`)

---

## 1. Role in Both Hackathon Tracks

ZekCap uses **Caatinga (`@caatinga/cli@3.14.0`, `@caatinga/core@3.14.0`)** as the single source of truth for building, deploying, dependency-wiring, smoke-testing, status tracking, and generating TypeScript client bindings for **all 6 contract deployments across 5 Soroban crates**:

1. `credentialRegistry` (`contracts/credential-registry`)
2. `policyRegistry` (`contracts/policy-registry`)
3. `zkVerifier` (`contracts/zk-verifier`)
4. `creditController` (`contracts/credit-controller`) — `dependsOn: ["credentialRegistry", "policyRegistry", "zkVerifier"]`
5. `marketA` (`contracts/lending-market`) — `dependsOn: ["creditController", "policyRegistry"]`
6. `marketB` (`contracts/lending-market`) — `dependsOn: ["creditController", "policyRegistry"]`

---

## 2. Declarative Dependency Resolution (`caatinga.config.ts`)

Instead of copying contract addresses manually between deploy commands:

- Constructor arguments (`deployArgs`) reference deployed upstream contracts via `${contracts.<name>.contractId}`.
- Post-deploy contract wiring (`postDeploy`, executed via `ctg wire`) invokes:
  - `credentialRegistry.set_issuer`
  - `creditController.register_market` (`marketA`, `marketB`)
  - `policyRegistry.register_market_owner` (`marketA`, `marketB`)
- Link read-back (`postDeployRead`, part of `ctg wire`) checks `is_issuer`, `is_market_enabled` and `get_market_owner` on-chain and fails the wire if one is wrong. Transcript: [evidence/caatinga-status.md](./evidence/caatinga-status.md).
- Read-only smoke assertions (`smoke.reads`, executed via `ctg smoke`) assert `is_issuer == true`, `is_market_enabled(marketA) == true`, `is_market_enabled(marketB) == true`, plus `zkVerifier.vk_metadata()` and `marketA/B.get_pool()`.

---

## 3. Workflow Commands & Generated Artifacts

| Command | Purpose | Output Artifact |
|---|---|---|
| `ctg build` | Builds all Rust WASM artifacts targeting `wasm32v1-none` | `./target/wasm32v1-none/release/*.wasm` |
| `ctg deploy --network testnet --source zekcap-deployer` | Uploads WASMs, deploys in topological dependency order, executes `postDeploy` hooks | `caatinga.artifacts.json` |
| `ctg wire --network testnet --source zekcap-admin` | Runs/replays post-deploy cross-contract role & market registration hooks | On-chain authorization state |
| `ctg generate --network testnet` | Generates typed Soroban contract clients per instance | `./sdk/bindings/<contractName>` |
| `ctg status --network testnet --strict` | Validates deployed contract hashes vs local WASM & binding freshness (`status === "fresh"`) | Clean table / JSON status |
| `ctg smoke --network testnet --source zekcap-deployer` | Executes declarative read-only RPC assertions | Verified wiring smoke pass |
| `ctg upgrade <contract> --if-changed --no-build` | Safely upgrades an individual contract in place when WASM changes | Updated artifact hash |

For genuine Caatinga friction encountered during Windows + Testnet Protocol 30 integration (including BN254 `curve` restrictions in `@caatinga/zk` and `C...` StrKey alias resolution in `postDeploy`/`smoke.reads`), see [docs/CAATINGA_FRICTION_LOG.md](./CAATINGA_FRICTION_LOG.md).
