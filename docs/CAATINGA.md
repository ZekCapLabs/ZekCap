# ZekCap: Caatinga Multi-Contract Orchestration (`ctg`)

---

## 1. Role in Both Hackathon Tracks

ZekCap uses **Caatinga (`@caatinga/cli@3.14.0`, `@caatinga/core@3.14.0`)** to build, deploy, wire, smoke-test, status-check and generate TypeScript bindings for **21 contract instances from 13 Soroban codebases**, all declared in one [caatinga.config.ts](../caatinga.config.ts). ZekCap contract IDs are never copied by hand: dependents get them through `${contracts.<name>.contractId}`, token contracts are derived from asset code and issuer, and the app reads the generated manifest. The one literal address is the external Reflector oracle.

| Group | Instances (`dependsOn`) |
|---|---|
| V1 registries and verifier | `credentialRegistry`, `policyRegistry`, `zkVerifier` |
| V1 controller | `creditController` (`credentialRegistry`, `policyRegistry`, `zkVerifier`) |
| V1 markets | `marketA`, `marketB` (`lending-market`); `xlmMarketQ`, `xlmMarketO` (`xlm-market`); each depends on `creditController`, `policyRegistry` |
| V3 registries and verifier | `assetRegistry`, `oracleRouter` (`assetRegistry`), `tierPolicyRegistry`, `zkVerifierV3` |
| V3 controller | `creditControllerV3` (`credentialRegistry`, `tierPolicyRegistry`, `zkVerifierV3`, `oracleRouter`, `assetRegistry`, `creditController`) |
| V3 vaults | `vaultUsdc`, `vaultEurc`, `vaultUsdt0`, `vaultEth` (`lending-vault`) |
| V3 markets | `marketV3Usdc`, `marketV3Eurc`, `marketV3Usdt0`, `marketV3Eth` (`lending-market-v3`; each depends on `creditControllerV3`, its vault, `oracleRouter`, `tierPolicyRegistry`) |

Current `ctg status --strict` and `ctg smoke` output: [evidence/caatinga-status.md](./evidence/caatinga-status.md). The section below describes the mechanism with the V1 contracts as the example; V3 uses the same pattern (`postDeploy` registers each V3 market with the controller and binds each vault to its market; `postDeployRead` checks every link).

---

## 2. Declarative Dependency Resolution (`caatinga.config.ts`)

Instead of copying contract addresses manually between deploy commands:

- Constructor arguments (`deployArgs`) reference deployed upstream contracts via `${contracts.<name>.contractId}`.
- Post-deploy contract wiring (`postDeploy`, executed via `ctg wire`) invokes:
  - `credentialRegistry.set_issuer`
  - `creditController.register_market` (`marketA`, `marketB`)
  - `policyRegistry.register_market_owner` (`marketA`, `marketB`)
- Link read-back (`postDeployRead`, part of `ctg wire`) checks `is_issuer`, `is_market_enabled` and `get_market_owner` on-chain and fails the wire if one is wrong. Transcript: [evidence/caatinga-status.md](./evidence/caatinga-status.md).
- Read-only smoke assertions (`smoke.reads`, executed via `ctg smoke`) assert `is_issuer == true`, `is_market_enabled(marketA) == true`, `is_market_enabled(marketB) == true`, plus `zkVerifier.vk_metadata()` and `get_pool()` on `marketA`, `marketB`, `xlmMarketQ` and `xlmMarketO` (8 reads).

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
| `ctg upgrade <contract> --if-changed --no-build` | Not used: no ZekCap contract has an upgrade entry point, so a changed contract is deployed again | n/a |

For genuine Caatinga friction encountered during Windows + Testnet Protocol 30 integration (including BN254 `curve` restrictions in `@caatinga/zk` and `C...` StrKey alias resolution in `postDeploy`/`smoke.reads`), see [docs/CAATINGA_FRICTION_LOG.md](./CAATINGA_FRICTION_LOG.md).
