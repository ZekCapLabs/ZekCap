# ADR 0002: Public Demo Passports and Test ZUSD

- **Status:** Accepted
- **Date:** 2026-12-01

## Context

A visitor could open the site but not take a loan. A loan needs a credential in the active Merkle root, and the only one was in the operator's `.local` directory. It also needs ZUSD for collateral, and there was no way to get any.

ZekCap has no backend by design. The issuer is an offline CLI, so the site cannot issue a credential on request.

## Decision

1. Publish ten synthetic passports, including their secrets, in `deployments/testnet/demo-passports.json`. They are issued into the active root by `scripts/demo-access.ts`. The site loads the one with the most unused allowance.
2. Keep a sell offer from the ZUSD issuer on the Testnet order book, 5,000 ZUSD per test XLM. The site builds `changeTrust` and `pathPaymentStrictReceive` in one transaction. A path payment either delivers the exact amount or fails, so it leaves no open order.

The rule against committing credentials still holds for every real or personal credential. The published ones hold synthetic data, belong to nobody and are marked as public in the file, in the subject name and on the page.

## Consequences

- Demo passports give no privacy. Anyone can read the attributes and the secret and derive the `credit_id`. The page says so.
- All visitors share the ten credit limits. A visitor who does not repay blocks part of a limit and of the pool until the loan is due (90 or 180 days) and settled. Collateral covers the debt, so liquidity providers lose nothing, but the demo capacity shrinks.
- Publishing passports rotates the root. Older envelopes must be refreshed with `exportCurrentEnvelopes`, existing loans and exposure are not affected.
- A visitor cannot see the private enrollment flow this way. It is shown by the issuer CLI and the commitment generator on `/passport`.

## Alternatives Considered

- **Hosted issuer.** Excluded: it would need a server key and would see visitor requests.
- **Faucet contract.** More code and one more contract to review, with no benefit over the order book.
- **`manageBuyOffer`.** Can stay partially filled and leave an open order in the visitor's account.
