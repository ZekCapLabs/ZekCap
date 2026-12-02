# Caatinga wiring and status on Testnet

Recorded on 2026-12-02 with ctg 3.14.0 after the clean redeploy. Repeated "untested Stellar CLI version" warnings (FL-004) are omitted, output is otherwise unedited.

## ctg wire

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

## ctg wire with a wrong expectation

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

## ctg status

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

## ctg smoke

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
