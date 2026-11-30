# ZekCap — Pool Economics, Rounding & Accounting Specification

---

## 1. Accounting Unit & Precision

- **Settlement & Collateral Token:** 7-decimal `ZUSD` Stellar Asset Contract (`1 ZUSD = 10_000_000` base units).
- **256-Bit Fixed-Point Core (`crates/fixed-point`):** All intermediate multiplications use exact 256-bit `(hi, lo)` unsigned products (`mul_u128_wide` + `div_wide_u128`) before casting safely back to signed `i128`, eliminating intermediate overflow even on large stroop amounts (`MAX_DURATION_SECONDS = 10 * 31_536_000`, `MAX_COLLATERAL_BPS = 30_000`).

---

## 2. Directional Rounding Invariants (Pool-Favorable)

Every division follows explicit one-sided rounding so tiny truncation dust can never drain pool liquidity (`math.rs` & `crates/fixed-point`):

| Quantity | Formula | Rounding | Reason |
|---|---|---|---|
| **Deposit Shares** | `floor(deposit * total_shares / nav)` (or `deposit` on initial `total_shares == 0`, rejecting `deposit == 0` or `shares == 0`) | **Floor (`DOWN`)** | LPs never receive unbacked fractional shares |
| **Withdraw Amount** | `floor(shares * nav / total_shares)` (rejecting `amount == 0`) | **Floor (`DOWN`)** | Withdrawals cannot overdraw shared pool principal |
| **Loan Interest** | `ceil(principal * apr_bps * duration_seconds / (10000 * 31536000))` | **Ceil (`UP`)** | Borrowers pay at least 1 stroop upward on fixed simple interest |
| **Locked Collateral** | `ceil(principal * collateral_bps / 10000)` | **Ceil (`UP`)** | Borrowers lock conservative collateral coverage |

---

## 3. NAV Isolation & Anti-Donation Defense

Pool Net Asset Value is defined solely from internal pool accounting (`lending-market/src/math.rs`):

$$\text{NAV} = \text{available\_liquidity} + \text{outstanding\_principal}$$

- **Isolated Collateral Vault:** Borrower `locked_collateral_total` sits in the market contract's SAC balance but is **excluded** from `NAV` and `available_liquidity`. LPs cannot withdraw borrower collateral.
- **Anti-Donation Protection:** Unsolicited direct SAC transfers to the market contract increase `sac.balance(market)` without changing `available_liquidity` or `outstanding_principal`, preventing share-price inflation attacks on early depositors.
- **Solvency Bound:** Every state transition maintains `sac_balance >= available_liquidity + locked_collateral_total`.

---

## 4. Same-Asset Solvency & Default Settlement

`policy-registry/src/validation.rs` enforces at policy publish time:

$$\text{max\_collateral}(\text{max\_principal}, \text{collateral\_bps}) \ge \text{max\_principal} + \text{max\_interest}(\text{max\_principal}, \text{apr\_bps}, \text{duration\_seconds})$$

Upon loan expiry (`ledger.timestamp() > loan.due_at`) without repayment, any keeper/admin may invoke `lending_market.settle_default(loan_id)`:
1. Computes `split_default_settlement(collateral, principal, interest)`: captures up to `principal + interest` for the pool (`pool_recovery`) and refunds any excess (`borrower_refund`) back to the borrower.
2. Decrements `outstanding_principal -= principal`, increments `available_liquidity += pool_recovery`, decrements `locked_collateral_total -= collateral`, and records `LoanStatus::Defaulted`.
3. Invokes `CreditController.release_default(market, loan_id)` to clear the market reservation and mark the defaulted record (`defaulted` credit state prevents subsequent borrowing under that `credit_id`).

---

## 5. Seeded Testnet Market Parameters

| Market | Policy Version | Min Income | Max DTI | Min Assets | Collateral Ratio | Fixed APR | Term | Max Principal | Seed LP Liquidity |
|---|---|---|---|---|---|---|---|---|---|
| **Market A** (Conservative) | `V1` | `5,000 ZUSD` | `20.00%` | `20,000 ZUSD` | `130.00%` | `5.00%` | `90d` | `10,000 ZUSD` | `50,000 ZUSD` |
| **Market B** (Flexible) | `V1` | `2,500 ZUSD` | `35.00%` | `10,000 ZUSD` | `150.00%` | `8.00%` | `180d` | `10,000 ZUSD` | `50,000 ZUSD` |
