# Caatinga wiring and status on Testnet

## Current deployment: 21 instances (V1 and V3), 2026-12-04

Recorded on 2026-12-04 (UTC) with ctg 3.14.0 against the deployment in [caatinga.artifacts.json](../../caatinga.artifacts.json). Both commands only read from the network; nothing was signed or submitted. Repeated "untested Stellar CLI version" warnings (FL-004) are omitted, output is otherwise unedited.

```text
$ ctg status --network testnet --strict
✔ Project: zekcap

ℹ Network: testnet (flag)
ℹ CONTRACT            CONTRACT ID  WASM HASH  DEPLOYED  BINDINGS  DEPS
ℹ credentialRegistry  CCNHB…5FNI   f17d3beb   ✓         fresh     —
ℹ policyRegistry      CBJD3…I35U   0f691633   ✓         fresh     —
ℹ zkVerifier          CAPIT…2OMD   86ccefe3   ✓         fresh     —
ℹ creditController    CCXET…DPUS   3773f325   ✓         fresh     credentialRegistry, policyRegistry, zkVerifier
ℹ marketA             CDS4P…GWSO   f4a1d555   ✓         fresh     creditController, policyRegistry
ℹ marketB             CBRTL…TYNZ   f4a1d555   ✓         fresh     creditController, policyRegistry
ℹ xlmMarketQ          CBUOA…XPV7   cb3eff30   ✓         fresh     creditController, policyRegistry
ℹ xlmMarketO          CDVYY…AHSZ   cb3eff30   ✓         fresh     creditController, policyRegistry
ℹ assetRegistry       CAAZ4…7MHF   f230eff0   ✓         fresh     —
ℹ oracleRouter        CATMV…KDFP   55579870   ✓         fresh     assetRegistry
ℹ tierPolicyRegistry  CAA5P…4BT5   70c36b7b   ✓         fresh     —
ℹ zkVerifierV3        CANEG…BSYZ   34586331   ✓         fresh     —
ℹ creditControllerV3  CD4RV…IBQP   4b63b3dd   ✓         fresh     credentialRegistry, tierPolicyRegistry, zkVerifierV3, oracleRouter, assetRegistry, creditController
ℹ vaultUsdc           CD5JW…76UD   a6771fb3   ✓         fresh     —
ℹ vaultEurc           CAIWO…RBXT   a6771fb3   ✓         fresh     —
ℹ vaultUsdt0          CAKIX…TBPR   a6771fb3   ✓         fresh     —
ℹ vaultEth            CDAMS…AV5T   a6771fb3   ✓         fresh     —
ℹ marketV3Usdc        CAOUV…GU5D   abd06259   ✓         fresh     creditControllerV3, vaultUsdc, oracleRouter, tierPolicyRegistry
ℹ marketV3Eurc        CBKCX…V6QX   abd06259   ✓         fresh     creditControllerV3, vaultEurc, oracleRouter, tierPolicyRegistry
ℹ marketV3Usdt0       CD7S5…EGJ4   abd06259   ✓         fresh     creditControllerV3, vaultUsdt0, oracleRouter, tierPolicyRegistry
ℹ marketV3Eth         CA52R…4YA4   abd06259   ✓         fresh     creditControllerV3, vaultEth, oracleRouter, tierPolicyRegistry
exit 0
```

```text
$ ctg smoke --network testnet --source zekcap-deployer
ℹ Network: testnet (flag)
✔ xlmMarketO.get_pool
✔ xlmMarketQ.get_pool
✔ credentialRegistry.is_issuer
✔ zkVerifier.vk_metadata
✔ creditController.is_market_enabled
✔ creditController.is_market_enabled
✔ marketA.get_pool
✔ marketB.get_pool
✔ Smoke passed (8 reads)
exit 0
```

The V3 links (vault to market, market to controller, asset per market) are checked by the `postDeployRead` steps of `ctg wire` in [caatinga.config.ts](../../caatinga.config.ts), not by `ctg smoke`.

## Earlier record: first clean V1 deployment, 2026-12-02

The sections below were recorded before the V1 contracts were redeployed, so their contract IDs and hashes differ from the current deployment. They are kept because they show the wire read-back catching a wrong dependency.

### ctg wire

Every setup step lives in `postDeploy`: `init_domains` (the controller derives both proof domains from its own address on-chain), the issuer, both market registrations and both market owners. `postDeployRead` then reads every dependency link back from the chain: the controller's registries and verifier, each market's controller and policy registry, market enablement and owners. This is a repeat run on the same deployment: every call is idempotent.

```text
$ ctg wire --network testnet --source zekcap-admin
ℹ Network: testnet (flag)
✔ Wire complete
ℹ   creditController.init_domains
ℹ   credentialRegistry.set_issuer
ℹ   creditController.register_market
ℹ   creditController.register_market
ℹ   policyRegistry.register_market_owner
ℹ   policyRegistry.register_market_owner
ℹ   credentialRegistry.is_issuer
ℹ   creditController.credential_registry
ℹ   creditController.policy_registry
ℹ   creditController.verifier
ℹ   creditController.get_proof_domain
ℹ   marketA.controller
ℹ   marketA.policy_registry
ℹ   creditController.is_market_enabled
ℹ   policyRegistry.get_market_owner
ℹ   marketB.controller
ℹ   marketB.policy_registry
ℹ   creditController.is_market_enabled
ℹ   policyRegistry.get_market_owner
exit 0
```

### ctg wire with a wrong expectation

The expected controller of Market A was temporarily replaced with the verifier address. The read-back resolves `${contracts.*.contractId}` and catches the mismatch.

```text
$ ctg wire --network testnet --source zekcap-admin
ℹ Network: testnet (flag)

──────────────────────────────────────────────────
  ✖ Error
──────────────────────────────────────────────────
  Verification failed for "marketA.controller".

  Code: CAATINGA_POST_DEPLOY_VERIFY_FAILED

  Hint: Expected contains "CBRSUNEBELW73NM5VGBRUPHIVJ7SG24RQFNVYIR7AV7YRJYYXQW5HKX5" but got ""CAIJKSJUK3S4ZCIGJA4OLX2PA7JAZZ2FIRYHBYM2A2RSIJ7UFYKQF6HC"".
──────────────────────────────────────────────────
exit 1
```

### ctg status

```text
$ ctg status --network testnet --strict
✔ Project: zekcap

ℹ Network: testnet (flag)
ℹ CONTRACT            CONTRACT ID  WASM HASH  DEPLOYED  BINDINGS  DEPS
ℹ ──────────────────  ───────────  ─────────  ────────  ────────  ──────────────────────────────────────────────
ℹ credentialRegistry  CC734…6FH3   ce41acbd   ✓         fresh     —
ℹ policyRegistry      CAUQA…T6JA   0c299286   ✓         fresh     —
ℹ zkVerifier          CBRSU…HKX5   6cf76f3c   ✓         fresh     —
ℹ creditController    CAIJK…F6HC   6f051a53   ✓         fresh     credentialRegistry, policyRegistry, zkVerifier
ℹ marketA             CDOO7…F7DE   3888a691   ✓         fresh     creditController, policyRegistry
ℹ marketB             CD7IB…LAQT   3888a691   ✓         fresh     creditController, policyRegistry
exit 0
```

### ctg smoke

```text
$ ctg smoke --network testnet --source zekcap-deployer
ℹ Network: testnet (flag)
✔ credentialRegistry.is_issuer
✔ zkVerifier.vk_metadata
✔ creditController.is_market_enabled
✔ creditController.is_market_enabled
✔ marketA.get_pool
✔ marketB.get_pool
✔ Smoke passed (6 reads)
exit 0
```
