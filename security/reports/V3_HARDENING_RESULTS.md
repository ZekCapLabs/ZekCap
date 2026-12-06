# ZekCap V3 Hardening Verification Results (`V3_HARDENING_RESULTS`)

**Branch:** `release/v3` (merged `multi-wallet`, `SECURITY_AUDIT_V3_WEB`, and `security/v3-audit-2`, based on `c317cc14f343d6b63676ad9dd341718b4eafa063`)
**Execution Mode:** Clean-room Stellar Testnet deploy (`scripts/deploy.ts --clean`) + offline/local Rust, Vitest, Next.js, and headless Chromium verification
**Author:** `Dimank92`

---

## 1. Quality Gate Summary (Post-Deploy & Post-Final Edit)

| Check Command | Exit Code | Result | Notes |
|---|---|---|---|
| `cargo fmt --all -- --check` | `0` | **PASS** | Clean formatting across all workspace crates |
| `cargo clippy --workspace --all-targets --locked -- -D warnings` | `0` | **PASS** | Zero errors/warnings across contracts, crates, and security tests |
| `cargo test --workspace --locked` | `0` | **121 passed, 0 failed, 0 ignored** | Baseline `92` + `3` merged (`credit_controller_v3`, `lending_vault`, `ttl_persistence`) + `26` security audit tests |
| `npx vitest run` | `0` | **18 files, 191 passed, 0 failed** | Merged `multi-wallet` (`wallet-provider` 37, `tx-policy` 22, `security-hardening` 16, `middleware` 7, `waitlist-guard` 12), `web-utils` 12, `keeper-v3` 8, `issuer-security` 5, `waitlist-api` 4, circuits 34, etc. |
| `npm --prefix apps/web run typecheck` | `0` | **PASS** | Clean TS check against regenerated `sdk/bindings` and merged web files |
| `npm --prefix apps/web run lint` | `0` | **PASS** | Clean ESLint |
| `npm --prefix apps/web run build` | `0` | **PASS** | All `31` Next.js static/dynamic routes compiled |
| `npx tsx scripts/verify-artifacts.ts` | `0` | **PASS** | Online check passed including `zkVerifier.vk_metadata()` match on Testnet (`CC5CS...F6VF`) |
| `npx tsx scripts/smoke-web.ts` | `0` | **PASS** | Local `next start` (`127.0.0.1`) + headless Chromium: 14 routes, 6 legacy redirects, 375 px mobile layout, 0 console errors |
| `npx tsx scripts/keeper-v3.ts` / `--execute` | `0` | **PASS** | Dry-run (`DRY=0`) + live Testnet `--execute --max-actions 25` (`13` TTL tx, `failed: 0`) |

### Rust Test Breakdown (`121 passed, 0 failed`)

| Crate / Integration Target | Passed | Baseline | Delta |
|---|---|---|---|
| `asset-registry` | 3 | 2 | +1 (`h11_persistent_asset_and_instance_ttls_extend_properly`) |
| `credential-registry` | 2 | 2 | 0 |
| `credit-controller` | 9 | 9 | 0 |
| `credit-controller-v3` | 18 | 17 | +1 (`asset_registry_disabled_and_loan_bounds_enforced`) |
| `lending-market` | 3 | 3 | 0 |
| `lending-market-v3` | 10 | 8 | +2 (`h01_real_groth16_...`, `h11_persistent_loan_...`) |
| `lending-vault` | 10 | 8 | +2 (`full_redemption_after_loss_...`, `h11_persistent_position_and_funding_ttls_...`) |
| `oracle-router` | 3 | 2 | +1 (`h04_red_rejects_excessive_reflector_decimals_...`) |
| `policy-registry` | 2 | 2 | 0 |
| `tier-policy-registry` | 3 | 2 | +1 (`h11_activate_and_extend_policy_ttl_...`) |
| `xlm-market` | 7 | 7 | 0 |
| `zekcap-fixed-point` | 8 | 7 | +1 (`h04_red_18_decimal_tokens_...` + 200-seed `0xF1CE_D004` fuzz) |
| `zekcap-sdk` (`golden_vectors`) | 4 | 4 | 0 |
| `zk-verifier` | 2 | 2 | 0 |
| `zk-verifier-v3` | 3 | 2 | +1 (`h03_rejects_g2_off_curve_...`) |
| `zekcap-protocol-suite` (`authorization`) | 2 | 2 | 0 |
| `zekcap-protocol-suite` (`integration`) | 1 | 1 | 0 |
| `zekcap-protocol-suite` (`invariants`) | 2 | 2 | 0 |
| `zekcap-protocol-suite` (`stress_attacks`) | 7 | 7 | 0 |
| `zekcap-protocol-suite` (`ttl_persistence`) | 2 | 1 | +1 (`v3_persistent_keys_survive_and_extend_ttl_explicitly`) |
| `zekcap-protocol-suite` (`v3_invariants`) | 2 | 2 | 0 |
| `zekcap-protocol-suite` (`v3_security_p0`) | 11 | 0 | +11 (`h01_*`, `h02_*`, `h04_*`) |
| `zekcap-protocol-suite` (`v3_security_p1`) | 7 | 0 | +7 (`h07_*`, `h08_*`, `h09_*`, `h10_*`, `h11_*`) |

### Vitest Breakdown (`18 files, 191 passed`)
- `tests/frontend/wallet-provider.test.ts` (`37`), `circuits/tests/credit_authorization.test.ts` (`25`), `circuits/tests/credit_authorization_v3.test.ts` (`9`), `tests/frontend/tx-policy.test.ts` (`22`), `tests/frontend/security-hardening.test.ts` (`16`), `tests/frontend/web-utils.test.ts` (`12`), `tests/frontend/waitlist-guard.test.ts` (`12`), `tests/frontend/wallet-signer.test.ts` (`8`), `tests/scripts/keeper-v3.test.ts` (`8`), `tests/frontend/middleware.test.ts` (`7`), `tests/frontend/demo-access.test.ts` (`6`), `apps/issuer/src/issuer.test.ts` (`5`), `apps/issuer/src/issuer-security.test.ts` (`5`), `tests/frontend/v3-tx.test.ts` (`4`), `tests/encoding/golden-vectors.test.ts` (`4`), `tests/encoding/rejections.test.ts` (`4`), `tests/frontend/waitlist-api.test.ts` (`4`), `tests/frontend/funnel.test.ts` (`3`).

---

## 2. TDD (`RED -> GREEN -> Mutation`) Execution Record

| ID | Pre-Fix RED Evidence | Fix Applied | Post-Fix GREEN / Mutation |
|---|---|---|---|
| **H01 / H02** | `ISSUER_RED_EXIT=1`: `issueOrRenewCredential` allowed owner stripping, revoked renewal, unvalidated revoke issuer/missing roster, and (`vitest` RED) multi-subject reuse of one `ownerAddress` | `apps/issuer/src/roster.ts`, `apps/issuer/src/main.ts` (`allowUnbound`, revocation lock, roster check, 1-wallet 1-subject `byOwner`) | `issuer-security.test.ts` **5/5** + `issuer.test.ts` **4/4** (`exit 0`) |
| **H04** | `FIXED_POINT_RED_EXIT=101`: `18`-dec `required_xlm` overflowed; `P0_UNIT_RED_EXIT=101`: `decimals=50` panicked; `P0_SUITE_CHECK_EXIT=101`: disabled `AssetRegistry` token stayed borrowable | `crates/fixed-point/src/v3.rs` (`U512`), `contracts/oracle-router/src/lib.rs` (`MAX_REFLECTOR_DECIMALS=38`), `contracts/credit-controller-v3/src/lib.rs` (live `AssetRegistry` validation) | `zekcap-fixed-point` **8/8** (`seed 0xF1CE_D004`), `oracle-router` **3/3**, `v3_security_p0` **11/11** (`exit 0`) |
| **H07** | `h07` red test `exit 1`: loan `#1` (`RecoveryClaim`) and loan `#2` (`Active`) evicted at line 139 after 205 borrow/repay cycles | `contracts/lending-market-v3/src/lib.rs` (`is_discoverable_obligation`, selective eviction + `V3Error::TooManyLoans`), `apps/web/lib/v3-account.ts` (`8` batches) | `h07_*` **2/2** passing (`exit 0`) |
| **H10** | `H10_RUST_RED=101`, `H10_WEB_RED=1`: `50000598749 != 50000593750` (sole-LP partial-loss exit), `109890 != 100000000` (near-zero NAV dilution), `91668n != 100000n` (`maxRedeemableShares`) | `crates/fixed-point/src/v3.rs` (proportional floor when `supply > 0` + `Insolvent`), `apps/web/lib/v3.ts` (`maxRedeemableShares`) | `lending-vault` **9/9**, `zekcap-fixed-point` **8/8**, `v3_invariants` **2/2** (`600` steps), `v3_security_p1` **7/7**, `web-utils.test.ts` **12/12** (`exit 0`) |
| **H11** | `ttl_persistence` red test `exit 1`: controller/market/vault/registry mutating entrypoints missed `instance` / `Active` TTL extensions at `seq=450_000` | `asset-registry`, `tier-policy-registry`, `credit-controller-v3`, `lending-vault`, `lending-market-v3` (`bump` + permissionless `extend_*_ttl` helpers) | All `h11_*` unit & suite tests pass (`exit 0`); local archival beyond expiry remains `blocked` |
| **H12** | Mutation check (`readKeeperSecret` called in dry-run) failed `tests/scripts/keeper-v3.test.ts` (`exit 1`) | `scripts/keeper-v3.ts` hardened + `docs/DEPLOYMENT.md` section 6 runbook | `keeper-v3.test.ts` **8/8** passing (`exit 0`) |

---

## 3. WASM & Circuit Reproducibility Comparison

### Circuit Artifacts (Verified Read-Only via `circom 2.2.3`)
- `credit_authorization.r1cs` (`9,387` non-linear, `12` public): `0faf7bb25997ee90f0cda56f843ee92e5e99344fbab5a7ef3ca6ce735bd0ae30` (`MATCHED`)
- `credit_authorization_v3.r1cs` (`12,058` non-linear, `18` public): `9a6660964c2fcbaf8cf8bc87a91c6ec04a2808eb1d77b0b4964766f52f27c6d4` (`MATCHED`)
- On-chain `vk_metadata()` simulated via Testnet RPC: `zkVerifier` (`12` public, match `true`), `zkVerifierV3` (`18` public, match `true`).

### Testnet Clean-Room Deploy (`release/v3` -> Stellar Testnet)
All `21/21` Testnet instances were rebuilt and deployed via `npx tsx scripts/deploy.ts --clean`, seeded (`seed-v3`, `seed`, `seed-xlm`), wired (`ctg wire` + `ctg generate` + `ctg status --strict`), verified via `demo.ts`, `demo-access.ts`, `demo-rejections.ts`, `demo-v3.ts`, `keeper-v3.ts --execute`, and `verify-artifacts.ts` (online), and mirrored into `deployments/testnet/manifest.json` + `apps/web/public/deployments/*`.

| Contract Crate | Deployed Size (B) | Deployed Testnet WASM SHA-256 |
|---|---|---|
| `asset-registry` | `7,896` | `744b8cfe852b4f3b47ded1c430c48a8fcfee3f84e87110a920cc9e7fc15d3d30` |
| `oracle-router` | `8,605` | `ebad51824aa106f9051102d79b810cd06ce4f8462ef9fdcc17061b307dcfcc2a` |
| `tier-policy-registry` | `43,207` | `926a05b9d13826011ef4fbe02b98c2da4c34400bf55b0ad7f57c487530ff5089` |
| `credit-controller-v3` | `61,731` | `30492f727b97aa2410c7ca6756510d98c3ace09c5722caf5917e4749119a0478` |
| `lending-vault` | `25,198` | `e21c36d6bcd40c0ce2ab6ddfd8be2d221477c5fea1cabbad1b7affc03f43d896` |
| `lending-market-v3` | `38,224` | `7564f87050a87ddb75c74075feaf3ac8c7c1e2453476bd7815feff90bb7e8a91` |
| `zk-verifier-v3` (unchanged) | `6,669` | `3458633103e00ba52bf08c7dcd612d6cd5680eaad42fc0e4185973d52ff2a541` |

---

## 4. Known Open Items

1. **H11 Live Soroban Archival (`RestoreFootprint`):** Permissionless `extend_*_ttl` helpers executed and succeeded live on Testnet (`extend_loan_ttl`, `extend_position_ttl`, `extend_asset_ttl`, `extend_policy_ttl`, `extend_market_ttl`), whereas actual `RestoreFootprint` recovery after key expiry requires entries to age past TTL.
