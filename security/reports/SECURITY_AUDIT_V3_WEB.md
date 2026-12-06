# ZekCap security pass: web app, signing path, API (2026-12-06)

Scope: `apps/web` (middleware, waitlist API, wallet layer, transaction signing, XSS sinks, ZK artifact loading), V3 contracts read-through (`credit-controller-v3`, `lending-market-v3`, `lending-vault`, `oracle-router`), `credit_authorization_v3.circom` public-signal binding, secrets in git. Testnet only, not an external audit. Every fix went test first (red, then green).

## Fixed

| # | Severity | Finding | Fix | Tests |
|---|---|---|---|---|
| W1 | Medium | Host header injection, confirmed on the live site: `curl -H "X-Forwarded-Host: app.evil.example" https://zekcap.tech/` returned `307 location: https://app.evil.example/dashboard`. nginx passes the client's `X-Forwarded-Host` through, and the middleware preferred it over `Host`. Open redirect, and cache poisoning if a cache is ever added in front. | `hostRedirect()` in `apps/web/lib/site.ts`: builds redirects from `Host` only (nginx sets it from the matched server name), scheme only `http`/`https`, strict host charset. `middleware.ts` calls it. | `tests/frontend/middleware.test.ts` (7) |
| W2 | Medium | Signing had no pre-sign check of what a transaction does. The post-sign check proves the wallet did not change the payload, but not that the payload is a ZekCap flow. A bug, a hostile RPC simulation or injected script could route a ZekCap signature to any contract, a payment to another account, a huge fee or a long-lived transaction. | `apps/web/lib/wallet/policy.ts`, called in `makeGuardedWalletSigner` before the wallet opens. Allowed: calls to contracts listed in the deployment files (whole Soroban auth tree checked, plus the native XLM SAC), trustlines to deployment issuers, buying a deployment asset with XLM into the signer's own account, footprint restore/TTL extension. Required: tx and op source = signer, fee <= 10 XLM, expiry <= 600 s, no fee-bump. Anything else: `WalletError("blocked")`. | `tests/frontend/tx-policy.test.ts` (22, incl. real deployment files and the app's own ZUSD purchase builder). Mutation: removing the call fails the test. |
| W3 | Medium | Waitlist rate limit bypass: key was the leftmost `X-Forwarded-For` entry (client-chosen); the table was cleared wholesale at 2000 keys, so rotating fake IPs reset every limit. Unbounded disk growth (`waitlist.jsonl`) and Telegram spam. | `apps/web/lib/waitlist-guard.ts`: rightmost XFF entry (appended by nginx), per-IP and global window (120 per 10 min), full table refuses new keys instead of evicting. | `tests/frontend/waitlist-guard.test.ts` (11) |
| W4 | Low | Waitlist body read with no size cap; cross-site form posts accepted. | 8 KB cap on declared and actual body (413); `Origin` must match `Host` (403). `sourceHost` taken from `Host`, not `X-Forwarded-Host`. | same file |

## Checked, no issue found

- XSS: every `innerHTML` / `dangerouslySetInnerHTML` writes compile-time constants or `JSON.stringify` of static JSON-LD. No user or chain data reaches HTML sinks. External links use `rel="noopener noreferrer"`.
- ZK artifacts: the prover worker checks WASM magic bytes and SHA-256 against the artifact manifest (same origin). A tampered `.zkey` cannot make a false statement verify on-chain.
- Wallet signing after the prompt: hash equality with the built transaction, signature from the expected key over the Testnet network id, stale-session generation check (`tests/frontend/wallet-provider.test.ts`, 37).
- `credit-controller-v3`: market and borrower auth (`require_auth_for_args` over request and signals), canonical signals, nullifier replay, proof domain, market/borrower/owner binding with wallet links, epoch and quote horizon, active root and policy hash, stored history version, aggregate USD risk never lowered by a price drop, overdue and liquidation blocks, terminal states closed once.
- `lending-market-v3`: slippage caps, controller reservation before transfers, permissionless liquidation only when overdue or under maintenance at a fresh price, cure window, repay allowed until sale, recovery bounded by the recorded shortfall.
- `lending-vault`: internal NAV (donations do not move share price), virtual shares against first-depositor inflation, redemptions only from free cash, market bound once.
- `oracle-router`: fails closed on missing, zero, future, stale or skewed prices; no price setter.
- `credit_authorization_v3.circom`: no `<--` assignments; all 18 public signals constrained; `owner` is part of the credential leaf, so it cannot be zeroed to skip wallet binding.
- Git: no Stellar secret seeds (`S...`), `.env` or key files tracked.

## Open

- Done 2026-12-06 (approved): `/etc/nginx/sites-available/zekcap` now sets `X-Forwarded-Host $host` and `X-Forwarded-For $remote_addr` in all four HTTPS blocks (backup `/root/zekcap-nginx-backup-20261205-191950`, `nginx -t` ok, graceful reload). The live site no longer reflects a spoofed `X-Forwarded-Host`, even before the app fix is deployed.
- Client IP is not available behind xray: HTTPS reaches nginx through xray on 443 without PROXY protocol, so `$remote_addr` is `127.0.0.1` for every visitor. A per-IP waitlist limit therefore puts all visitors in one bucket (6 per 10 min for the whole site). Before deploying the waitlist change, treat loopback as "no client address" and rely on the global cap only. Real per-IP limits would need PROXY protocol between xray and nginx (xray is shared; not changed).
- MetaMask: `@metamask/connect-stellar` 0.3.0 (the kit's MetaMask module) supports Stellar mainnet only and throws on a Testnet passphrase, so it cannot be offered while ZekCap runs on Testnet.
- Not checked here: deployment scripts and issuer CLI in depth, `cargo scout-audit` (not available on this Windows host).
