# ADR 0003: Passport Bound to a Main Wallet, with Linked Wallets

- **Status:** Accepted
- **Date:** 2026-12-02

## Context

A passport was protected only by `subject_secret`. The leaf did not contain any wallet, and `borrower_binding` only entered the nullifier. A stolen passport file therefore let the thief prove for his own wallet and borrow against the victim's `credit_id`. He still had to lock his own collateral, so he could not take the victim's money, but he could use up the victim's limit, get the `credit_id` frozen through a default, and read the plain income, debt and assets from the file.

The specification (`AGENTS.md` section 8) fixes the leaf without an owner and lists voluntary credential sharing as a residual risk. Theft without consent is not discussed there. This ADR deviates from the normative leaf formula on purpose.

## Decision

1. **Owner in the leaf.** The issuer writes `owner = address_binding(main wallet)` into the credential leaf. `address_binding` is the existing `SHA-256(ScVal::Address XDR) mod r`. The leaf becomes `Poseidon4(TAG_LEAF_FINAL, left, right, owner)` and the schema version becomes `2`.
2. **Twelfth public signal.** `owner` is appended as public signal 11, after `domain`, so the order of the first eleven does not change. `owner = 0` marks an unbound passport. Only the public demo passports use it.
3. **Check in `CreditController::authorize_and_reserve`.** A borrow passes when `owner == 0`, or `owner == borrower_binding` (the main wallet itself), or the borrower is linked to the main wallet. Otherwise it fails with `WalletNotLinked` (#23). This runs next to the existing `borrower.require_auth_for_args`, so the proof is useless without the key of one of these wallets.
4. **Linked wallets.**
   - `link_wallet(owner, wallet)` needs the signatures of both. The owner approves, the wallet agrees to be linked.
   - `unlink_wallet(by, owner, wallet)` needs the signature of `by`, which must be the owner or the wallet itself.
   - `is_wallet_linked(owner, wallet)` reads the link. Links are stored as persistent `(owner_binding, wallet)` keys with TTL extension.
   - A linked wallet can borrow under the passport and repay its own loans. It cannot link or unlink other wallets.
5. **Unlinking keeps debt.** An unlinked wallet cannot open new loans. Its open loans stay repayable by that wallet, and their principal stays in the passport's exposure until repaid or settled.

## Consequences

- A stolen passport file without the key of the main wallet or a linked wallet cannot open a loan.
- If a linked wallet is compromised, the attacker can borrow against the limit with his own collateral until the owner unlinks it. He cannot add wallets or remove the owner.
- Losing the main wallet means asking the issuer for a new passport with a new owner. `subject_secret` and `credit_id` stay the same, so limit use and open loans carry over.
- Privacy: `owner` is public. It is the hash of an address, and addresses are public, so it names the main wallet. Links between wallets are public on the ledger. Loans were already linked to each other through `credit_id`; now the wallets are linked too.
- The circuit, its keys, the verifier and therefore the controller change. This needs a new trusted setup and a full redeploy, and every passport is reissued.
- Demo passports stay usable by any visitor because their owner is `0`. They remain unsafe by design (ADR 0002).

## Alternatives Considered

- **Owner in the leaf, without a public signal.** The circuit would require `owner == borrower_binding`. Simpler, but linked wallets would need a new passport from the issuer every time.
- **Secret derived from a wallet signature (SEP-53).** No file to steal and recovery from the seed phrase, but any site can ask the wallet to sign the same message. It can be added on top later.
- **Owner registry keyed by `credit_id` without a circuit change.** A `credit_id` becomes public after the first loan. An attacker with his own passport could claim someone else's `credit_id` first unless the claim is proven in zero knowledge, which brings the circuit change back.
