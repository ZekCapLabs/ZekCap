# Wallets

ZekCap signs every transaction through one wallet layer in `apps/web/lib/wallet/`. The wallet app is only a signer. The identity is the Stellar account (`G...`): the same account connected through Varial, LOBSTR or a phone wallet keeps the same credit ID, passport binding and loans.

Stellar Testnet only. ZekCap never asks for a seed phrase or secret key.

## Supported wallets

| Wallet | How it connects | Network check before signing | Status |
|---|---|---|---|
| Varial | Browser extension (`@stellar/freighter-api`, existing code path) | Wallet reports network + signature check | Verified before multi-wallet (2026-12-02). Needs a re-check on this branch |
| LOBSTR | Browser extension via Stellar Wallets Kit | Signature check | Untested with a real wallet |
| xBull | Web popup via Stellar Wallets Kit | Signature check | Untested with a real wallet |
| Albedo | Web popup via Stellar Wallets Kit (desktop and phone) | Signature check | Untested with a real wallet |
| Hana Wallet | Browser extension via Stellar Wallets Kit | Signature check | Untested with a real wallet |
| WalletConnect | QR code on desktop, deep link on phone (Varial mobile, LOBSTR, Scopuly) | Signature check | QR modal opens with the project ID. No wallet paired yet: untested |

"Verified" means a person completed a real Testnet flow with that wallet. Automated tests use mock adapters and are not counted here. Update this table only after a real run, with the date and the flows covered (connect, borrow, repay, top-up, vault deposit and withdraw).

## Configuration

WalletConnect needs a Reown (WalletConnect Cloud) project ID:

```
# apps/web/.env.local (not committed)
NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID=<32 hex chars>
```

Without it the WalletConnect option is hidden and every other wallet still works. The project ID is a public client identifier, not a secret, but keep it in env so each deployment can use its own. Add the deployed origin (for example `https://zekcap.tech`) to the project's allowed domains in the Reown dashboard.

The Content Security Policy in `apps/web/next.config.ts` allows the WalletConnect relay, verify iframe and registry images, and the kit's wallet icon CDN (`stellar.creit.tech`).

The picker lists every wallet at once from static data. Extensions are checked for install in the background, one row at a time (LOBSTR waits up to 2.5 s for its extension to answer). The kit code (about 1.2 MB) is downloaded in the background when the picker opens, and no wallet module starts until the user clicks a wallet: WalletConnect opens its relay connection only then.

## Dependencies

One package was added: `@creit.tech/stellar-wallets-kit` pinned to `2.8.0` in `apps/web/package.json`. Everything else comes with it, at exact versions the kit pins:

| Used by ZekCap | Package |
|---|---|
| LOBSTR extension | `@lobstrco/signer-extension-api` 2.0.0 |
| xBull | `@creit.tech/xbull-wallet-connect` 0.4.0 |
| Albedo | `@albedo-link/intent` 0.12.0 |
| WalletConnect | `@walletconnect/sign-client` 2.23.0, `@reown/appkit` 1.8.21 (QR modal) |
| Hana | none, the extension injects `window.hanaWallet` |
| Varial | our own `@stellar/freighter-api` 6.0.1, unchanged |

`@stellar/stellar-sdk` is shared with the app (17.4.0), not duplicated.

The kit also installs SDKs for wallets ZekCap does not offer (HOT, Ledger, Trezor, MetaMask Snap, with NEAR and Solana libraries under them). They sit in `node_modules` only: the production build was checked and none of them is in any browser chunk, because only the five module paths above are imported. The first-load size of every page is unchanged (1.83 MB on `/`, same as `main`).

Audit (`npm audit --omit=dev`, 2026-12-06): 21 findings on `main`, 46 on this branch. The 25 new ones all come through the kit:

- `zod` 3.22.4 inside `@reown/appkit-wallet` (high, memory exhaustion on oversized input). Pinned by Reown; used for the Reown email wallet, which ZekCap does not enable. No fix without downgrading the kit to 1.x.
- `@hot-wallet/sdk` and its NEAR / Solana tree (`near-api-js`, `@solana/web3.js`, `jayson`, `stream-json`, `uuid`, `secp256k1`): moderate and low. Not bundled. Kept on purpose: HOT, Ledger, Trezor and MetaMask can be offered later by adding their kit module to `apps/web/lib/wallet/kit.ts`.

New packages with install scripts: `secp256k1` and `bufferutil` / `utf-8-validate` (native builds via `node-gyp-build`, prebuilt binaries), `@reown/appkit` (`postinstall` that only compares local package versions). They run on the build machine during `npm install`, not in the browser.

Outside the code:
- Reown dashboard: add every origin the app runs on (`http://localhost:3300`, `https://zekcap.tech` and the app subdomain) to the project's allowed domains, so phone wallets show the site as verified.
- The VPS build needs `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID` at build time; Next.js inlines it.

## How signing is checked

`makeGuardedWalletSigner(address, passphrase)` is the only signing entry point. Contract clients, classic XLM payments and demo access all go through it. Before the wallet prompt it checks:

- the transaction is one of ZekCap's own flows (`lib/wallet/policy.ts`): calls only to contracts listed in `/deployments/*.json` (the whole Soroban auth tree, plus the native XLM SAC), trustlines only to deployment issuers, test-asset purchases only with XLM and only into the signer's own account; transaction and operation source equal the signer; fee at most 10 XLM; expiry within 600 seconds; no fee-bump. Anything else is refused with `blocked` and the wallet never opens;
- a wallet session exists and its account equals the account the transaction was built for;
- the deployment passphrase is Stellar Testnet;
- the wallet's reported network is Testnet (Varial; the other wallets cannot report it without a prompt).

After the wallet answers it checks:

- the session did not change while the prompt was open (account switch, wallet switch, disconnect, new connect). If it did, the signature is discarded;
- the signed envelope hashes to the exact transaction that was built. Any change by the wallet (fee, sequence, operations, envelope type) is rejected;
- one of the signatures verifies against the expected account over the Testnet network ID. This also catches a wallet that signed for mainnet or with another account, including wallets that cannot report their network.

Only classic `G...` accounts can connect. Contract and muxed accounts are refused.

## Account, network and session changes

- **Account change** (reported by Varial, or detected at signing for the others): the session moves to the new account with a new generation number. Proofs and quotes are keyed by account, so the ones built for the old account stop being valid, and any signature request for the old account is refused. Passport ownership is checked again by the existing UI and on-chain by `link_wallet` / `WalletNotLinked`.
- **Network change away from Testnet:** the session is disconnected.
- **Disconnect:** clears the session, the stored wallet choice and the passport held in memory and sessionStorage.
- **WalletConnect session deleted or expired:** the kit reports the deletion and the session is cleared. An expired session at signing gives a "connect again" error. After a reload, a WalletConnect session is restored only if the relay still has it.
- **Stale responses:** every connect, switch, account change and disconnect bumps a generation counter. A late answer from an older request (for example a QR code the user closed) is dropped and never replaces the current session.

Persisted data: only `{ id, address }` of the chosen wallet in localStorage (`zekcap_wallet_v1`). No keys, no credentials, no witnesses.

## Capabilities

Soroban auth-entry signing is not used by any browser flow. Every user action is single invoker; markets authorize the controller through contract auth. `link_wallet` needs two signers and is not available in the browser for any wallet.

## Known limitations

- Only Varial reports account changes on its own. For the kit wallets an account switch is caught when the next signature comes back with the wrong key.
- LOBSTR, xBull, Albedo, Hana and WalletConnect cannot report their network. They are checked through the signature, so a wrong-network wallet fails at signing, not at connect.
- xBull and Albedo open popups; a popup blocker stops them.
- The WalletConnect modal from Reown may log a "Core is already initialized" warning in development. The kit starts two cores; ZekCap gives the kit's sign client its own storage prefix so they do not overwrite each other.
- WalletConnect lists only Varial, LOBSTR and Scopuly, the Stellar wallets in its registry that the kit features.
- MetaMask is not offered. Its Stellar module (`@metamask/connect-stellar` 0.3.0, the latest release, used by the kit) supports Stellar mainnet only: it knows only the `stellar:pubnet` scope and throws `Unknown network passphrase` for the Testnet passphrase before MetaMask opens (checked 2026-12-06 by calling the module's `networkPassphraseToScope` with both passphrases). Adding it means one entry in `apps/web/lib/wallet/kit.ts` once a release supports Testnet.

## Tests

- `tests/frontend/wallet-provider.test.ts`: connect, disconnect, selection, switching, account and network changes, stale responses, rejection, timeout, unsupported operations, transaction integrity, account switching during proving and signing, WalletConnect expiry and reconnect, session restore. All with mock adapters.
- `tests/frontend/wallet-signer.test.ts`: the Varial signing path including the raw extension-message fallback, unchanged from the single-wallet build.

Run from the repository root:

```
npx vitest run tests/frontend/wallet-provider.test.ts tests/frontend/wallet-signer.test.ts
```
