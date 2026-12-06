# ZekCap - 30-Day Grant Application Pack (V3)

> Replace `[TOTAL_BUDGET]` with the amount you request under the program rules. Attach the three PDFs from this folder. Their HTML sources are in `src/`; rebuild with headless Edge or Chrome (`--print-to-pdf`).

## 0. Files and links

- Architecture Diagram PDF: `ZekCap_Architecture_Diagram.pdf`
- Whitepaper PDF (v1.3): `ZekCap_Whitepaper.pdf`
- 30-Day Project Plan PDF: `ZekCap_30_Day_Project_Plan.pdf`
- Live demo: `https://zekcap.79-137-204-191.nip.io/`
- Repository: `https://github.com/Zerovant-Labs/ZekCap`

## 1. Field: Problem & objective

```text
What is blocking the project today:
ZekCap runs a working ZK credit protocol on Stellar Protocol 30 Testnet: 21 contract instances from 13 codebases, deployed and wired by Caatinga. Borrowers lock XLM and borrow tUSDC, tEURC, tUSDT0 or tETH, priced live by Reflector, after a CreditAuthorizationV3 proof made in the browser (12,058 constraints, 18 public signals, about 2.1 s single-thread). One credit controller keeps a USD limit across all assets and older V1 debt. Five tiers (150% down to 70% collateral) open only with an on-chain record of on-time repayments. Each asset has a vault with a senior Lend tranche and a junior first-loss Cover tranche. Liquidation has a 30 minute cure window, a discounted sale and a waterfall.

Four gaps block a Mainnet launch:
1. Both Groth16 keys come from a single-party setup, and the circuits and contracts have no external audit.
2. Passports come from a local CLI issuer, and the credential registry keeps one active Merkle root, so a new issuance retires the root other borrowers prove against.
3. The liquidation keeper runs by hand, and a sale clears only when someone holds the debt token to buy the XLM lot.
4. The debt assets are project-issued test tokens priced through real feeds (basis risk).

What this 30-day sprint changes:
We run an open multi-party Phase 2 ceremony and an external audit with fixes, move issuance to a hosted service on a rolling-root registry, and run the keeper as a supervised service with a backstop buyer on a staging deployment that uses canonical Testnet assets where they exist.
```

## 2. Screen 1: 30-day deliverables

### Deliverable 1

- Short title:

```text
Multi-Party Setup and Security Audit
```

- What will be delivered:

```text
Open multi-contributor Groth16 Phase 2 ceremony for CreditAuthorizationV3 (12,058 constraints, 18 public signals) and for the V1 circuit that still serves repayments. External review of both circuits and the V3 contracts (credit controller, markets, vaults, oracle router, asset and tier registries). Fix every finding and redeploy the V3 verifier with the new key through Caatinga.
```

- Planned evidence:

```text
Public ceremony transcript and the matching verification key hash in the deployment manifest, audit report and remediation PRs on GitHub, green CI (cargo fmt, cargo clippy -D warnings, cargo test, vitest), refreshed docs/BENCHMARKS.md.
```

### Deliverable 2

- Short title:

```text
Issuer Service and Rolling Roots
```

- What will be delivered:

```text
Upgrade CredentialRegistry to keep a bounded window of active Merkle roots so new issuances do not break borrowers who are mid-proof. Build apps/issuer-service for authenticated schema 3 issuance from borrower commitments, re-issue and revocation, and connect it to self-serve onboarding on /onboarding.
```

- Planned evidence:

```text
New CredentialRegistry contract ID on Testnet, live issuance at https://zekcap.79-137-204-191.nip.io/onboarding, concurrent multi-user Playwright E2E logs in CI, merged PRs.
```

### Deliverable 3

- Short title:

```text
Operated Keeper and Staging Assets
```

- What will be delivered:

```text
Run the V3 keeper as a supervised service with alerts: start and cancel liquidations, extend TTLs, and settle sales through a backstop buyer that holds each debt asset. Stand up a staging deployment that uses canonical Testnet USDC and EURC where issuers exist. Publish the Mainnet runbook.
```

- Planned evidence:

```text
Keeper logs and Stellar Expert tx hashes for a forced liquidation on staging (start, cure window, sale, waterfall), staging manifest with borrow and repay hashes, Mainnet RC release tag, demo video of 3 minutes or less.
```

## 3. Screen 2: Boundaries & budget

- Out of scope:

```text
- Real-money Mainnet pools before audit sign-off and the multi-party setup.
- Bank licensing, regulated fiat KYC onboarding, or paid credit-bureau data.
- Collateral other than XLM.
- Variable interest rates.
- Native iOS or Android apps (the app targets web and the Varial browser wallet).
```

- Budget:

```text
Total Request: [TOTAL_BUDGET], split across the three deliverables:

1. Security Audit, MPC Setup and QA - 40% (Deliverable 1)
   External review of both circuits and the V3 contracts, remediation, Phase 2 ceremony coordination, extra invariant and E2E tests.

2. Protocol and Backend Engineering - 40% (Deliverables 2 and 3)
   Rolling-root registry upgrade, issuer service, keeper service and backstop buyer, staging assets and deployment.

3. Infrastructure, Tooling and Documentation - 20% (Deliverables 1 to 3)
   Dedicated Soroban RPC and Horizon access, VPS for the issuer and keeper, CI runners and monitoring, release docs and demo video.
```

## 4. Screen 3: The 30-day plan

- Week 1:

```text
Freeze the V3 circuit and contracts for review and hand the audit scope to the reviewer. Upgrade CredentialRegistry to rolling roots with auth, invariant and TTL tests. Open the Phase 2 ceremony for contributions.
```

- Week 2:

```text
Build and host apps/issuer-service for schema 3 issuance from commitments, connect /onboarding, and run concurrent multi-user E2E tests against Testnet.
```

- Week 3:

```text
Close the ceremony, export the key, redeploy the V3 verifier with ctg upgrade, regenerate vectors and artifacts. Fix audit findings and rerun the Rust, circuit and vitest suites.
```

- Week 4:

```text
Deploy the keeper service and backstop buyer on staging, force an unhealthy loan and record start, cure window and sale. Staging with canonical Testnet assets. Run clippy, tests and live E2E, tag the Mainnet RC and record the walkthrough.
```
