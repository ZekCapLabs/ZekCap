# Migration from V1 to V3

What changed for borrowers, lenders and operators when V3 (ADR 0005) went live on Testnet. Spec: [specs/V3-MIGRATION.md](./specs/V3-MIGRATION.md), section 13.

## Principles

- **No in-place upgrade.** The V1 contracts have no upgrade entry point. V3 is a new set of contracts deployed next to V1 by the same `caatinga.config.ts`.
- **No limit reset.** `credit-controller-v3` reads the V1 `credit_domain` at `init_domains`, so a passport has the same credit ID in both versions. Every V3 borrow adds the borrower's open V1 exposure (read live from the V1 controller) to its USD risk. ZUSD and tUSDC base units are 7-decimal USD test units; they convert to USD micros as `ceil(units / 10)`.
- **No silent fund moves.** V1 LP deposits stay in the V1 pools. They do not turn into V3 vault shares; a lender withdraws from V1 and deposits into a V3 vault.
- **Separate proof domains.** V3 proofs use `Poseidon3(13, 3, credit_domain)`; a V1 proof cannot open a V3 loan and the other way round.

## Borrowers

| Situation | What to do |
|---|---|
| Open V1 loan (Market A, B, Q or O) | Repay it from `/portfolio` (ZUSD) or `/borrow/xlm` (tUSDC). Repayment and default settlement keep working after the pause. |
| V1 passport (schema 1) | Still valid for V1 repayments. New V3 loans need a schema 3 passport: the issuer re-issues it into the same Merkle tree with the extra fields (liquid assets, total assets, liabilities, relationship start, issuance, risk flags). |
| Linked wallets | Wallet links live in the V1 controller and V3 reads them; nothing to redo. |
| Old links (`/passport`, `/proof`, `/loans`, `/borrow`, `/markets`) | Redirect to `/profile`, `/profile#proof`, `/dashboard`, `/dashboard/borrow` and `/vaults`. |

## V1 repayment history is not imported

V3 tiers above Onyx open only with V3 history: loans repaid through a V3 market and recorded by `credit-controller-v3` (`record_repayment`). Nothing from V1 is copied in, and no entry point exists to do it: the controller has no admin call that sets counts or volume (spec 7).

Why V1 closures do not count (spec 13 allows importing them only when each one is verifiable):

- **No verified origination price.** ZUSD has no oracle feed; a ZUSD principal has no trustworthy USD value at origination, and the spec forbids estimating one. The 3 ADR 0004 tUSDC loans do store their Reflector prices. Their loan records have no closing time, though, so contract state cannot show they were held 7 days.
- **No qualifying-rule snapshot.** V1 loans did not record whether they met the $100, 7-day and one-loan-per-asset rules. Most V1 demo loans were opened and repaid within minutes, which those rules exclude.
- **No one-time import marker.** An import would need its own reviewed, idempotent migration. It is not worth that for test history.

What V1 still affects in V3:

- **Open V1 debt.** Each V3 borrow adds the borrower's open V1 exposure, read live from the V1 controller, to its USD risk, and repaying in V1 lowers it. A closure is never counted twice, because V3 never counts V1 closures.
- **Delinquency.** A V1 default would have to block V3's discounted tiers (spec 13: "preserve past delinquency"). Testnet check on 2026-12-03: Market A has 16 loans (15 repaid, 1 active), Market B has 4 repaid, Q has 2 repaid, O has 1 repaid. There were no V1 defaults or liquidations, so nothing needs carrying over. V1 markets are paused for new loans, so this cannot change, apart from the one active loan. If it ever defaults, it stays in V3 risk through the live V1 exposure read until it is settled.

## Lenders

V1 pools: withdraw free liquidity as before. V3: choose an asset vault on `/vaults` and a tranche. Senior (Lend) earns loan interest; junior (Cover) earns the cover premium of the Emerald and Diamond tiers and takes the first loss.

## Operator runbook

1. `npx tsx scripts/bootstrap-v3-assets.ts` issues tEURC, tUSDT0 and tETH and their SACs (tUSDC exists from ADR 0004). `npx tsx scripts/setup-v3-roles.ts` gives the junior LP (`zekcap-lp-junior`) and the liquidation buyer (`zekcap-buyer`) their trustlines and test balances.
2. `npx tsx scripts/deploy.ts` builds, runs `ctg deploy`, then `scripts/seed-v3.ts` (asset configs, tier policies, first vault deposits), then `ctg wire`, `ctg generate`, `ctg status --strict`, `ctg smoke`, and writes the manifest.
3. `npx tsx scripts/demo-access.ts` issues schema 3 demo passports and publishes the new root.
4. `npx tsx scripts/demo-v3.ts` records the live V3 evidence.
5. When the V3 web app is deployed: `npx tsx scripts/seed-v3.ts --pause-legacy` pauses Market A, B, Q and O for new loans.
6. Run `npx tsx scripts/keeper-v3.ts --execute` on a schedule for liquidations and TTL bumps.

## Rollback

V1 stays deployed and keeps its state. Unpausing a V1 market (admin `set_paused(false)`) restores V1 borrowing. Do this only while V3 is paused too, or a borrower could use V1 and V3 limits at once: V3 counts V1 debt, but V1 does not count V3 debt.
