# ADR 0004: XLM-Collateral tUSDC Markets (First V3 Slice)

- **Status:** Accepted
- **Date:** 2026-12-03
- **Context document:** the partner's V3 migration spec (`docs/specs/V3-MIGRATION.md`)

## Context

The V3 spec turns ZekCap into multi-asset lending: native XLM as collateral, four debt assets, five reputation tiers, senior and junior vault tranches, an oracle and liquidations. It is several weeks of work, and the bounty deadline is about four days away. The deployed `demo-v1.0` (same-asset ZUSD markets) must keep working.

## Decision

Build one vertical slice of V3 next to the existing protocol, without redeploying it:

1. **New contract `xlm-market`.** It lends one debt token against native XLM, which it holds in custody through the XLM Stellar Asset Contract. Two instances run the same code:
   - `xlmMarketQ`: Quartz tier, 150% collateral, 8% APR, maintenance 120%;
   - `xlmMarketO`: Onyx tier, 130% collateral, 9% APR, maintenance 104%.

   Both tiers are open to new borrowers in the spec, so no reputation history is needed for this slice.
2. **Debt token tUSDC.** It is a classic asset issued by `zekcap-admin` and labeled synthetic everywhere. It is not Circle USDC and cannot be redeemed for it.
3. **Real oracle.** The markets read Reflector's External CEX & DEX oracle on Testnet (`CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63`).
   - It is SEP-40 compatible, quotes in USD, has 14 decimals and a 5 minute resolution. This was checked on-chain on 2026-12-03 (XLM 0.1161).
   - XLM uses the `XLM` feed, and tUSDC uses the `USDC` feed as its stand-in. Stablecoins are not assumed to be worth $1.
   - Prices older than 15 minutes, from the future, or more than one resolution apart from each other are rejected. New loans and liquidations fail closed. Repayment and LP deposits and withdrawals need no price.
4. **Same passport and controller.** Every loan needs the existing Groth16 proof and goes through the shared `CreditController`, so the shared credit limit and the wallet binding of ADR 0003 apply across ZUSD and tUSDC markets. tUSDC and ZUSD are both 7-decimal USD test units, so exposure adds up in one unit. A real multi-asset version must convert to USD first (spec section 7).
5. **Formulas (integer, rounding against the borrower):**
   - `collateral_xlm = ceil(P * p_debt * collateral_bps / (10000 * p_xlm))`. Both tokens have 7 decimals, so the scale factors cancel.
   - `interest = ceil(P * apr_bps * duration / (10000 * 31536000))`.
   - `health_bps = floor(locked_xlm * p_xlm * 10000 / (P * p_debt))`.
6. **Liquidation (simplified P0 from spec 9.1).** `liquidate(buyer, loan_id, max_payment)` is permissionless when the loan is overdue or `health_bps < maintenance_bps`. A fresh price is needed in both cases.
   - The buyer pays `bid = ceil(locked_xlm * p_xlm * (10000 - 500) / (10000 * p_debt))` in tUSDC, a 5% discount, and receives the whole XLM lot.
   - The pool takes principal plus interest first, and any surplus goes to the borrower in tUSDC.
   - If the bid does not cover the principal, the pool books the loss and the controller release is marked as a default, which freezes the `credit_id`. A liquidation that repays everything releases as a normal close and does not freeze the passport, because public demo passports are shared.
7. **Pool.** One LP pool per instance, single tranche, same share math as `lending-market`.

## Out of Scope for This Slice

These are deferred to the full V3: reputation history and the Sapphire, Emerald and Diamond tiers; the junior first-loss tranche and its premium; ETH, USDT0 and EURC pools; the cure period before liquidation; liquidation cancelling; a new V3 circuit with tier and asset fields; the dashboard-first route set. The UI shows the higher tiers as locked, with the exact rule, and never as available.

## Consequences

- Borrowers get tUSDC against Friendbot XLM. With 10,000 test XLM at about $0.116, the largest Onyx loan is about 890 tUSDC.
- A drop in XLM can make a loan liquidatable. Liquidation needs a buyer with tUSDC. If nobody buys, the loan stays open and the pool carries the risk. This is a stated limitation.
- Using the USDC feed for tUSDC is a demo proxy with basis risk, and it is written next to every price in the UI.
- The existing contracts are not redeployed. `ctg deploy` adds the two new instances, and `ctg wire` registers them in the controller and the policy registry.

## Alternatives Considered

- **Admin-fed test oracle.** Rejected, because a real oracle is available on Testnet.
- **Changing `lending-market` in place.** It would change the WASM of Markets A and B and force a full redeploy, and it would mix same-asset and cross-asset logic in one contract.
- **One market with a tier argument.** The policy registry holds one active policy per market, so a tier per instance reuses it without changes.
