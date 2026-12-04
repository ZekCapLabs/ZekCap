# ZekCap Threat Model

> **Mandatory Track B Deliverable:** Documents protected assets, threat actors, trust boundaries, concrete mitigations enforced by circuits/contracts/client tooling, and honest residual risks and limitations.

---

## 1. Protected Assets

1. **Private Borrower Financial Witness:** `income`, `monthly_debt`, `assets`, `subject_secret`, `salt`, and Merkle membership path.
2. **Global Exposure Integrity:** No borrower may borrow across participating markets (`Market A`, `Market B`) in excess of their cryptographically authenticated `allowance`.
3. **Nullifier Uniqueness & Replay Protection:** Valid proofs cannot be replayed on the same market, across markets, or via alternative BN254 modulus `n + r` representations.
4. **Issuer Merkle Root Authority:** Only authorized issuers (`is_issuer == true`) can publish monotonically versioned roots; prior roots cannot be silently reactivated after retirement or revocation.
5. **Policy Immutability & Custody:** Historical policy versions are immutable; active loans snapshot policy terms (`interest`, `collateral`, `due_at`) at origination; market SAC custody satisfies `sac_balance >= available_liquidity + locked_collateral_total`.
6. **Proving Key & Verifier Correspondence:** Browser proving artifacts (`.wasm`, `.zkey`, `verification_key.json`) match on-chain `zk-verifier.vk_metadata()` (`CIRCUIT_HASH`, `VK_HASH`, `N_PUBLIC = 12`; `N_PUBLIC = 18` for `zk-verifier-v3`).

---

## What the Proof Guarantees

A valid `CreditAuthorizationV1` proof accepted by `CreditController` means that the prover knows a witness for which all of the following hold:

| # | Guarantee | Enforced by |
|---|---|---|
| G1 | A credential with these hidden attributes is a leaf of the Merkle tree with the public `root` | Circuit, depth-16 Poseidon inclusion |
| G2 | The prover knows the `subject_secret` committed in that leaf | Circuit |
| G3 | `income >= min_income`, `assets >= min_assets` and `debt * 10000 <= income * max_dti_bps` for the policy with the public `policy_hash` | Circuit, 64-bit operands and 80-bit products |
| G4 | The public `allowance` is the one the issuer put in the credential | Circuit |
| G5 | `0 < amount <= allowance`, `amount <= max_principal`, credential not expired in `epoch` | Circuit |
| G6 | `credit_id` and `nullifier` derive from the same secret, so one credential cannot produce two credit identities in one `credit_domain` | Circuit |
| G7 | The proof is bound to one market, borrower address, amount, nonce, policy, day and controller | Circuit and controller |
| G8 | The root and the policy are active, the nullifier is unused and total exposure stays within `allowance` | Controller. The circuit cannot see ledger state |

## What the Proof Does Not Guarantee

- That the attributes are true. The issuer is trusted, and in this demo it is synthetic.
- That one person holds only one credential. Uniqueness is checked off-chain by the issuer.
- That the borrower will repay, or has no debt outside ZekCap.
- That the prover is the person the credential was issued to. A shared secret and envelope can be used by anyone.
- Unlinkability. `credit_id`, `allowance`, `amount` and the wallet address are public, and loans of one credential are linkable across markets.
- Soundness against whoever ran the trusted setup. Phase 2 was a single-party demo ceremony.

Every rejection path is covered by automated tests and by [seven transactions rejected on Testnet](../deployments/testnet/rejection-evidence.json).

---

## 2. Trust Boundaries & Assumptions

| Boundary | Trusted For | Untrusted / Constrained By |
|---|---|---|
| **Synthetic Local Issuer (`apps/issuer`)** | Accuracy of synthetic attributes (`income`, `debt`, `assets`, `allowance`), synthetic `subjectRef` Sybil screening, custody of local `roster.local.json`. | **Does NOT learn borrower `subject_secret`.** Cannot forge proofs spending borrower funds or create valid proofs without knowing `subject_secret`. |
| **Borrower Client (`sdk/prover`, Web Worker)** | Safekeeping local `subject_secret` and local credential JSON; verifying SHA-256 artifact manifests before proving. | Zero trust on-chain: all financial constraints, domain separators, policy hashes, Merkle proofs, nullifiers, and allowances are cryptographically checked by `zk-verifier` and `credit-controller`. |
| **Approved Lending Markets (`Market A`, `Market B`)** | Honest custody of pooled funds and honest invocation of `credit-controller.release(...)` upon loan repayment or default settlement. | Registered strictly by protocol `admin`; unregistered or forged market addresses fail `market.require_auth()` and `MarketEnabled` checks. |
| **Protocol `admin`** | Key management for registering markets, pausing contracts in emergencies, rotating issuers, and configuring initial domains (one-shot). It cannot swap the verifier: verifier addresses are fixed at deployment and no contract has an upgrade entry point. | Cannot silently alter active loan terms, cannot reactivate retired/revoked Merkle roots, cannot overwrite historical policy versions, and cannot reconfigure controller domains once set. |
| **Groth16 BN254 Phase 2 Setup** | Demo ceremony contributed ephemeral randomness (`snarkjs zkey contribute`) and discarded toxic waste without persistence. | Single-party demo setup; **not** a production multi-party ceremony. |

---

## 3. Threat Actors & Concrete Mitigations

### A. Dishonest Borrower (Over-Borrowing, Stale Roots, Policy Downgrades, DTI Overflow)
- **Split-market over-borrowing:** Mitigated atomically by `credit-controller`. `authorize_and_reserve` sums `exposure[credit_id] + amount <= allowance` across all markets sharing the same stable `credit_id` (verified by real `3,000 (A) + 2,500 (B) = 5,500` pass, `5,000 (B)` reject under `10,000` allowance).
- **Fake `credit_domain` Sybil inside ZK:** In `CreditAuthorizationV1`, `domain === Poseidon3(TAG_PROOF_DOMAIN, 1, credit_domain)`. Because `domain` (`public[10]`) is pinned on-chain by `CreditController`, a prover cannot substitute an arbitrary `credit_domain` to derive a second `credit_id`.
- **DTI integer wraparound:** Because `income` (`<= 2^64`) times `max_dti_bps` (`<= 10,000`) reaches `~78` bits, `EligibilityCheckV1` applies `Num2Bits(80)` + `LessEqThan(81)` on `monthly_debt * 10000 <= income * max_dti_bps` (preventing 64-bit modular wraparound).
- **Underflow / negative balances:** Smart contracts check `amount > 0` and explicit balance bounds (`checked_sub_nonneg`) before subtracting (`SRB-TOK-01`), and `Num2Bits` constrains every numerical circuit signal before comparisons.
- **Allowance downgrade while loans are active:** Controller stores canonical allowance from active credentials; if renewed allowance decreases below current `exposure`, new borrows fail with `AllowanceExceeded` without disrupting repayment of existing active loans.

### B. Replay, Malleability & Double-Encoding Attacks
- **`n` vs `n + r` Soroban Host Reduction (`soroban-examples` PR #396):** Soroban `Bn254Fr::from_bytes` silently reduces scalars mod `r`. Both `zk-verifier` (`verify_embedded_proof`) and `credit-controller` (`PublicSignals::validate_canonical`) enforce big-endian `< BN254_FR_MODULUS_BE` on all scalars BEFORE host conversion, Poseidon hashing, or nullifier storage.
- **Same-market / cross-market replay:** Nullifier binds `TAG_NULL_*`, `subject_secret`, `proof_domain`, `market_binding` (`SHA-256(ScVal::Address(market).to_xdr()) mod r`), `nonce != 0`, `borrower_binding`, `amount`, `policy_hash`, and `epoch`. Consumed nullifiers live in `Persistent` storage and fail closed on replay (`Replay`).
- **Front-running / proof copying:** `borrower_binding` is baked into the ZK `nullifier` AND verified against caller `borrower` via both `lending-market` top-level `borrower.require_auth()` and `credit-controller` `borrower.require_auth_for_args((market, borrower, amount, signals))`.

### C. Malicious / Compromised Market or Policy Manipulation
- **Market spoofing:** `CreditController` enforces `market.require_auth()` and `MarketEnabled(market) == Some(true)`. Market B cannot reserve or release loans belonging to Market A.
- **Disabled market lock-in:** `disable_market` blocks new reservations (`UnknownMarket`) while explicitly permitting `release` for existing active loans.
- **Retroactive policy rugged terms:** Policy versions are append-only immutable records indexed by `(market, version)`; active loans snapshot `interest`, `collateral`, `due_at`, and `policy_version` in `Loan`. `lending-market.set_controller` rejects changes whenever `outstanding_principal > 0`.

### D. Archival / Storage TTL & Infrastructure Risks
- **Silent nullifier/exposure loss:** All critical state (`ConsumedNullifier`, `Exposure`, `MarketExposure`, `Reservation`, `Loan`, `LpShares`, `Root`, `Policy`) lives exclusively in Soroban **`Persistent`** storage (never `Temporary`), extended explicitly on every mutation plus dedicated `extend_*_ttl` maintenance helpers. Missing or expired roots/policies **fail closed**.
- **Proving artifact tampering:** `apps/web/workers/prover.worker.ts` fetches `.wasm`/`.zkey` verified against `0x0061736d` WASM magic header and pinned SHA-256 hashes from `manifest.json`, matching on-chain `zk-verifier.vk_metadata()`.
- **Signer account mismatch:** Frontend wallet adapter checks `result.signerAddress === expectedAddress` after signing and refuses non-Testnet networks.

---

## 4. Documented Residual Risks & Limitations

1. **Trusted Synthetic Issuer:** On-chain contracts verify issuer signatures on Merkle roots, not off-chain tax/bank truth or real-world KYC deduplication across distinct synthetic commitments.
2. **Credential Collusion / Secret Sharing:** If a borrower voluntarily exports and sells/lends their raw `subject_secret` and credential JSON to a colluding third party, the protocol treats both as the same `credit_id` subject to shared global exposure limits.
3. **Privacy Scope (Pseudonymous Public Signals):** While exact `income`, `monthly_debt`, and `assets` remain hidden in zero knowledge, `credit_id`, `allowance`, borrowed `amount`, borrower Stellar address, loan timings, and participating market are visible on the public Stellar ledger.
4. **Approved Market Trust Boundary (P0):** `CreditController` trusts registered `LendingMarket` WASM deployments to report `release` honestly once principal is repaid or defaulted collateral settled.
5. **Same-Asset Collateral Simplification:** Demo pools use a single 7-decimal `ZUSD` SAC for both loan principal and collateral (`collateral_bps >= 10000 + max_interest`) to avoid external price oracle dependencies in P0; under-collateralized or multi-asset lending is outside P0 scope.
6. **Single-Party Demo Ceremony & Browser Side-Channels:** Phase 2 `.zkey` used single-party ephemeral entropy rather than a distributed MPC ceremony, and JS/WASM browser environments cannot guarantee cryptographic zeroization of freed linear heap memory.
7. **Off-Protocol Debt Invisibility:** Global exposure reflects loans originated within ZekCap's connected markets only.
8. **Public Demo Passports (Testnet only):** Ten synthetic credentials are published with their secrets so that visitors can try the protocol. They give no privacy and share their limits. See [ADR 0002](./adr/0002-public-demo-passports.md).

---

## 5. V3 Additions (ADR 0005)

### What the V3 proof adds
`CreditAuthorizationV3` (18 public signals) proves the tier screen of the hashed tier policy: income, DTI, liquid and net assets, relationship age, required risk flags, risk ratio, ability to repay for haircut tiers, duration bounds and `request_usd + prior_risk_usd <= allowance_usd`. It binds the tier, market, borrower, owner, principal, duration, quote expiry, history version, epoch and V3 proof domain.

### What the controller checks that the proof cannot
| Threat | Mitigation | Error |
|---|---|---|
| Borrower understates existing debt in the witness | Controller recomputes risk from its own reservations at fresh prices plus V1 exposure; refuses if above the proven `prior_risk_usd` | #69 |
| Oracle moves between proof and inclusion | Booked value checked against the proven `request_usd`; per-loan cap rechecked at the fresh price | #69, #75 |
| Claiming a tier without history | History is read from the controller, never from the witness; the proof binds `history_version` | #63, #64 |
| Borrowing while a loan is overdue or being liquidated | Liquidating flag and due times checked on every borrow | #66 |
| Walking away from a shortfall | Unresolved default blocks new loans until `resolve_default` clears it | #67 |
| Splitting across assets | One USD risk per credit ID across all four markets and V1 debt; 8 open loans at most | #69, #68 |
| Stale, future, zero or out-of-step oracle prices | Oracle router refuses; borrow and liquidation need fresh prices, repayment needs none | #58 to #60 |
| Liquidating a healthy loan | Health computed at a fresh price; 30-minute cure window; `cancel_liquidation` if healthy again | #72, #73 |
| First-deposit share inflation in a vault | Virtual 10^4 share and asset offset; minimum shares and assets on deposit and redeem | #78, #62 |
| Donation to distort share price | Tokens outside `deposit` are quarantined, counted in neither tranche | n/a |
| Replay across V1 and V3 | Separate proof domains; per-domain nullifiers | #50 |

### New residual risks
1. **Synthetic assets and proxy feeds.** tUSDC, tEURC, tUSDT0 and tETH are test tokens priced through the real USDC, EURC, USDT and ETH feeds.
2. **Liquidation needs a buyer.** A sale needs an account with the debt token. Nobody runs `scripts/keeper-v3.ts` as a service on Testnet; an unhealthy loan can stay open until someone does.
3. **Oracle dependence.** Reflector is trusted for every borrow and liquidation. A frozen feed stops new loans and liquidations but never repayment.
4. **Junior tranche is first loss.** Cover depositors can lose their reserve in a sale below principal; the UI asks for an explicit acknowledgment.
5. **Public tier.** The tier ID and history version are public signals, so a loan reveals which tier the borrower qualified for.
6. **Registered markets are trusted code.** The controller trusts the four admin-registered `lending-market-v3` instances to report repayments and sales honestly, as in V1.

### Economic limits of the passport

These are properties of the design, not bugs, and they bound what the passport can promise a lender.

1. **Attributes are a snapshot, not a lock.** Income, assets and liabilities are checked when the issuer signs the credential. Nothing on-chain freezes them: a borrower can move or spend the assets the day after borrowing. What protects the lender is the XLM collateral, liquidation and, for the reduced-collateral tiers, the junior Cover tranche. A shorter credential expiry narrows the window but does not close it.
2. **Allowance is not re-checked during a loan.** If the borrower's real finances get worse, the credential stays valid until it expires or the issuer revokes the root. Revocation blocks new loans; open loans keep their terms.
3. **Sybil resistance comes from the issuer.** The controller links everything under one `credit_id`, but one person holding credentials from several distinct subjects gets several allowances. On-chain, nothing can tell two people from one person with two credentials. The issuer's one-commitment-per-subject rule is the only defense, which is why issuer trust is the first residual risk above.
4. **History tiers raise the cost of Sybil abuse.** Sapphire (100%), Emerald (90%) and Diamond (70%) need 10 to 100 on-time loans of at least $100 held for at least 7 days, one counted loan per asset at a time. A fresh credential can only use Quartz (150%) or Onyx (130%), where the collateral alone covers the loan at origination. Diamond needs at least about 25 weeks of history per credential.
5. **Collateral discounts move risk to Cover depositors.** Below 100% collateral the gap is backed by the junior tranche reserve (`fund_loan` refuses a loan when free junior cash is below the reserve). A default on a Diamond loan is a loss for Cover depositors, not for Lend depositors, until the junior reserve runs out.
