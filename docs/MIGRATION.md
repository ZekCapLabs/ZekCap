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

## Lenders

V1 pools: withdraw free liquidity as before. V3: choose an asset vault on `/vaults` and a tranche. Senior (Lend) earns loan interest; junior (Cover) earns the cover premium of the Emerald and Diamond tiers and takes the first loss.

## Operator runbook

1. `npx tsx scripts/bootstrap-v3-assets.ts` issues tEURC, tUSDT0 and tETH and their SACs (tUSDC exists from ADR 0004).
2. `npx tsx scripts/deploy.ts` builds, runs `ctg deploy`, then `scripts/seed-v3.ts` (asset configs, tier policies, first vault deposits), then `ctg wire`, `ctg generate`, `ctg status --strict`, `ctg smoke`, and writes the manifest.
3. `npx tsx scripts/demo-access.ts` issues schema 3 demo passports and publishes the new root.
4. `npx tsx scripts/demo-v3.ts` records the live V3 evidence.
5. When the V3 web app is deployed: `npx tsx scripts/seed-v3.ts --pause-legacy` pauses Market A, B, Q and O for new loans.
6. Run `npx tsx scripts/keeper-v3.ts --execute` on a schedule for liquidations and TTL bumps.

## Rollback

V1 stays deployed and keeps its state. Unpausing a V1 market (admin `set_paused(false)`) restores V1 borrowing. Do this only while V3 is paused too, or a borrower could use V1 and V3 limits at once: V3 counts V1 debt, but V1 does not count V3 debt.
