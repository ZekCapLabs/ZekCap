# ADR 0005: Full V3 Migration (Reputation Tiers, Tranches, Four Debt Assets)

- **Status:** Accepted
- **Date:** 2026-12-03
- **Supersedes:** the scope limits of ADR 0004 (ADR 0004 stays the record of the first slice)
- **Spec:** the partner's V3 migration spec (internal)

## Context

ADR 0004 shipped one slice of V3: tUSDC against XLM with the Quartz and Onyx tiers. The partner asked for the whole spec: five tiers with an on-chain repayment history, a lending vault per asset with senior and junior tranches, four debt assets, an oracle router, a V3 circuit, a liquidation lifecycle with a cure period, and a dashboard-first UI.

The deployed V1 contracts have no upgrade entry point, so V3 needs new deployments. Real user state on Testnet is demo state only.

## Decision

### New contract codebases

| Codebase | Instances | Owns |
|---|---|---|
| `asset-registry` | 1 | allowlist of debt assets keyed by token address: decimals, oracle symbol, max price age, loan bounds, enabled flags, synthetic flag |
| `oracle-router` | 1 | reads Reflector (SEP-40), normalizes to USD micros, rejects zero, future, stale and skewed pairs |
| `tier-policy-registry` | 1 | immutable versioned tier policies per (market, tier); computes the Poseidon policy hash on-chain |
| `zk-verifier-v3` | 1 | Groth16 BN254 verification against the embedded `CreditAuthorizationV3` key |
| `credit-controller-v3` | 1 | proof acceptance, repayment history, USD exposure, reservations, nullifiers |
| `lending-vault` | 4 | one debt token each: senior (Lend) and junior (Cover) tranches, reserves, waterfall |
| `lending-market-v3` | 4 | one debt token each: XLM custody, loan records, quote, borrow, repay, top-up, liquidation lifecycle |

The deployment comes to 7 new codebases and 16 new instances, next to the 6 V1 codebases and 8 V1 instances.

### Credit ID and legacy debt

- `credit-controller-v3` reads the V1 controller's `credit_domain` once at `init_domains`. Its credit IDs are therefore the same values the V1 controller uses.
- The V3 proof domain is `Poseidon3(13, 3, credit_domain)`, so V1 proofs cannot authorize V3 loans.
- Legacy exposure is read from the V1 controller and added to V3 risk: ZUSD and tUSDC base units are 7-decimal USD test units, so the conversion to USD micros is `ceil(units / 10)`. No limit is reset.
- Linked wallets come from the V1 controller (`is_wallet_linked`).
- V1 markets (A, B, Q, O) are paused: repay, default settlement and LP withdrawals keep working, new loans are refused.

### Tiers

These are the tiers from spec section 2, as tier IDs 0 to 4:

| ID | Name | Collateral | Reserve | Maintenance | APR | Guarantee APR |
|---|---|---|---|---|---|---|
| 0 | Quartz | 150% | 0 | 120% | 8% | 0 |
| 1 | Onyx | 130% | 0 | 104% | 9% | 0 |
| 2 | Sapphire | 100% | 0 | 80% | 10% | 0 |
| 3 | Emerald | 90% | 10% | 72% | 11% | 12% |
| 4 | Diamond | 70% | 30% | 56% | 12% | 18% |

- History thresholds: volume is strictly greater than the stated amount and count is at least the stated count. The pairs are $1,000 and 10, $5,000 and 50, $10,000 and 100.
- Tiers 2 to 4 also need a clean record: no late, defaulted or liquidated loan, ever.
- Any tier needs no overdue loan and no unresolved default.
- Qualifying loan: at least $100 at origination, outstanding at least 7 days, policy duration at least 7 days, fully repaid on or before due. It must also be the only count-eligible open loan of that credit ID in that asset.
- History is valued at the origination price, floored, principal only, and recorded once at closure.
- There is no history-seeding entry point. On Testnet the higher tiers show as locked with progress bars. The Rust suite exercises them with ledger time travel, which is test-only.

### Circuit `CreditAuthorizationV3`

- **Credential schema 3** adds `liquid_assets`, `total_assets`, `liabilities`, `relationship_start_epoch`, `issuance_epoch` and `risk_flags` (bit 0 identity, bit 1 income verified, bit 2 no reported delinquency). It keeps `owner` from ADR 0003.
- **Public signals, in order (18):** `root, credit_id, owner, allowance_usd, policy_hash, tier_id, market_binding, borrower_binding, principal, request_usd, prior_risk_usd, duration, quote_expiry, nonce, nullifier, epoch, domain, history_version`.
- The circuit checks the spec 6.2 screen against the hashed tier policy:
  - income, DTI, liquid assets, net assets, relationship age;
  - required flags;
  - the risk ratio, `request_usd + prior_risk_usd <= allowance_usd`, the per-loan cap and the duration bounds;
  - for tiers with a haircut, the ability-to-repay proxy.
- The controller checks history, exposure and prices against the public bounds. History claimed in a witness is never trusted.

### Vault

- **Shares:** `shares = floor(amount * (supply + 10^4) / (nav + 10^4))`. The virtual offset protects against first-deposit inflation.
- **NAV:** senior NAV is cash plus principal receivable at par; junior NAV is junior cash.
- **Redemptions** are paid only from free cash; reserved junior cash cannot leave.
- **Unsolicited transfers** stay outside both tranches.
- **Funding a loan:** the senior tranche lends `P`, the junior tranche reserves `ceil(P * (10000 - collateral_bps) / 10000)`, and the premium is withheld from the borrower and paid to the junior tranche.
- **On repayment** the senior tranche gets `P + I` and the reserve is released.
- **On sale:** principal first, then the junior payout `min(P - R, reserve)`, then interest; the surplus goes to the borrower. Recovery payments go to the senior residual first, then to the junior.

### Market lifecycle

- **States:** `Active`, `Liquidating`, `Repaid`, `Defaulted`, `Liquidated`.
- **`start_liquidation`** is permissionless:
  - after the due time it needs no oracle;
  - below maintenance it needs a fresh price and opens a 30-minute cure window.
- **`cancel_liquidation`** returns a loan that is not overdue and is healthy at a fresh price to `Active`.
- **`settle_liquidation`** sells the whole XLM lot at a 5% discount for the debt token, applies the waterfall and records the outcome in the controller.
- **Repayment** stays possible until the sale.

## Consequences

- Borrowers need a schema 3 passport; old passports keep working only for repaying V1 loans.
- On-chain evidence from V1 stays valid and is kept as the V1 record.
- Liquidation needs a real buyer with the debt token; no keeper is required for the demo.
- The USDT feed stands in for tUSDT0 and the USDC feed for tUSDC. Both are basis-risk proxies, labeled in the UI.

## Implementation notes (added after the Testnet deployment, 2026-12-03)

These came up while building and running V3 and are part of the decision.

- **Per-loan cap in the controller.** `CreditAuthorizationV3` commits `max_loan_usd` inside `policy_hash`, and the controller enforces `principal_usd <= max_loan_usd` on-chain at the fresh oracle price (`InvalidTerms`, #75). Because only the controller knows live USD prices and prices can move between proof generation and inclusion, the contract check is the sole binding cap enforcement.
- **`request_usd` and `prior_risk_usd` are upper bounds.** The controller refuses with `RiskBoundExceeded` (#69) when the booked value or the existing risk at execution is above the proven bound. Clients add 2% headroom (`ceil(v * 1.02)`) so an oracle tick between quote and inclusion does not fail the transaction. The first demo run hit exactly this: the second borrow failed on-chain with #69 before headroom was added. The headroom only loosens the bound the proof commits to; the allowance check `request_usd + prior_risk_usd <= allowance_usd` stays in the circuit.
- **Liquidating flag.** `start_liquidation` marks the reservation in the controller (`set_liquidating`). A loan past due or under liquidation blocks every new loan of the credit ID (#66 OverdueExposure); `cancel_liquidation` clears the mark.
- **Recovery claim kept apart from the loan.** A sold loan with a shortfall gets a `RecoveryClaim { owed, paid }` record in the market. The loan record stays immutable once terminal; recovery payments go through `resolve_default`, the vault waterfall and `record_recovery` in the controller, which lifts the default block once the shortfall reaches zero.
- **Sale surplus never blocks a sale.** The vault tries to send the surplus to the borrower in the debt token (`try_transfer`). If that fails, for example without a trustline, it books `Claimable(borrower)` and the borrower calls `claim_surplus` later (dashboard: "Sale surplus to claim").
- **Verifier answer on a non-canonical scalar.** `zk-verifier-v3.verify` returns `Ok(false)` for any signal `>= r` and `Err(InvalidEncoding)` (#46) for a wrong signal count. Both refuse; the Security Lab shows each case.
- **Wiring order.** `register_market(market, asset)` needs the asset configured in the asset registry (#56 UnknownAsset otherwise), so `scripts/deploy.ts` runs `scripts/seed-v3.ts` (asset configs, tier policies, first vault deposits) after `ctg deploy` and before `ctg wire`. Literal C-addresses in `ctg wire` arguments need a `\` prefix (friction log FL-012).
- **Legacy markets.** `scripts/seed-v3.ts --pause-legacy` pauses Market A, B, Q and O for new loans. It runs when the V3 web app goes live, not at deploy time, so the V1 flow stays usable until the switch.
- **Legacy markets paused (done).** The V3 site went live on 2026-12-03 (commit `5687dc5`) and the same day `--pause-legacy` paused Market A, B, Q and O; `get_pool` on each returns `paused: true`.

## Spec points met by an existing mechanism (added 2026-12-03)

These parts of the migration spec are covered by mechanisms that already existed or by a different name, not by a new entry point. The V3 contracts have no upgrade entry point, so adding one would mean redeploying all 13 V3 instances and re-recording the evidence; the gaps below are scheduled for the next V3 deployment, which the multi-party trusted setup forces anyway (a new verification key needs a new `zk-verifier-v3`).

### Profile binding (spec 7, `bind_profile`)

The spec asks for a purpose-bound ownership step "or a verified existing flow". ZekCap uses the ADR 0003 flow:

- The schema 3 leaf carries `owner = address_binding(main_wallet)`, so the issuer binds the passport to one wallet at issuance and the proof exposes `owner` as public signal 2.
- `credit-controller-v3.authorize_and_reserve` accepts a proof only when the signer is that owner or a wallet the owner linked with `link_wallet(owner, wallet)` (both sign). `unlink_wallet` removes it.
- `link_wallet` and `unlink_wallet` emit `WalletLinkChangedV { owner, wallet, linked }`. That is the `ProfileBound` event of the spec under another name.
- No borrowing proof is reused for binding, and binding grants nothing by itself: every loan still needs its own proof and every controller check.

### Event names (spec 10)

| Spec event | Emitted as | Contract |
|---|---|---|
| `ProfileBound` | `WalletLinkChangedV` | credit-controller-v3 |
| `LoanOpened`, `LoanRepaid` | `LoanOpenedV`, `LoanRepaidV` | lending-market-v3 |
| `CollateralAdded`, `LiquidationStarted`, `LiquidationCancelled` | same names | lending-market-v3 |
| `LoanSettled` | `LoanSoldV` (sale, waterfall, surplus) | lending-market-v3 |
| `DefaultRecovery` | `RecoveryPaid` | lending-market-v3 |
| `HistoryUpdated` | same name, carries the new counts and `version` | credit-controller-v3 |
| `TierEligibilityChanged` | derived, not emitted: the spec allows "derived or event after history change". A client compares the `HistoryUpdated` counts with the tier thresholds in `tier-policy-registry`; the web profile page does this. | n/a |
| `VaultDeposited`, `VaultRedeemed`, `GuaranteeReserved`, `GuaranteeReleased`, `GuaranteePaid` | same names | lending-vault |
| `PolicyActivated`, `AssetConfigured` | same names | tier-policy-registry, asset-registry |
| `Paused` | **not emitted.** `set_paused` on the market and controller and `set_deposits_paused` on the vault change state without an event; the state is readable (`is_paused` on the market). To add at the next V3 deployment. | n/a |

### Separate accounts (spec 14)

On Testnet the roles are separate Stellar accounts: `zekcap-admin` (configuration and issuer of the test tokens), `zekcap-issuer` (credential issuer, publishes Merkle roots), `zekcap-lp` (senior Lend), `zekcap-lp-junior` (junior Cover), `zekcap-borrower` (demo borrower), `zekcap-buyer` (liquidation purchases, the keeper default) and `zekcap-deployer` (contract deployment only). Until 2026-12-03 both tranches were funded from `zekcap-lp`; `scripts/setup-v3-roles.ts` moved the junior tranche of all four vaults to `zekcap-lp-junior` while no cover cash was reserved, and `scripts/seed-v3.ts` now funds each tranche from its own account.
