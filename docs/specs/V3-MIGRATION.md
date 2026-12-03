# AGENTS.md — Veil V3: Reputation-Gated Multi-Asset Lending

**Normative migration specification | Existing Veil implementation | Stellar/Soroban | Testnet first**

## 0. Read first: scope and agent rules

The user reports that the earlier Veil implementation is complete. Do not rebuild it from scratch. This document replaces conflicting V2 requirements, especially same-asset ZUSD lending, static collateral tiers, single-asset exposure, passport-first dashboard navigation, and the absence of a first-loss reserve. Preserve working contracts, UI components, credential issuance, local Groth16 proving, Caatinga integration, tests, security lab and deployment explorer where compatible. The actual repository and deployed state have not been inspected by the author of this specification; the agent MUST inspect them before editing. Paths and logical interfaces below are proposed locations, not assertions about existing files or callable ABIs. Prefer adapting existing names and APIs with a documented compatibility layer.

Deliver a fully functional migration, not a mockup. Implement incrementally. Never replace real proof verification, token transfers, authorization or on-chain history with frontend checks. Never fabricate transactions, prices, addresses, asset availability, yield, or tests. Do not silently weaken existing security. Read current official documentation and pinned project dependencies before writing code. Maintain `PROGRESS.md`, `docs/adr/`, `docs/TOOLCHAIN.md`, and a migration checklist. Pin dependencies, record actual build/test/deployment output, run formatting/lint/typechecks, and commit each verified milestone. No new real-money deployment or irreversible migration without explicit approval. Use synthetic credentials and testnet funds; do not claim economic validation or audit status.

Priority P0: all five tiers; verified passport and on-chain history; XLM collateral; four independent debt-asset pools; senior liquidity and junior reserve tranches; accurate oracle-based quote and liquidation; borrow/repay/default; profile, quick-loan onboarding, dashboard and vault funding; safe migration and tests. P1: optional improved risk model, independent adapter integration, additional price feeds and keeper automation. Do not introduce a governance token, cross-chain bridge, perpetual lending or anonymous financial activity. No administrative bypass of eligibility.

## 1. Product and financial intent

Veil lets a borrower lock native XLM and receive a different asset on Stellar. A valid private financial passport is mandatory for every borrower and every loan. A reputation record earned through successful platform repayments progressively unlocks lower collateral requirements. The protocol's own per-asset lending vault includes independently funded first-loss capital that covers the initial principal gap for eligible 70% and 90% loans. XLM remains the borrower's collateral and is returned on successful repayment. A borrower may retain XLM exposure without selling it, but faces liquidation if collateral loses value. Lenders earn a share of loan interest; first-loss funders earn risk premiums and absorb covered losses. Returns are variable and losses possible.

Supported debt assets: USDC, ETH (a verified Stellar-issued/bridged ETH representation, not native Ethereum ETH), USDT0, EURC. The old ZUSD market becomes legacy/repay-only unless the actual repository already uses a different migration-safe design; do not silently convert balances. All four new asset pools must exist in testnet configuration, using clearly labeled project-issued demo tokens when a genuine token is unavailable. Never label a synthetic asset as official or redeemable. Real deposits/loans are token transfers, not UI credits. No automatic bridging or FX conversion on loan delivery or repayment.

### 1.1 Example (illustrative prices, not market quotes)

A 5,000 USDC loan at a USDC/USD quote of $1, XLM/USD quote of $0.25, and 90% collateral requires $4,500 worth of XLM = 18,000 XLM. The USDC vault lends 5,000 USDC and locks 500 USDC of separate junior capital. The borrower receives 5,000 USDC gross, less a separately disclosed premium if withheld. Their XLM is held in the market contract; the 500 USDC reserve stays in the vault, not the borrower wallet. On full repayment the borrower receives their XLM back; the reserve is released. At default, XLM sale proceeds cover principal first and the junior reserve pays the residual principal loss up to its reservation. If XLM has fallen sufficiently, the senior tranche can still suffer a loss. Guarantee coverage is fixed in debt-token units, not an unlimited promise. Interest is not guaranteed. At 70%, the same example requires 14,000 XLM and 1,500 USDC junior reserve. At 150%, it requires 30,000 XLM and no reserve.

## 2. Five credit tiers — definitive rules

Names are chosen for this migration and may be rebranded without changing the numeric policy identifiers. More collateral means less credit privilege; “and above” refers to collateral percentage, not prestige. Use immutable stable tier IDs, not frontend enum ordering.

| ID | Name | Collateral bps | Initial reserve bps | Required history | Passport gate |
|---|---|---:|---:|---|---|
| 0 | Quartz | 15000 (150%) | 0 | New borrower | Base |
| 1 | Onyx | 13000 (130%) | 0 | New borrower | Enhanced base |
| 2 | Sapphire | 10000 (100%) | 0 | > $1,000 qualified repaid principal AND >= 10 qualifying on-time loans | Established |
| 3 | Emerald | 9000 (90%) | 1000 (10%) | > $5,000 AND >= 50 qualifying on-time loans | Enhanced underwriting |
| 4 | Diamond | 7000 (70%) | 3000 (30%) | > $10,000 AND >= 100 qualifying on-time loans | Strict underwriting |

All threshold comparisons are intentional: principal totals are strictly greater than the stated values; counts are greater than or equal. Exactly $1,000 / $5,000 / $10,000 fails its respective volume condition. Both count and volume must pass. Interpret user's requirement of timely repayment of all borrowings as no historical late/defaulted/liquidated loan for discounted tiers (100/90/70), plus no current overdue loan or unresolved default for any tier. A closed early loan is on time but may not count as qualifying volume (see anti-farming rules). New accounts may use Quartz and Onyx only if passport policy passes; Onyx is not a history milestone. If a borrower qualifies for Diamond, all five tier choices are available subject to each tier's independent proof, pool liquidity, price freshness, exposure and reserve availability. The UI must not claim unconditional approval. A borrower may always choose a more collateralized eligible tier.

### 2.1 Boundary table

| Qualified USD principal | Qualified count | Maximum history-based privilege (before passport/risk checks) |
|---:|---:|---|
| $0 | 0 | Quartz/Onyx |
| $1,000 exactly | 10 | Quartz/Onyx |
| $1,001 | 9 | Quartz/Onyx |
| $1,001 | 10 | Sapphire |
| $5,001 | 49 | Sapphire |
| $5,001 | 50 | Emerald |
| $10,000 exactly | 100 | Emerald |
| $10,001 | 99 | Emerald |
| $10,001 | 100 | Diamond |
| $20,000 | 200, with a prior late loan | Quartz/Onyx only after all overdue/default obligations resolved |

## 3. Reputation ledger — on-chain source of truth

Extend the existing Credit Controller, or add a dedicated history module owned by that controller. Use stable `credit_id` derived from the borrower secret and immutable controller domain, shared across all pools and wallet changes approved by the registry. Do not key credit history only by wallet or token. Issuer enforces one real/synthetic subject identity and immutable commitment across renewals; prevent duplicate identities within supported issuer scope. Multiple issuers require a common deduplication policy before activation. No automatic history reset after secret loss; a reviewed migration must preserve all obligations and disqualifications. A proof of secret possession is not independent evidence of real identity.

Persistent data keyed by `credit_id`: `qualified_principal_usd`, `qualifying_on_time_count`, `total_closed_count`, `late_count`, `default_count`, `liquidation_count`, `active_count`, `unresolved_default_count`, `version`, `created_at`, `last_repaid_at`, per-asset outstanding principal, booked USD exposure. Loan reservation keyed by `(market_id, loan_id)` contains borrower ID, wallet, asset, principal, origination USD, due date, opened time, state, policy version, qualifying-rule snapshot, and status. Use authenticated market callbacks or centrally controlled transfers; never accept arbitrary history values from borrower/admin/issuer. Only whitelisted market contracts may record their own terminal settlement exactly once. Verify full debt payment in the atomic transaction before recording a successful closure. Record actual underlying token transfers; a partial payment, refinance, default payout, collateral sale or internal bookkeeping entry never increments the qualifying count. If supporting partial repayments later, count at most once per fully closed loan; not one count per installment.

History value is principal only (not interest, premium, penalties, collateral or reserve), normalized to USD using the immutable verified origination price; record only once at full on-time closure. Do not use present-day FX/ETH prices to retroactively inflate history. Use USD integer micros (1 USD = 1,000,000 units), floor USD value for history credit, checked arithmetic. For credit limit consumption use conservative ceil. Cross-asset aggregation must be consistent. A repayment on the exact due timestamp is on time; late is timestamp > due. Use ledger time, not browser time.

### 3.1 Anti-farming rules (new conservative testnet defaults)

A qualifying loan must have originated at >= $100 USD principal, remain outstanding >= 7 days (604800 seconds) before successful closure, have a policy maturity >= 7 days, and be fully repaid on/before due. Borrowers may repay earlier without penalty; those closures simply contribute zero qualifying count and volume. Do not count imported synthetic counters or self-funded circular loans as genuine reputation. Reject same-transaction borrow/repay for history credit. Restrict each credit ID to one qualifying open loan per asset at a time (additional allowed loans, if supported, do not count); total active loan cap, exposure cap and minimum fees apply. Use actual market risk and no zero-cost instant history. Seven-day/$100 rules are chosen defaults, not user-specified economics; keep versioned policy and document changes. Reputation farming remains possible by recycling capital over time or colluding with liquidity providers; these controls increase cost but do not prove independent creditworthiness. Production underwriting requires additional fraud analysis. Testnet time travel is allowed only in local test harnesses, never via an on-chain timestamp override. For demo, use previously earned testnet history if available; otherwise label local seeded scenarios or test-only fixtures explicitly. Never add a production callable history-seeding function.

### 3.2 Default/late handling and recovery

All new borrowing blocked while any active loan is overdue or a default remains unresolved. Efficient check: cap number of active reservations and inspect their due times (do not depend on keeper updating a flag). Repayment remains possible while paused and before liquidation seizure. Late full repayment increments late_count, not qualifying history. On default or price liquidation, record terminal status, block discounted tiers permanently under current policy, retain unpaid recovery obligation to the harmed tranches. No exposure reset until settlement finalizes; unresolved default lock survives reserve payouts. Resolution requires actual payment of recorded shortfall to proper recipients (or explicit separately documented governance policy, not silent forgiveness). Once resolved, base tiers may be accessed again with valid passport; historical discount disqualification persists. Terminal records and counts immutable; TTL expiry must not reset debt or reputation. Restore archived entries before operations. Eligibility includes controller version to prevent stale proof use.

## 4. System architecture and boundaries

```mermaid
flowchart TD
  U[Wallet + Web UI] --> W[Local proof worker]
  I[Credential issuer] --> R[Credential Registry]
  W --> M[Lending Market by asset]
  M --> C[Credit Controller + History]
  C --> R
  C --> P[Policy Registry]
  C --> V[Groth16 Verifier V3]
  M --> O[Oracle Router]
  M --> F[Asset Lending Vault]
  F --> S[Senior lending cash and shares]
  F --> J[Junior first-loss cash and shares]
  M --> X[Native XLM SAC custody]
  F --> T[Debt token SAC]
  L[Liquidity providers] --> F
  K[Liquidation keeper] --> M
```

Retain existing credential registry, policy registry, verifier, controller and market. Add `asset-registry` (or validated configuration in existing policy registry), `oracle-router`, and `lending-vault` if no equivalent exists. Deploy a separate vault and market per debt asset using same contract code where appropriate. One shared Credit Controller for all, not four independent history stores. Each market configured with exactly one debt asset, XLM collateral contract, one vault, one controller and approved oracle/policy. Lending vault owns debt-token cash and both share ledgers; market owns locked XLM and loan records; controller owns exposure/history and proof acceptance. One contract cannot borrow from another asset's reserve. Avoid cyclic invocation; market orchestrates calls to vault and controller; vault/controller must not callback into market in the same stack. Restrict market registration/wiring/admin to authenticated roles; preserve older markets for repayments only.

## 5. Assets, price oracles and integer arithmetic

### 5.1 Asset registry

Per-network allowlist keyed by actual contract address (and classic asset issuer/code if applicable), not ticker. Fields: asset ID, display symbol, issuer/representation, token address, decimals, oracle key, feed quote currency, price max age, min/max loan amount, caps, enabled flags for deposit/borrow/withdraw, reserve limits, trustline requirements, network, test-only flag. XLM native Stellar Asset Contract is the only collateral. Reject ETH on Ethereum, arbitrary wrappers, spoofed ticker, wrong network, unauthorized assets, unsupported fee-on-transfer/rebasing semantics. Verify token transfer balance deltas where appropriate and reject mismatches. Confirm issuer restrictions/clawback/freeze risks, trustlines and native account minimum balances. Do not custody or request wallet secrets. A wallet lacking recipient trustline gets actionable UI, not lost tokens. Verify official Circle USDC/EURC and USDT0 sources; ETH representation must be explicitly selected and verified by provenance, available feed and transfer behavior. Testnet substitutes use names like tUSDC, tETH, tUSDT0, tEURC with manifest `synthetic=true`; never use mainnet IDs on testnet.

### 5.2 Oracle router

Use verified SEP-40-compatible oracle (e.g. Reflector) or documented supported Chainlink feed adapter; verify actual network deployments, supported asset identities, USD quote and heartbeat. Do not assume a feed exists because the symbol exists. Normalize XLM, ETH representation, USDC, USDT0, EURC prices to common USD micros with conservative precision. Never assume stablecoins are always $1 or EURC is $1. ETH price feed may only be used for a verified 1:1 representation with explicitly documented basis/bridge risk; otherwise require representation-specific feed or disable the market. Read prices in contract at execution, not frontend input. Reject zero/negative/future/stale/missing prices, excessive deviation from independent feed or previous trusted observation when enabled, unsupported decimals and overflow. Max staleness chosen from each feed's verified cadence; testnet baseline target 15 minutes only for feeds whose actual heartbeat supports it. Require a fresh paired quote with bounded timestamp skew. Fail closed for new loans, top-up quotes requiring prices and price-based liquidation; deposits/withdrawals and full repayment need no USD feed where economically possible. Never allow arbitrary borrower-supplied prices. Local/mock feed for unit tests only; explicitly labeled admin-fed testnet oracle if real feeds unavailable, with authenticated updates, time validation and disabled in production. Production requires a reviewed decentralized source and monitoring.

### 5.3 Formulas and rounding

Use integer math, not float/JS Number. Token amounts i128 nonnegative, decimals taken from pinned token metadata, bounded exponents; use checked wide intermediate arithmetic (review actual Soroban support) or safe mul-div routines. `B = 10000`; `S_a = 10^asset_decimals`; `S_x = 10^xlm_decimals`; `p_a`, `p_x` USD micros per whole token. For loan principal P in asset base units:

- `usd_loan = ceil(P * p_a / S_a)` for limits; floor variant for reputation.
- `required_xlm = ceil(P * p_a * collateral_bps * S_x / (S_a * B * p_x))` (avoid multiple rounding or ensure conservative result).
- `reserve = ceil(P * max(0, B - collateral_bps) / B)` in same debt asset base units; zero for 100/130/150.
- `fixed_interest = ceil(P * apr_bps * duration_seconds / (B * 31536000))`.
- `premium = ceil(reserve * guarantee_apr_bps * duration_seconds / (B * 31536000))` when reserve > 0.
- `borrower_net = P - premium` if premium withheld upfront; require positive net and display gross/net distinctly. Premium is moved to junior tranche immediately (not lent or simultaneously reserved twice); repayments are principal + fixed interest. Do not mix APR and APY.
- Current collateral USD = floor(XLM base units * p_x / S_x). Current debt USD = ceil(outstanding asset units * p_a / S_a). Health ratio = collateral USD / current principal USD, using checked cross multiplication; also show total debt including fixed interest.
- Quote bounds: borrower signs max collateral units, max interest/premium, min net proceeds, quote expiry and policy version. Recompute at execution; reject adverse movement exceeding bounds. Reserve and actual debit must equal policy; no client-authoritative values.

Example: 5,000 USDC, $1/USDC, $0.25/XLM. Quartz 30,000 XLM, Onyx 26,000, Sapphire 20,000, Emerald 18,000 + 500 USDC reserve, Diamond 14,000 + 1,500 USDC reserve. EURC at $1.10: 5,000 EURC loan = $5,500; Emerald locks $4,950 = 19,800 XLM and 500 EURC reserve, not 500 USDC. ETH at illustrative $2,500: 2 ETH = $5,000; Emerald reserves 0.2 ETH. This is debt-token exposure; if ETH rises the XLM collateral ratio falls. No claim of stable dollar guarantee value.

## 6. Passport and zero-knowledge underwriting V3

Preserve existing cryptographic primitives and trusted-setup process where sound. Add versioned `CreditAuthorizationV3` circuit (or equivalent new version) and immutable verifier key hash. Existing V1/V2 proofs must not authorize V3 loans. Rebuild circuit/proving key and verifier compatibility tests. Pin exact field encoding, public signal order and cross-language golden vectors. Never implement custom pairing arithmetic. Local browser Web Worker generates witness and proof; no private financial data or subject secret on server/RPC. Public eligibility leaks bounds; credit ID and financial activity are linkable. Explain limitations.

### 6.1 Required checks for all tiers

On-chain checks: correct verifier and key version; valid proof; approved active issuer and latest nonrevoked credential root; credential schema and expiry; policy version/hash current for selected tier/market/asset; borrower wallet authorization and proof binding; stable credit ID; network/controller/market domain; request nonce/nullifier fresh; short quote epoch and expiry; requested asset/principal, tier, duration and quote bounds bound; exact controller history version; actual history thresholds; no overdue/default block; current exposure and risk caps; sufficient XLM balance, senior liquidity and junior reserve; oracle freshness and pause status. Credential renewal preserves subject identity/history. Check actual stored history rather than witness claims. Replay nullifier consumed only on successful atomic borrow. Base tiers require proof even though no junior reserve.

Private credential fields: subject secret and commitment, monthly verified USD income, monthly obligations, verified liquid assets USD, liabilities USD, issuer-approved USD allowance, verified account/credential age, expiry/issuance epoch, schema version, salt, Merkle membership path. For 90%/70% add authenticated `risk_flags` (e.g. identity checked, income verified, no issuer-reported delinquency), bounded as bits and included in signed/Merkle leaf; not arbitrary UI booleans. Existing credentials missing new fields must be reissued, not defaulted to favorable values. User generates secret locally. Issuer controls credential authenticity/unique subject, not protocol history. Real financial accuracy remains issuer trust; external obligations not magically visible on-chain.

### 6.2 Proposed initial testnet policies (illustrative, versioned)

| Criteria | Quartz | Onyx | Sapphire | Emerald | Diamond |
|---|---:|---:|---:|---:|---:|
| Min monthly verified income USD | 500 | 750 | 1000 | 2000 | 3000 |
| Max monthly debt/income bps | 5000 | 4500 | 4000 | 3000 | 2500 |
| Min verified liquid assets USD | 500 | 1000 | 1500 | 3000 | 5000 |
| Min verified net assets USD | 0 | 250 | 500 | 1500 | 3000 |
| Minimum issuer-verified relationship age days | 0 | 0 | 30 | 90 | 180 |
| Required risk flags | Identity | Identity | Identity + income | Identity + income + no reported delinquency | Same as Emerald |
| Max requested + existing USD risk / liquid assets bps | 20000 | 15000 | 12500 | 10000 | 8000 |
| Max per-loan USD | 10000 | 10000 | 10000 | 10000 | 10000 |

These thresholds are new proposed defaults, not statistically calibrated or mandated by user. Configure via policy registry; no hardcoded frontend eligibility. Relationship age must be issuer-attested and consistent with proof epoch. No raw PII stored. Use checked nonnegative integer ranges in circuit (e.g. u64 micro amounts within field-safe multiplication bounds), explicit bit decomposition and comparison bounds. Enforce nonzero income, monthly obligations <= income * DTI cap, liquid assets >= min, total assets/liabilities semantics (net assets = authenticated total assets minus liabilities; add total_assets field if existing assets field means liquid assets), allowance >= requested + risk exposure, requested+existing risk <= liquid assets * risk ratio. Constrain issuance <= current epoch <= expiry, relationship start <= issuance and minimum age. Require obligations <= income, and for enhanced tiers verify ability-to-repay proxy: new principal+fixed interest USD plus all existing committed debt USD <= conservative projected disposable income over loan term (duration and bounds authenticated; no unsupported future income claim). Use `disposable_monthly * duration_seconds / 2592000` as conservative simple proxy with configurable haircut bps e.g. 8000 Emerald, 7000 Diamond. Existing committed debt includes principal+fixed interest, conservatively booked/marked in USD; specify exact rounding and avoid double counting new request. This is an illustrative risk screen, not a validated prediction. If it makes a demo loan ineligible, issue a realistic synthetic credential, not an exception. Short-duration products may require lower principal.

### 6.3 Public signals and contract binding

Logical fields: credential root, stable credit ID, allowance USD, policy hash, tier ID, asset/market bindings, principal base units, risk USD quote bounds (max requested USD and max prior committed exposure USD), borrower binding, duration, max XLM, max interest and premium, min net proceeds, history version, request nonce, nullifier, epoch, quote expiry, domain. Use canonical hash commitment of full request if needed to keep verifier inputs manageable; circuit must constrain the commitment from its constituent fields, verifier/controller recompute canonical encoding. All security-sensitive fields must be constrained, not just declared public. Policy hash binds underwriting thresholds, collateral ratio, APR, premium, history rule version, caps and duration constraints. Circuit verifies membership, ownership, financial inequalities, flags, freshness, request domain and nullifier derivation. Controller checks actual history and exposure (including active loan expiry) against public bounds and current policy. Never rely on history asserted by ZK witness alone. Current exposure price can move; allow conservative upper bounds signed into proof and reject if exceeded. Keep version check strict for any history mutation; regenerate proof on stale state. Proof must be single-request, single-asset, single-tier, single-wallet and network-specific. Existing canonical field-limb/address encoding must be audited for collision resistance, no silent modular reduction of arbitrary bytes. Verify Groth16 public inputs in exact compiler order and reject noncanonical field encodings. Real valid/invalid proof testnet evidence mandatory.

## 7. Global credit controller and exposure

Keep a single authority over all four markets and all existing legacy reservations. A history-qualified borrower is not automatically eligible for a loan: the controller must verify every request and capacity condition. Reserve principal in original debt-token base units and conservative USD micros. Per-credit-ID active exposure equals sum of open reservations; per-asset sums allow mark-to-market valuation. For new borrowing, calculate existing risk as the sum per active loan of max(booked USD principal+interest, fresh USD mark of principal+interest). Include legacy debt at verified USD valuation; if it cannot be priced reliably, block new loans until it is settled. Never lower booked exposure merely because ETH falls or a stablecoin depegs. Compare risk plus new committed debt to authenticated passport allowance, tier cap and global policy cap. Bound active loans per borrower (proposed 8) and supported assets to bound oracle reads and transaction resources. Controller may consume a price snapshot only if from pinned trusted oracle/market execution and independently validate relevant inputs; design authority and call graph explicitly to prevent authorized but malicious market from fabricating prices. Prefer controller reading oracle itself or a single trusted router quote used by both, with no callback cycle. Contract role allowlist is insufficient to prove honest market logic: pin reviewed code and tightly govern upgrades. Do not allow users to deploy arbitrary authorized markets.

Logical interfaces (adapt to existing ABI and supported types): `get_history(credit_id)`, `get_eligibility(credit_id)`, `get_exposure(credit_id)`, `bind_profile(wallet, proof, signals)`, `authorize_and_reserve(market, loan_id, request, proof, signals)`, `record_repayment(market, loan_id, settlement_receipt)`, `record_default(market, loan_id, settlement_receipt)`, `record_recovery(market, loan_id, recovered_amount)`. `bind_profile` requires a separate purpose-bound ownership proof or a verified existing flow; no borrowing proof reuse. It establishes wallet-to-credit-ID mapping and status, not permanent borrowing approval. Onboarding may be reverified on root/credential changes. Controller derives market identity via proper Soroban contract authorization, verifies owner of reservation, exact loan status, amounts and settlement, not caller-supplied history counters. Restrict release to market that owns reservation and once only. The implementation must document trust in approved market code and validate token settlement in that market; a claimed receipt is not cryptographic evidence of payment by itself. Controller state transition must be atomic with real settlement. No admin mutator to set history, grant credit tier, remove defaults or fabricate repayments. Migration can import verified legacy state only under audited one-time rules.

## 8. Lending vault: separate liquidity and first-loss capital

The phrase “our lending vault covers the deficit” means each asset vault manages two segregated tranches. A single senior deposit cannot both fund a loan and back its guarantee. No synthetic coverage and no reuse of reserved junior cash. Each vault holds one debt token only. Separate share balances and exchange rates per tranche.

- Senior (Lend): depositors supply the actual gross principal P. They receive principal repayments and fixed loan interest; they bear residual loss after collateral and junior coverage. Senior free cash is the maximum available for borrowing/withdrawal subject to caps.
- Junior (Cover): depositors or protocol treasury supply independent risk capital. Reserve 10% of gross principal for Emerald, 30% for Diamond. Earn risk premiums and absorb covered default principal loss; reserves cannot be withdrawn. Junior funds are not used to originate the same loan or counted as senior TVL.
- At 100/130/150%, junior reservation = 0. Senior still bears collateral market/liquidation risk. Every borrower must have valid passport proof regardless of reserve.

`VaultState` logical fields: debt_asset, market, senior_cash, senior_principal_receivable, senior_share_supply, junior_cash, junior_reserved, junior_share_supply, cumulative_interest_received, cumulative_premiums_received, cumulative_senior_loss, cumulative_junior_loss, status. Reservation key `(market,loan_id)` contains exact initial reserved amount, remaining reserve, status and version. Senior NAV = senior cash + outstanding collectible principal (at par until realized loss; disclose optimistic accounting; exclude unearned interest). Junior NAV = junior cash including reserved cash. Free junior cash = junior_cash - junior_reserved. Cash reconciliation: actual vault token balance >= senior_cash + junior_cash (exact equality in normal operation; unsolicited transfers treated as quarantined surplus, never automatically minted shares). Reserve is a restriction on cash, not a second asset. Do not subtract reserve from junior NAV twice. Realized loss reduces corresponding NAV; release reserve does not create profit. No double count of collateral (held by market), principal receivable and cash, or protocol-owned deposits. No floating-point accounting.

### 8.1 Deposit, redemption and share arithmetic

`deposit(owner, tranche, amount, min_shares)` transfers actual allowlisted asset, calculates shares on pre-deposit NAV, updates state. Initial exchange rate uses a documented fixed scale; protect first-deposit/inflation and donation attacks with virtual shares/assets or reviewed minimum locked seed liquidity. For subsequent deposits, `shares=floor(amount*total_shares/NAV)` (adjust for virtual amounts if used); reject zero shares and minimum slippage failure. `redeem(owner,tranche,shares,min_assets)` burns authenticated shares and pays floor proportional NAV only if free cash can cover redemption. Never withdraw reserved junior funds, XLM collateral or senior principal receivables. Do not promise immediate exit. If insufficient cash, return explicit error and show max currently redeemable shares; optional withdrawal queue P1. Define insolvency behavior: if NAV=0 with shares outstanding, pause new deposits, do not silently reset share price; use reviewed recapitalization/wind-down process. Avoid burning shares without successful transfer. Prevent same-ledger mint/redeem rounding profit. Consider deposit/withdraw cooldown or epoch treatment to mitigate frontrunning losses; disclose NAV at par and run-risk. Test all rounding boundaries.

### 8.2 Borrow funding and reserve

Market-only `fund_loan(loan_id, borrower, principal, reserve, premium)` checks senior cash >= P and junior free cash >= reserve, exact policy-derived amounts and duplicate reservation; reserve junior cash; reduce senior cash by P and add P to senior receivables; add premium to junior cash if withheld; transfer P-premium to borrower. Actual token balance decreases by P-premium and accounting matches. Premium must not be used to satisfy the initial reserve requirement; check junior free cash first. Loan principal remains P, not net. Zero-reserve loan premium must equal zero. If any step fails, entire transaction reverts. Do not expose arbitrary `fund_loan` to users or allow wrong market, asset, beneficiary or loan ID. Reserve fixed in debt token until full repayment or final settlement (P0 full-only repayment). No dynamic additional junior commitment without explicit new capital and opt-in policy. Coverage is not unlimited and does not guarantee interest or future price moves.

### 8.3 Successful repayment and default

On repayment vault receives P + I from borrower (directly or verified transfer via market), decrements principal receivable P, increments senior cash by P+I, records I earned, releases entire unused junior reservation. Premium is already junior earnings. Return original locked XLM, including topups, in same atomic transaction; no oracle needed. No duplicate repayments. On liquidation/default settlement market transfers realized debt-token proceeds to vault; apply principal first, then interest, then return surplus to borrower. Let R = actual principal recovered from XLM sale, capped P. Junior payout J = min(P-R, reserved). Internally reclassify J from junior cash to senior cash; no mint/no fake external transfer. Decrement senior principal receivable P; senior cash increases R + J + recovered interest; junior cash decreases J; junior reserved decreases original reservation; release unused reserve. Senior principal loss = P-R-J; junior realized loss = J. Unpaid interest recorded separately, not covered by reserve and never counted as earned. Preserve recovery claim for actual uncompensated principal losses including junior payout, no double recovery. Additional actual recovery payments allocate to harmed tranches by fixed documented waterfall (senior residual principal first, junior payout next; no surplus retained). Do not treat internal reclassification as new TVL.

Example: Emerald 5,000 USDC, reserve 500; sale recovers 4,400 USDC principal, junior pays 500, senior loses 100. Junior loses 500; borrower owes recovery of 600 principal under policy, not 100 or 1,100. If sale recovers 4,900, junior pays 100 and releases 400. If sale recovers 5,100 and interest due 80, senior earns 80, borrower receives 20 surplus, junior reserve released. These are scenarios, not guaranteed sale prices.

### 8.4 APR and yield presentation

All APRs are versioned demonstration parameters. Proposed borrower fixed APRs: Quartz 8%, Onyx 9%, Sapphire 10%, Emerald 11%, Diamond 12%; junior guarantee APR charged on reserved amount: Emerald 12%, Diamond 18% annualized, prorated and withheld upfront. Higher risk does not automatically mean cheaper loan. Agent may tune policies only through documented ADR; do not pretend calibrated or risk-free. Senior earned interest per period comes from actual repayments; junior earnings from actual premiums minus realized losses. Display illustrative utilization-based gross APR (`weighted outstanding loan APR * principal receivable / senior NAV`) and actual annualized net return only if sufficient measured time series (with denominator/time window disclosed). Junior expected premium run-rate based on active reservations or realized period earnings, clearly distinguish already received premiums from future accrual; avoid double annualization. If history insufficient show “Not enough data” rather than 0% or fabricated returns. APR may be negative after losses; no promise of fixed investor yield. No yield funded by printing assets or paying old depositors from new capital. Show each asset and tranche's cash, receivables, reserve utilization, losses, withdrawable liquidity, estimated APR, asset-denominated earnings and risk explanation. Do not compare APR without currency/asset risk context.

## 9. Lending market, collateral custody and lifecycle

Extend `lending-market` with typed per-asset configuration. Suggested logical data:
`Loan {id, credit_id, borrower, debt_asset, principal, interest, premium, net_received, collateral_asset, locked_xlm, initial_collateral_bps, maintenance_bps, reserve, origination_asset_price, origination_xlm_price, booked_usd, due_at, opened_at, tier_id, policy_hash, history_rule_version, count_eligible, status, liquidation_started_at, settled_at, actual_recovery, senior_loss, junior_loss}`.
States `Active`, `Liquidating`, `Repaid`, `Defaulted`, `Liquidated`. Terminal states immutable; recovery claim separate. Use checked time arithmetic, stable numeric IDs, versioned storage. Old loans retain old terms and original collateral token. Do not apply XLM custody assumptions to legacy ZUSD. Loans use fixed term (proposed 7–180 days bounded per policy) and fixed interest for P0. Full repayment allowed anytime before irreversible liquidation sale; no additional interest accrued after origination unless existing legacy terms require it. No new partial repayment support unless existing semantics are safely preserved; if preserving partials, update principal/interest/reserve proportions and test exact accounting, qualification only at full closure.

Logical entrypoints: `quote(request)` read-only; `borrow(request,proof,signals)`; `repay(loan_id,payer)`; `add_collateral(loan_id,amount)`; `get_health(loan_id)`; `start_liquidation(loan_id)`; `settle_liquidation(loan_id,buyer,max_payment,min_xlm)`; `resolve_default(loan_id,payer,amount)`; `get_loan(loan_id)`; bounded per-user pagination; admin pause/upgrade/config through role checks. Choose function names compatible with existing client. Borrower authentication binds recipient; third-party repayment allowed only with payer auth and always returns collateral to original borrower. No arbitrary seizure, collateral withdrawal or collateral substitution while debt active. Allow XLM topup, no history credit. A quote is not a reservation or approval. Recompute prices/terms at transaction execution, verify all user slippage bounds, no frontend-only authorization.

```mermaid
sequenceDiagram
  participant U as Borrower
  participant M as Market
  participant O as Oracle router
  participant C as Controller
  participant V as Vault
  U->>M: borrow(request, ZK proof)
  M->>O: fresh XLM/debt prices
  M->>C: verify passport, history, global exposure
  C-->>M: authorized reservation
  M->>M: lock exact native XLM via token transfer
  M->>V: reserve junior, disburse net principal
  V-->>U: debt token transfer
  M->>M: persist loan + emit event
  Note over M,V: Any failure rolls back every transfer and state update
```

### 9.1 Price risk, maintenance and liquidation

XLM is volatile; debt tokens can change USD value, particularly ETH and EURC. Reserving initial deficit does not protect from all price movements. Define maintenance ratio against current principal USD, not full loan plus junior coverage. Suggested versioned maintenance ratio = floor(initial collateral bps * 80%): Quartz 120%, Onyx 104%, Sapphire 80%, Emerald 72%, Diamond 56%. This avoids immediate liquidation of newly opened undercollateralized loans, but accepts residual price risk; not calibrated. Separate UI health ratio for total debt and risk coverage. If current collateral ratio falls strictly below maintenance, or ledger timestamp exceeds due time without repayment, permissionless `start_liquidation` marks loan and locks new borrowing; on-time repayment at exact maturity still permitted. Maturity trigger needs no oracle, sale does. Use fresh prices for price trigger. No liquidation on stale feed. User can top up/repay before sale; if not overdue and price health restored, permissionless cancel liquidation after verified fresh quote; record no terminal default unless actual settlement; document risk of repeated trigger. Suggested 30-minute cure grace after price trigger, zero additional grace after maturity (make configurable); buyer cannot seize during cure period. For overdue repayment before sale, close late and disqualify discounts. No promise that price will remain stable during grace. Liquidation status blocks unrelated new borrowing until resolved.

P0 implementation: permissionless atomic purchase of entire XLM collateral lot in exchange for exact debt token payment, using verified price ratio and bounded policy discount (proposed 5%, max 10%); this is a simple fixed-price liquidation sale, not an invented DEX API. At sale compute `bid = ceil(floor(locked_xlm * p_x / S_x) * (10000-discount_bps) * S_a / (10000*p_a))` with safe rational rounding; verify fresh paired prices, min/max slippage and borrower state. Buyer authorizes actual debt asset transfer into vault; market transfers XLM to buyer only after payment; apply waterfall in section 8.3; return debt-token surplus to borrower; record default/liquidation and controller settlement atomically. Disclose that borrower collateral surplus paid in debt asset after sale, not returned as XLM. If bid exceeds debt, surplus returned; no protocol windfall. If bid zero or unrepresentable due to dust, use explicit reviewed dust policy, no free seizure. A keeper may supply actual liquidity from its own wallet; no fabricated buyer or protocol mint. Do not sell at arbitrary admin-selected price. No sale without oracle even after maturity. If no buyer, keep loan Liquidating and reserve locked; track overdue duration and disclose unresolved bad debt; no withdrawal based on imaginary sale proceeds. Mark risk/NAV limitations and pause new loans on affected market when unresolved liquidation exceeds policy limit. A more advanced auction, partial lot, external DEX adapter or in-kind wind-down requires separate reviewed ADR and tests. Do not claim immediate or guaranteed liquidation. Loss risk and liquidity liveness are explicit P0 limitations.

```mermaid
stateDiagram-v2
  [*] --> Active: valid borrow
  Active --> Repaid: full token repayment
  Active --> Liquidating: overdue or below maintenance
  Liquidating --> Active: price cured before sale, not overdue
  Liquidating --> Repaid: full repayment before sale
  Liquidating --> Defaulted: overdue collateral sale + reserve waterfall
  Liquidating --> Liquidated: price-trigger sale + reserve waterfall
  Repaid --> [*]
  Defaulted --> [*]
  Liquidated --> [*]
```

## 10. Contract roles, storage and events

Preserve original issuer/admin/market roles. Add oracle configuration admin (cannot freely set real network prices), vault market authority, pause guardian, and read-only public queries. Borrow/repay/deposit/redeem require actor auth; cross-contract calls use real Soroban authorization tree, not frontend flags or `mock_all_auths` as final evidence. Market cannot draw another asset vault, spend another borrower's collateral, release another market's reservations, settle twice, or alter immutable loan terms. Pause new borrow and deposit separately; keep repayment and safe exits available. Emergency pause price sale only for oracle compromise, not arbitrary confiscation. Sensitive upgrades require approved admin and version compatibility. No untrusted callbacks/reentrancy assumptions; verify runtime behavior, avoid cycles and checks-effects-interactions violations. Use transaction rollback tests with failing token and cross-contract calls. Permanent reputation/default/nullifier/share/loan keys use persistent storage and monitored TTL; restore archive before use. Never use absent persistent financial data as zero unless initialization is proven. No unbounded iteration; maintain indexes/counters and pagination.

Event schema versioned: `ProfileBound`, `TierEligibilityChanged` (derived or event after history change, no fake automatic approval), `LoanOpened`, `CollateralAdded`, `LoanRepaid`, `LiquidationStarted`, `LiquidationCancelled`, `LoanSettled`, `DefaultRecovery`, `HistoryUpdated`, `VaultDeposited`, `VaultRedeemed`, `GuaranteeReserved`, `GuaranteeReleased`, `GuaranteePaid`, `PolicyActivated`, `AssetConfigured`, `Paused`. Include asset contract, loan/credit ID, amounts, timestamp, schema version and relevant policy IDs; do not publish witness, credential secret or raw attributes. Public stable credit ID and on-chain loan history are linkable; present privacy warning. User profile may show local private data only after user action.

Error categories: invalid proof/key/encoding/domain, revoked credential, expired proof, stale history, tier locked, past delinquency, overdue exposure, unresolved default, insufficient allowance, incorrect asset/market, oracle stale/unsupported/divergent, quote expired/slippage, insufficient XLM, insufficient senior liquidity, insufficient reserve, unauthorized, duplicate reservation, invalid status, not liquidatable, cure period, trustline/transfer failure, overflow, withdrawal illiquidity, paused, migration required. Maintain stable error IDs and frontend human-readable mapping; no private values in errors.

## 11. Frontend redesign — existing web app migration

Keep existing visual system where good. This is a functional lending application, not a proof dashboard. Preserve existing security lab and protocol explorer as secondary navigation; remove passport internals from landing and primary dashboard. Wallet-based signup/connection and profile creation; no conventional password database unless already needed. Do not request seed phrase. Read-only landing and vault browsing without wallet. Wallet-specific profile and history after connection. Funding vaults needs wallet auth, not a borrower passport, unless an independently required compliance rule is documented; passport mandatory for borrowing, not simply viewing or repaying. A revoked/expired passport must not stop repayment or safe fund withdrawal.

### 11.1 Routes and navigation

| Route | Purpose |
|---|---|
| `/` | Landing: borrow against XLM, asset list, real fetched protocol metrics, primary Take a Loan CTA, secondary Fund a Vault CTA |
| `/onboarding` | Wallet connection, network verification, profile setup, passport import/issuance and verification, progress states |
| `/dashboard` | Primary borrower overview: active loans, next due, risk health, available tiers/credit, borrow and repay actions, recent activity |
| `/dashboard/borrow` | Loan configuration, quote, eligibility, ZK proof, wallet signing, result |
| `/dashboard/loans/[id]` | Position, collateral, principal/interest/premium, due, repayment, topup, health and liquidation status |
| `/dashboard/history` | Real on-chain closed loan list and repayment milestones |
| `/profile` | Wallet info, passport import, local verification, credential renewal, issuer/status/expiry, proof privacy, reputation and tier progress |
| `/vaults` | Four assets, senior/junior tabs, liquidity, reserve capacity, APR estimates and risk |
| `/vaults/[asset]` | Fund/redeem vault shares, balances, positions, available withdrawal and risk disclosure |
| `/portfolio` | Optional combined lending deposits and loan positions; redirect old routes if needed |
| `/security-lab`, `/protocol` | Existing adversarial demo and deployment graph updated for V3 |

Use route aliases/redirects for previous `/passport`, `/proof`, `/loans`, `/markets` links; don't break existing deep links. Passport-specific proof studio belongs in profile as expandable advanced panel, not main navigation. Borrow flow includes inline proof status/generation but no unnecessary private profile values.

### 11.2 Quick-loan flow

```mermaid
flowchart LR
  A[Landing: Take a Loan] --> B{Wallet connected?}
  B -->|No| C[Connect / signup]
  B -->|Yes| D{Valid bound passport?}
  C --> D
  D -->|No| E[Onboarding: import/issue + local proof + bind]
  E --> F[Dashboard]
  D -->|Yes| F
  F --> G[Choose borrow asset, amount, term, tier]
  G --> H[Quote + eligibility + proof]
  H --> I[Simulate and wallet sign]
  I --> J[Confirmed loan position]
```

Keep intended destination and nonsensitive form inputs across connection/onboarding, prevent open redirects. Profile onboarding distinguishes wallet connected, local credential valid, on-chain proof accepted and current credential status. Verification is never a blanket loan approval. Use real controller profile status, not localStorage `verified=true`. If root rotates/credential expires, prompt reverify before borrowing; dashboard remains accessible for repayment. Handle rejected wallet permission, wrong network, no trustline, insufficient XLM fees, invalid/expired passport and pending RPC. Redirect verified users from CTA to dashboard with prominent Borrow button or opened borrow view, consistent with user's requested dashboard-first flow.

### 11.3 Dashboard and loan form

Top summary: connected wallet, credit tier currently history-unlocked, active loans count, borrowed principal by asset, booked/live USD exposure, available passport credit (conditional), locked XLM, next due date, alerts. No summing different token amounts without actual USD conversion; show unavailable if price stale. Active loan cards/table: asset logo/symbol and issuer/demo badge, principal, total due, XLM units and USD value, collateral ratio, tier, due timestamp, status, health, repay and add collateral. Display warning when near maintenance, overdue or reserve capacity insufficient. Borrow form: asset selector four assets, amount in chosen token or USD input with explicit conversion, maturity, tier cards (locked reason and collateral %), quote of required XLM, USD value, reserve in debt token, gross vs net proceeds, interest, premium, total repayment, current/maintenance ratio and slippage bound. Show real balance and minimum fee/account reserve. Locked tier cards explain exact missing principal volume/count, passport criteria or default restriction. Use verified on-chain status; don't mislead that history threshold alone guarantees credit. At exact USD threshold show “More than $X required.”

Proof lifecycle: load pinned artifact hashes, local witness, proof generation in worker, local verify, simulate, wallet sign, submit, poll actual tx, update confirmed state. Invalidate proof on asset/amount/tier/term/wallet/policy/history version/bounds/network change. Do not use stale proof automatically. Handle failed simulation with reason and refresh. A timeout is unknown, not failed; check hash before retry to avoid duplicate borrow. Show transaction explorer link only from real hash/network. Repay action displays exact owed tokens, checks balance/trustline, no new passport proof required, simulates then signs, updates history only after confirmed settlement. Full repayment preview shows XLM return, interest, whether history credit qualifies, and next milestone. No fake frontend progress after a failed chain transaction.

### 11.4 Profile and credit history

Separate profile sections: wallet identity and network; passport card with issuer, expiration, active/revoked/stale status, verify/renew/import; local sensitive financial attributes behind reveal control; safe export/import and secret loss warning; eligibility breakdown (public thresholds and private local pass/fail, no server disclosure); proof studio and artifact version; reputation timeline and progress. Display five named tiers with exact rules. Progress bars use qualified USD and count independently, not average. Show late/default/liquidation record, any current overdue, remediation status, and explain discounted tiers disqualified by historical late/default under current policy. Distinguish lifetime principal repaid vs qualifying principal and lifetime repayments vs qualifying loans. No editable history. On-chain history pagination and tx link. Private witness held client-side only, no analytics/crash logs, no server action transmission, no plaintext localStorage by default. Wallet connection state is not verification. Document that issuer knows attested data and public history is linkable.

### 11.5 Vault funding UX

Four distinct asset cards with token identity, network, gross assets/NAV, free senior liquidity, junior available/reserved, total loss, indicative APR and real user position. Funding CTA -> select asset -> select Lend (senior) or Cover (junior) -> enter token amount -> preview shares, share price, variable APR estimate, lock/liquidity/asset/default risks -> simulate -> sign -> confirm. Show existing deposits, shares, asset-equivalent redeemable value, accrued realized returns (if data available), max currently withdrawable and pending/reserved liquidity. No misleading guaranteed APR or “risk-free” labels. Junior tranche requires explicit risk acknowledgment. Withdrawal preview shows min assets and illiquidity error, never marks complete before confirmation. User may deposit any one or several of the four assets, but pools are segregated; don't route deposits to another asset automatically. Funding need not require borrower history. Use accurate empty/loading/error/stale states and mobile accessible layouts, keyboard support, labels and contrast. Existing dashboard chart data should be on-chain or explicitly labeled illustrative.

## 12. Backend, SDK and indexing

Reuse existing issuer and local prover. Backend optional for read-only indexing and cached analytics, never authority over lending approval or history. If existing service exists, add indexed events for new assets, tranches, loans, repayments, history, oracle snapshots and settlements. Persist cursor/ledger/event IDs, deduplicate, handle RPC pagination/history retention, network reset and backfill. Reconcile indexed summaries with contract reads; label stale data and fall back to authoritative RPC. Do not index private witness or raw credential. No private keys in backend except existing isolated issuer/admin tooling with explicit permissions. Browser SDK updates generated bindings, typed asset config, bigint amounts, canonical request hash/public signals, quote math, history queries, proof versioning and transaction confirmation. Local preview math mirrors contract, not authoritative. Separate generated bindings per version; deployment manifest maps legacy and V3. New optional keeper service reads health and submits permitted liquidation transactions using its own funded wallet; no special bypass, no forced background operation required for demo. Document liquidation liveness dependence on real buyers.

## 13. Migration plan and proposed file locations

First inspect `git status`, current branch, project tree, prior `AGENTS.md`, contract code and state layout, tool versions, tests, current deployed manifest, UI routes and existing loans/deposits. Run baseline tests and record actual results; no silent deletions. Create migration branch/checkpoint. Do not overwrite a live V2 contract blindly. Prefer deploying V3 markets/vaults and upgrading shared controller/registry only with proven storage compatibility. Preserve controller domain/credit ID and all active exposures. If in-place controller upgrade unsafe, keep legacy controller authoritative for legacy loans and block V3 until audited import/synchronization prevents double borrowing; no parallel credit limit reset. If repo is local-only and no real user state exists, clean testnet redeploy allowed with explicit documentation; preserve historical test fixtures and migration tests. Never silently migrate user funds or claim old deposits automatically become new vault shares.

Proposed paths (adapt after inventory):

```text
contracts/
  credential-registry/src/{lib,storage,migration}.rs
  policy-registry/src/{lib,tiers,storage}.rs
  credit-controller/src/{lib,history,eligibility,exposure,migration}.rs
  zk-verifier/src/lib.rs
  asset-registry/src/lib.rs
  oracle-router/src/{lib,validation,math}.rs
  lending-vault/src/{lib,shares,reserves,settlement,storage}.rs
  lending-market/src/{lib,loans,collateral,liquidation,migration}.rs
crates/
  protocol-types/src/{lib,assets,tiers,history,loans,proof,vault}.rs
  interfaces/src/lib.rs
  fixed-point/src/{lib,price,shares}.rs
circuits/
  credit_authorization_v3.circom
  components/{credential_v3,underwriting,request_binding}.circom
  tests/
sdk/
  bindings/
  credentials/
  prover/
  markets/
  vaults/
apps/web/
  app/page.tsx
  app/onboarding/page.tsx
  app/dashboard/page.tsx
  app/dashboard/borrow/page.tsx
  app/dashboard/loans/[id]/page.tsx
  app/dashboard/history/page.tsx
  app/profile/page.tsx
  app/vaults/page.tsx
  app/vaults/[asset]/page.tsx
  components/{loan,vault,profile,tiers,layout}/
  lib/{assets,oracle,quotes,transactions,history}/
  workers/
apps/issuer/
scripts/{migrate,deploy,wire,seed,verify-artifacts}/
tests/{migration,authorization,integration,invariants,adversarial}/
docs/{MIGRATION,ARCHITECTURE,ECONOMICS,CIRCUIT,THREAT_MODEL,TESTING,DEMO,DEPLOYMENT,TOOLCHAIN}.md
PROGRESS.md
```

Migration audit: inventory every live V2 loan, collateral custody, outstanding principal, shares, token balances, nullifiers, issuer roots, policy IDs and controller exposure. Snapshot and reconcile state before/after. Disable new legacy loans, keep legacy repayment/withdrawal/default paths. Existing closed loan history may count only if verified exact full on-time repayment, actual loan age, unique ID and trustworthy origination USD valuation (ZUSD must have proven valuation; otherwise do not fabricate historical USD totals). Use one-time migration markers and idempotent imports, never allow admin to enter arbitrary qualifying totals. Document excluded legacy history and reason. Preserve past delinquency and unresolved defaults if verifiable. If completeness cannot be proven, do not grant discounted tier from uncertain history. New V3 proof key separate from legacy; retain old verifier only where required. Legacy repayments must continue updating unified exposure, without counting same closure twice. Dry-run on local/testnet fork fixture; require explicit confirmation before irreversible upgrade. Rollback plan is versioned code rollback only where storage semantics permit; never roll back financial state to erase transactions. Reconcile token balances and reservations after each step.

## 14. Caatinga deployment and official documentation

Use existing Caatinga setup and generated artifact workflow. Verify current pinned CLI with its actual help/docs; do not invent flags or config keys. Add asset registry, oracle router, V3 verifier, shared controller and per-asset vault/market instances to dependency graph, register/wire through actual supported `ctg wire` workflow and verify authorization. Maintain network-specific manifests with exact token IDs, issuer, decimals, synthetic status, oracle source/feed/timestamps, contract IDs/WASM hashes, VK/circuit hashes, schema version and wiring transactions. Confirm deployed configuration from chain reads. Build with real ZK workflow (`ctg zk init`/`ctg zk build` where supported, or documented original circuit alternative and actual Caatinga deployment). Reuse previous working flow rather than breaking it. Separate admin, issuer, borrower, senior LP, junior LP and liquidation buyer accounts. Testnet synthetic assets only where genuine assets unavailable; label all. No mainnet keys or hardcoded unknown contract addresses. Confirm actual resource limits, trustlines and fee balances through simulation. No automatic cross-chain bridge. Add `make`/package scripts as project-owned wrappers only, not claimed native CLI syntax.

Official research starting points (verified relevant public documentation pages during specification preparation; exact runtime version, token IDs, availability, oracle contracts and Caatinga config not verified):

- Stellar developer docs: https://developers.stellar.org/
- Stellar cross-contract calls: https://developers.stellar.org/docs/learn/fundamentals/contract-development/contract-interactions/cross-contract
- Stellar persistent storage and migration: https://developers.stellar.org/docs/build/guides/storage/use-persistent
- Stellar oracles: https://developers.stellar.org/docs/data/oracles
- Reflector docs: https://reflector.network/docs and https://reflector.network/docs/interface and https://reflector.network/oracles
- Circle USDC/EURC on Stellar: https://stellar.org/products-and-tools/circle-usdc-eurc
- USDT0 on Stellar: https://developers.stellar.org/launch/usdt0 (mainnet availability does not imply testnet token availability)
- Stellar Chainlink price feed overview: https://stellar.org/blog/developers/ways-to-read-chainlink-prices-on-stellar-data-feeds-and-data-streams
- Caatinga: https://github.com/Dione-b/caatinga and https://dione-b.github.io/caatinga/
- Circom: https://docs.circom.io/ ; snarkjs: https://github.com/iden3/snarkjs ; circomlib: https://github.com/iden3/circomlib

Research official token issuers and selected ETH representation before registering. Record actual verification evidence in deployment documentation. No native Ethereum ETH transfer on Stellar; representation carries issuer/bridge and basis risk.
