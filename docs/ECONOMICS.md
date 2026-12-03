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

---

## 6. V3: XLM Collateral, Four Debt Assets, Two Tranches (ADR 0005)

Source: `crates/fixed-point/src/v3.rs`, `contracts/lending-market-v3`, `contracts/lending-vault`. `B = 10,000`. Prices are USD micros from the oracle router; `S_x` and `S_a` are 10^decimals of XLM and the debt asset.

### Quote (all rounding against the borrower)

| Quantity | Formula | Rounding |
|---|---|---|
| XLM to lock | `ceil(P * p_a * collateral_bps * S_x / (S_a * B * p_x))` | up |
| Reserve (Emerald, Diamond) | `ceil(P * max(0, B - collateral_bps) / B)` | up |
| Interest | `ceil(P * apr_bps * duration / (B * 31,536,000))` | up |
| Cover premium | `ceil(reserve * guarantee_apr_bps * duration / (B * 31,536,000))`, withheld from the disbursement | up |
| Booked USD (`request_usd`) | `ceil((P + interest) * p_a / S_a)` | up |
| Health | `floor(floor(locked_xlm * p_x / S_x) * B / ceil(P * p_a / S_a))` | down |
| Sale bid for the whole lot | `ceil(floor(locked_xlm * p_x / S_x) * (B - 500) * S_a / (B * p_a))` | 5% discount |

The borrower receives `P - premium` and repays `P + interest`. A loan is liquidatable when health is below `maintenance_bps` or after the due time.

### Tiers (seeded on all four markets)

| Tier | Collateral | Maintenance | APR | Cover premium APR | Opens with |
|---|---|---|---|---|---|
| Quartz | 150% | 120% | 8% | 0 | passport screen |
| Onyx | 130% | 104% | 9% | 0 | passport screen |
| Sapphire | 100% | 80% | 10% | 0 | 10 on-time loans and over $1,000 repaid, clean record |
| Emerald | 90% | 72% | 11% | 12% | 50 and over $5,000, clean record |
| Diamond | 70% | 56% | 12% | 18% | 100 and over $10,000, clean record |

A qualifying loan is at least $100, open at least 7 days, repaid on or before the due time, and the only count-eligible open loan of that credit ID in that asset.

### Vault shares and NAV

- Senior NAV = `senior_cash + senior_receivable` (principal lent, at par). Junior NAV = `junior_cash`.
- Deposit: `shares = floor(amount * (supply + 10^4) / (nav + 10^4))`. Redeem: `assets = floor(shares * (nav + 10^4) / (supply + 10^4))`. The virtual 10^4 offset blocks first-deposit inflation.
- Redemptions are paid only from free cash: `senior_cash`, or `junior_cash - junior_reserved` (#74 WithdrawalIlliquid otherwise).
- Tokens sent to the vault outside `deposit` are quarantined (`quarantined()`), counted in neither tranche.

### Waterfall

| Event | Senior | Junior |
|---|---|---|
| Funding | lends `P` from senior cash | reserves `R` of junior cash; receives the premium |
| Repayment | receives `P + I` | reserve released |
| Sale with bid `X` | gets `min(X, P)`, then the junior payout, then interest from what is left | pays the principal gap `min(P - min(X, P), R)` from its reserve (junior loss); the rest of the reserve is released |
| Remaining shortfall | booked as senior loss; a recovery claim stays open on the market, `resolve_default` repays senior first, then junior | n/a |
| Surplus above principal and interest | n/a | n/a; sent to the borrower in the debt token, or kept as claimable if the transfer fails |

### Seeded Testnet liquidity

| Vault | Senior | Junior |
|---|---|---|
| tUSDC, tEURC, tUSDT0 | 50,000 | 10,000 |
| tETH | 100 | 20 |

The four debt assets are project-issued test tokens. Their prices come from the real Reflector USDC, EURC, USDT and ETH feeds, which is basis risk if the design is reused with real assets.
