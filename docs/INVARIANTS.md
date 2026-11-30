# ZekCap — Protocol Invariants & Verification Proofs

---

## 1. The 10 Core Protocol Invariants

Verified across both:
- **`ten_thousand_step_stateful_property_invariant_model`** (`tests/protocol-suite/tests/invariants.rs`, `seed = 0x5A454B4341503236`, `10,000` randomized multi-market/actor steps including adverse inputs, replay attempts, donations, allowance cuts, pauses, disables, and upgrades), and
- **`soroban_env_live_contracts_randomized_invariant_run_60_ops`** (`60` live cross-contract Soroban operations across real `CredentialRegistry`, `PolicyRegistry`, `ZkVerifier`, `CreditController`, `Market A`, `Market B`, and `SAC` instances).

| # | Invariant | Mathematical Statement | Enforcement Location |
|---|---|---|---|
| **1** | Global-to-Reservation Parity | `controller.exposure[credit_id] == sum(active_reservations[credit_id].principal) == sum(market_exposure[m][credit_id])` | `credit-controller` (`commit_reservation`, `release_reservation`) |
| **2** | Global Credit Cap | Before any borrow succeeds: `old_exposure + amount <= allowance` | `credit-controller` (`verify_borrow_authorization`) |
| **3** | Nullifier Uniqueness | Once consumed in `Persistent` storage, a `nullifier` never succeeds again (`Replay`) | `credit-controller` + canonical `Fr` guard |
| **4** | Terminal Loan Immutability | Terminal `Loan` records (`Repaid`, `Defaulted`) never mutate on subsequent transactions | `lending-market` + `credit-controller` |
| **5** | Locked Collateral Sum | `market.locked_collateral_total == sum(active_loans.collateral)` | `lending-market` |
| **6** | Outstanding Principal Sum | `market.outstanding_principal == sum(active_loans.principal)` | `lending-market` |
| **7** | LP Share Supply Parity | `market.total_shares == sum(lp_shares[lp])` | `lending-market` (`pool.rs`) |
| **8** | Custody & Anti-Donation | `sac.balance(market) >= available_liquidity + locked_collateral_total`, and unsolicited donations never raise share NAV | `lending-market` (`math.rs`, `pool.rs`) |
| **9** | Market & Loan Solvency | At policy activation: `collateral(max_principal) >= max_principal + interest(max_principal)`; at borrow: `collateral >= principal + interest` | `policy-registry` (`validation.rs`) + `lending-market` |
| **10** | Immutable Active Loan Terms | `PolicyRegistry` V2 upgrades and `CredentialRegistry` rotations/revocations never mutate snapshotted `interest`, `collateral`, `due_at`, or `policy_version` on active loans | `policy-registry`, `lending-market` |
