# ZekCap V3 Security Assessment (`V3_SECURITY_ASSESSMENT`)

**Baseline commit:** `c317cc14f343d6b63676ad9dd341718b4eafa063` (`main`)
**Integration branch:** `release/v3` (merged `multi-wallet`, `SECURITY_AUDIT_V3_WEB`, and `security/v3-audit-2`; clean-room Testnet redeploy executed and verified locally and on-chain)
**Toolchain:** `rustc 1.98.0 (88d9e12ae 2026-08-18)`, `cargo 1.98.0`, `stellar 30.0.1` (`stellar-xdr 30.0.0`), `ctg 3.14.0`, `circom 2.2.3`, `snarkjs 0.7.6`, `node v22.13.1`, `soroban-sdk 28.0.0` (`soroban-env-host 28.0.2`), Stellar Testnet Protocol 30 (`Test SDF Network ; September 2015`)
**Author:** `Dimank92`
**Scope limitations:** Single-party Phase 2 trusted setup (`zekcap-v3-demo-ceremony-2026-12-03`), synthetic Testnet demo assets (`tUSDC`, `tEURC`, `tUSDT0`, `tETH`), no mainnet deployment; clean-room Testnet redeploy of all 21 contracts executed prior to GitHub push.

---

## 1. Executive Summary and Status Matrix (H00-H12)

| Workstream | Finding ID | Severity | Final Status | Scope / Notes |
|---|---|---|---|---|
| **H00** | Baseline & Fixture | Info | `verified_redeployed` | Local baseline (`c317cc1`), merged `multi-wallet` web hardening, and all 21 clean-room Testnet deployments match current source builds. |
| **H01** | ZC-007 Owner Binding | High | `fixed` | On-chain controller binding verified (`7` tests in `v3_security_p0.rs`, real Groth16 test in `lending-market-v3`, and live Testnet `demo-rejections.ts` `#23 WalletNotLinked`). Off-chain `apps/issuer/src/roster.ts` enforces owner retention and requires explicit `allowUnbound` for non-demo schema-3 issuance (`RED -> GREEN`). |
| **H02** | ZC-014 Renewal & Sybil | High | `fixed` | On-chain `credit_id`, cross-market risk, delinquency blocking, and `root_version` monotonicity verified. Off-chain `apps/issuer/src/roster.ts` fixes revocation locks, `revokeMemberAndRebuildRoot` issuer/existence validation, and 1-wallet-1-subject (`byOwner`) uniqueness (`RED -> GREEN`). |
| **H03** | ZC-015 Circuit & Verifier | Critical | `verified_no_defect` (+doc fix) | Recompiled V1 (`9,387` constraints, `12` signals) and V3 (`12,058` constraints, `18` signals) from source; zero `<--` / `-->` operators; R1CS SHA-256 matches committed artifacts bit-for-bit. `zk-verifier-v3` rejects off-curve G2, non-canonical coords (`>= Fp`), BN254 twist subgroup points, infinity, and `>= r` scalars; live Testnet `demo-v3.ts` verifies valid/mutated Groth16 V3 proofs on-chain. |
| **H04** | ZC-019 Math & Decimals | High | `fixed_deployed_testnet` | Fixed `u128` overflow on `18`-decimal math in `crates/fixed-point/src/v3.rs` (`U512` fallback + 200-case random rational fuzz `seed 0xF1CE_D004`). Bounded `OracleRouter` `reflector_decimals <= 38`. Enforced `AssetRegistry` live `borrow_enabled`, `decimals == info.decimals`, and `min_loan..max_loan` inside `CreditControllerV3::authorize_and_reserve`. Deployed to Testnet (`assetRegistry`, `oracleRouter`, `creditControllerV3`). |
| **H05** | ZC-028 Artifact Integrity | High | `verified_redeployed` | Clean-room Testnet deploy (`scripts/deploy.ts --clean`) updated all 21 contracts from current source (`deployments/testnet/manifest.json` == `caatinga.artifacts.json`, `ctg status --strict` all `✓ fresh`), and `scripts/verify-artifacts.ts` passed online (`zkVerifier.vk_metadata()` match). |
| **H06** | ZC-011/012 Metadata & Reports | Medium | `fixed` | Reconciled V1 (`12` signals, `9,387` constraints) vs V3 (`18` signals, `12,058` constraints) across `docs/*`, `apps/web/app/proof/layout.tsx`, and `PROGRESS.md`. |
| **H07** | ZC-006 Loan Index Eviction | Medium | `fixed_deployed_testnet` (+web) | `LendingMarketV3::borrow` patched in-place without changing storage layout (`BorrowerLoans(Address)`) to evict only the oldest settled loan with `owed == 0`, returning `V3Error::TooManyLoans` if all 200 are open or unrecovered. Updated `apps/web/lib/v3-account.ts` `loadLoans` batch cap (`4 -> 8`, 200 loans). Deployed to Testnet (`marketV3*`). |
| **H08** | ZC-008 Recovery Entitlement | Medium | `verified_no_defect` | Confirmed current behavior: ZekCap V3 uses pooled tranche share accounting with strict senior-first loss recovery and junior reserve waterfall (`2` tests in `v3_security_p1.rs`). Economic entitlement change remains a product choice. |
| **H09** | ZC-016 Config Continuity | Medium | `verified_no_defect` | Verified Policy v2 upgrades, market/asset disablement, market pause, `decimals` change, and oracle swap never alter agreed terms/repayment of open loans; non-admin callers rejected. |
| **H10** | ZC-018/024 Virtual Offsets & Zero NAV | High | `fixed_deployed_testnet` (+web) | Option A deployed (`crates/fixed-point/src/v3.rs` + `lending-vault` WASM `e21c36d6...` + `apps/web/lib/v3.ts`): proportional floor share pricing when `supply > 0`, `Insolvent` when `supply > 0 && nav == 0`, `1:1` empty-vault minting, `!try_transfer(...).is_ok_and(|r| r.is_ok())` surplus fallback, and synced `maxRedeemableShares`. Verified live on Testnet `vaultUsdc` (`preview_redeem(0, 500_000_000_000) == 500_019_726_028` matching `senior_cash` with zero dust). |
| **H11** | ZC-010 Storage TTL & Archival | Medium | `partial_blocked` | Deployed instance TTL bumps, `Key::Active` TTL bump, and permissionless `extend_*_ttl` helpers (`extend_credit_ttl(credit_id)`, `extend_reservation_ttl`, `extend_market_ttl`, `extend_nullifier_ttl`, `extend_link_ttl`, `extend_asset_ttl`, `extend_policy_ttl`, `extend_position_ttl`, `extend_funding_ttl`, `extend_loan_ttl`, `extend_borrower_ttl`). Verified live Testnet execution of `extend_loan_ttl`, `extend_position_ttl`, `extend_asset_ttl`, `extend_policy_ttl`, `extend_market_ttl` (`exit 0`). Live archival restoration (`RestoreFootprint`) after TTL expiry remains unexercised until entries actually age past expiry. |
| **H12** | ZC-002 Keeper Reliability | Medium | `fixed` | Hardened `scripts/keeper-v3.ts`; passed `8` unit tests plus live Testnet dry-run (`KEEPER_DRY_EXIT=0`) and live `--execute --max-actions 25` (`13` TTL transactions, `failed: 0`). |

---

## 2. Architecture, Trust Boundaries, and Circuit Details

### Circuit vs On-Chain Verification Boundaries (`H03`)
- **V1 (`circuits/credit_authorization.circom`):** `9,387` non-linear R1CS constraints, `12` public signals in order: `[root, credit_id, allowance, policy_hash, amount, market_binding, borrower_binding, nonce, nullifier, epoch, domain, owner]`.
- **V3 (`circuits/credit_authorization_v3.circom`):** `12,058` non-linear R1CS constraints, `18` public signals in exact `.sym` order: `[root, credit_id, owner, allowance_usd, policy_hash, tier_id, market_binding, borrower_binding, principal, request_usd, prior_risk_usd, duration, quote_expiry, nonce, nullifier, epoch, domain, history_version]`.
- **Test scope separation:** `tests/protocol-suite/tests/v3_security_p0.rs` and `v3_security_p1.rs` use `MockV3Verifier` inside `V3Fixture` to vary dynamic policy terms and borrowers without regenerating zkeys; real BN254 Groth16 proving and pairing verification run independently in `circuits/tests/credit_authorization_v3.test.ts`, `contracts/zk-verifier-v3/src/tests.rs`, and `contracts/lending-market-v3/src/tests.rs` (`h01_real_groth16_proof_rejects_different_borrower_even_if_linked`).
- **H03 check note:** `owner == 0` (unbound demo passports such as `apps/web/public/deployments/demo-passports-v3.json`) is intentionally allowed on-chain (`CreditControllerV3::authorize_and_reserve` lines `376-388`) per ADR 0002 / ADR 0003. Production non-demo issuance MUST bind `ownerAddress` (enforced off-chain in `apps/issuer/src/roster.ts:417-420`).

---

## 3. Detailed Findings and Required Decisions

### H01 (ZC-007) & H02 (ZC-014) - Credential Binding & Renewal Continuity (`fixed`)
- **Root cause (`apps/issuer/src/roster.ts:384-482`, `apps/issuer/src/main.ts`):**
  1. Renewing an existing subject without `--owner` silently erased previous `ownerAddress` back to `null` (`00..00`), and schema-3 issuance accepted explicit `ownerAddress: null` without opt-in.
  2. Renewing a revoked `bySubject` entry overwrote `bySubject.revoked = false`.
  3. `revokeMemberAndRebuildRoot` initialized an empty roster when `rosterPath` did not exist and accepted mismatched `issuerAddress`.
  4. Unchecked `ownerAddress` uniqueness allowed binding a second `subjectRef` / `credit_id` to an already-bound wallet (including wallets whose prior subject was revoked), enabling credit history reset on the same wallet.
- **Fix verified (`RED -> GREEN` in `apps/issuer/src/issuer-security.test.ts`):** Preserves bound owners unless `allowUnbound: true`; blocks renewal of revoked subjects; rejects missing roster / wrong issuer on revocation; enforces unique `ownerAddress` / `ownerHex` across distinct subjects (including revoked entries).
- **Policy note for maintainers:** Because uniqueness also spans revoked members, a legitimately revoked user must either be renewed under their original identity (not supported while revoked) or re-onboarded with a fresh Stellar wallet unless an explicit administrative override flag is added.

### H04 (ZC-019) - Fixed-Point Precision, Oracle Decimals, and AssetRegistry Bounds (`fixed_deployed_testnet`)
- **Defect 1 (`crates/fixed-point/src/v3.rs`):** Intermediate `prod(&[i128])` overflowed `i128` for `18`-decimal token conversions (`required_xlm`, `shares_for_deposit`, `assets_for_shares`, `liquidation_bid`) and `ability_to_repay`. Replaced with `u128` fast path plus 512-bit unsigned rational arithmetic (`prod_u512` / `div_u512`), validated against an independent rational reference across 200 seeded (`0xF1CE_D004`) random vectors over decimals `{0, 6, 7, 8, 12, 18}`.
- **Defect 2 (`contracts/oracle-router/src/lib.rs:14, 102, 156`):** `reflector_decimals > 44` caused arithmetic panic on `10i128.pow(decimals - 6)`. Bounded to `MAX_REFLECTOR_DECIMALS = 38` returning `V3Error::InvalidEncoding` and checked arithmetic in `read()`. Spec 5.2 truncates sub-micros oracle remainder (`q.price / 10^(d-6)`), `< 1 ppm` near `$1` feeds; hypothetical `< $0.0001` feeds lose precision (`InvalidEncoding`/`OracleUnavailable` at `< $0.000001`).
- **Defect 3 (`contracts/credit-controller-v3/src/lib.rs:344-354`):** `authorize_and_reserve` cached `MarketInfo` at `register_market` and never re-checked `AssetRegistry` for `borrow_enabled = false`, updated `min_loan..max_loan`, or changed `decimals`. Added live `AssetRegistryClient::try_get_asset` check enforcing `borrow_enabled`, `cfg.decimals == info.decimals`, and `min_loan..=max_loan`. Deployed cleanly on Testnet (`creditControllerV3`: `CB3RW...JFDO`).

### H07 (ZC-006) - Borrower Loan Index Discoverability (`fixed_deployed_testnet`)
- **Root cause (`contracts/lending-market-v3/src/lib.rs:419-433`):** `ids.pop_front()` unconditionally evicted the oldest `loan_id` at `MAX_LOANS_PER_BORROWER = 200`, even while the loan remained `Active`, `Liquidating`, or held an unpaid `RecoveryClaim`.
- **Fix (storage-compatible, zero schema change):** Evicts only the oldest settled entry (`!Active && !Liquidating` and `owed == 0`), keeping `Key::BorrowerLoans(Address)` schema intact, and returns `V3Error::TooManyLoans (#68)` atomically if all 200 indexed loans are active or carry unpaid recovery claims. Paired frontend `loadLoans()` (`apps/web/lib/v3-account.ts:140`) increased from 4 to 8 batches (`200` loans). Deployed cleanly on Testnet (`marketV3*`).

### H08 (ZC-008) & H10 (ZC-018/024) - Vault Recovery Semantics and Virtual Share Offsets (`verified_no_defect` / `fixed_deployed_testnet`)
- **H08 finding:** Under current pooled-vault rules, recoveries go to holders of existing shares at recovery time (`receive_recovery` -> `senior_cash` first, then `junior_cash`). Tests confirm strict senior-before-junior recovery waterfall, exact cash conservation, rejection of non-market callers, rejection of excess/duplicate recoveries, and atomic rollback on failed transfers. Whether to switch from pooled shares to loss-epoch recovery claims remains an optional product choice.
- **H10 confirmed defect & Option A fix (`crates/fixed-point/src/v3.rs:248-281`, `apps/web/lib/v3.ts:327-332`):** Symmetric `VIRTUAL = 10_000` previously added equal virtual assets and virtual shares regardless of impairment, causing two defects reproduced in `RED` runs (`H10_RUST_RED=101`, `H10_WEB_RED=1`):
  1. **Partial-loss redemption over-pricing & lockup:** For any `0 < nav < supply`, `(nav + 10_000) / (supply + 10_000) > nav / supply`, blocking sole-LP 100% redemption (`V3Error::WithdrawalIlliquid #74` even at `10,000 USDC` scale) and letting first redeemers over-extract against later LPs.
  2. **Near-zero NAV value transfer:** At `nav = 1..10` base units (`supply = 100_000`), legacy holders extracted `9,091..9,100` out of a `10,000`-unit deposit (~`91%`, bounded by `VIRTUAL = 10_000` raw units per event).
  - **Applied fix (Option A, `RED -> GREEN` + live Testnet verified):** Updated `shares_for_deposit` and `assets_for_shares` to proportional floor math whenever `supply > 0` (`floor(amount * supply / nav)` / `floor(shares * nav / supply)`), preserving `1:1` empty-vault minting, `V3Error::Insolvent (#77)` when `supply > 0 && nav == 0`, `VIRTUAL = 10_000` fallback only if `supply == 0 && nav > 0`, zero stranded dust on full exits (`supply == 0, nav == 0`), surplus `!try_transfer(...).is_ok_and(|r| r.is_ok())`, and `quarantined()` donation immunity. Synchronized `maxRedeemableShares` in `apps/web/lib/v3.ts` (`((free + 1n) * supply - 1n) / nav`). Deployed on Testnet (`vaultUsdc` `CDNUR...ONK3`: `preview_redeem(0, 500_000_000_000) == 500_019_726_028`).

### H11 (ZC-010) - Soroban TTL Extensions and Archival (`partial_blocked`)
- **Deployed on Testnet:** Audited all storage keys (`0` uses of `temporary()` across all `contracts/`). Fixed missing `instance` TTL bumps across administrative and lifecycle mutating entrypoints of 5 V3 contracts, fixed missing `Key::Active` TTL extension in `TierPolicyRegistry::activate`, and deployed permissionless bounded persistent `extend_*_ttl` helpers (`extend_asset_ttl`, `extend_policy_ttl`, `extend_credit_ttl(credit_id)`, `extend_reservation_ttl`, `extend_market_ttl`, `extend_nullifier_ttl`, `extend_link_ttl`, `extend_position_ttl`, `extend_funding_ttl`, `extend_claimable_ttl`, `extend_loan_ttl`, `extend_borrower_ttl`). Live Testnet invocations passed (`EXT_LOAN_EXIT=0`, `EXT_POS_EXIT=0`, `EXT_ASSET_EXIT=0`, `EXT_POL_EXIT=0`, `EXT_MKT_EXIT=0`). Note `scripts/keeper-v3.ts` invokes `extend_ttl()` (instance-only); after `sdk/bindings` regeneration, keeper can optionally iterate active/unresolved IDs against persistent `extend_*_ttl`.
- **Persistent key inventory:** `CredentialRegistry::Root`, `AssetRegistry::Asset`, `TierPolicyRegistry::{Policy, Latest, Active}`, `CreditControllerV3::{Market, History, Active, Reservation, Nullifier, Allowance, EligibleOpen, Link, Liquidating}`, `LendingVault::{Position, Funding, Claimable}`, `LendingMarketV3::{Loan, BorrowerLoans, Recovery}`.
- **Blocked portion:** `soroban-env-host 28.0.2` in local unit tests clamps expired `get_ttl()` to `4095` instead of evicting entries into bucket archival, and newly deployed Testnet entries have not yet aged past TTL expiry; live `RestoreFootprint` recovery after true archival remains unexercised until entries expire on Testnet.

### H12 (ZC-002) - Keeper Reliability (`fixed`)
- Addressed all operational gaps in `scripts/keeper-v3.ts` and documented the operational runbook in `docs/DEPLOYMENT.md` section 6 (`8/8` passing Vitest tests in `tests/scripts/keeper-v3.test.ts` plus verified `RED` mutation test).

---

## 4. Testnet Clean-Room Redeploy Summary

- No ZekCap Soroban contract has an on-chain upgrade function (`docs/DEPLOYMENT.md` section 5).
- Clean-room Testnet deployment (`npx tsx scripts/deploy.ts --clean` on `release/v3`) deployed all 21 updated contract instances, regenerated `sdk/bindings/*`, updated `deployments/testnet/manifest.json` and `apps/web/public/deployments/*`, and verified V1/V3 seeding, `demo.ts`, `demo-access.ts`, `demo-rejections.ts` (`7` on-chain failures), `demo-v3.ts`, `seed-v3.ts --pause-legacy`, `verify-artifacts.ts` (online), `keeper-v3.ts --execute`, and `smoke-web.ts`.
- All checks ran against the clean-room Testnet deployment on `release/v3`.
