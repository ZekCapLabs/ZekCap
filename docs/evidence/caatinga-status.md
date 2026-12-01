# Caatinga wiring and status on Testnet

Recorded on 2026-12-01 with ctg 3.14.0. Repeated "untested Stellar CLI version" warnings (FL-004) are omitted, output is otherwise unedited.

## ctg wire

Runs the five `postDeploy` calls and then reads every link back from the chain (`postDeployRead`).

```text
$ ctg wire --network testnet --source zekcap-admin
ℹ Network: testnet (flag)
✔ Wire complete
ℹ   credentialRegistry.set_issuer
ℹ   creditController.register_market
ℹ   creditController.register_market
ℹ   policyRegistry.register_market_owner
ℹ   policyRegistry.register_market_owner
ℹ   credentialRegistry.is_issuer
ℹ   creditController.is_market_enabled
ℹ   policyRegistry.get_market_owner
ℹ   creditController.is_market_enabled
ℹ   policyRegistry.get_market_owner
exit 0
```

## ctg wire with a wrong expectation

The expected owner of both markets was temporarily replaced with the issuer address.

```text
$ ctg wire --network testnet --source zekcap-admin
ℹ Network: testnet (flag)

──────────────────────────────────────────────────
  ✖ Error
──────────────────────────────────────────────────
  Verification failed for "policyRegistry.get_market_owner".

  Code: CAATINGA_POST_DEPLOY_VERIFY_FAILED

  Hint: Expected contains "GDG5KGISDQJBU7EJ2VFEP4GODRAIM73AJDJKK2IQOZGYQLCSMS4CASP3" but got ""GBRRV3R77DS6YNJN7VHEEZLYQHRD2WMAPIA7YZHRJALSENSUKEPZEEDM"".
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
ℹ credentialRegistry  CABPB…L7UC   ce41acbd   ✓         fresh     —
ℹ policyRegistry      CA4VD…WW6V   0c299286   ✓         fresh     —
ℹ zkVerifier          CBHMM…MJPC   f6147716   ✓         fresh     —
ℹ creditController    CBSKS…FGQG   b1a6fd91   ✓         fresh     credentialRegistry, policyRegistry, zkVerifier
ℹ marketA             CAFLK…YUK5   d7377b6a   ✓         fresh     creditController, policyRegistry
ℹ marketB             CCF2Z…36DD   d7377b6a   ✓         fresh     creditController, policyRegistry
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
