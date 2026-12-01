# ZekCap — Web Application & Client Proving Architecture (`apps/web`)

---

## 1. Routes Overview (`9` Canonical Routes + Aliases)

| Route | Component | Purpose |
|---|---|---|
| `/` | [app/page.tsx](../../apps/web/app/page.tsx) | Protocol overview, live Testnet pool NAV, active Merkle root, verifier metadata, quick navigation |
| `/passport` | [app/passport/page.tsx](../../apps/web/app/passport/page.tsx) | Local ZK passport manager (import Issuer JSON, CSPRNG secret-commitment generator, local Ephemeral Proof Lab generator, live Testnet root & global exposure status) |
| `/markets` | [app/markets/page.tsx](../../apps/web/app/markets/page.tsx) | Live Market A & Market B utilization, APR, collateral ratio, underwriting floor, and custody invariant verification |
| `/markets/[id]` | [app/markets/[id]/page.tsx](../../apps/web/app/markets/[id]/page.tsx) | Pool details, immutable policy version history (`v1`, `v2`, ...), and LP Deposit / Withdraw actions via Freighter |
| `/borrow` | [app/borrow/page.tsx](../../apps/web/app/borrow/page.tsx) | Pre-flight underwriting checks, UTC midnight countdown, dedicated Web Worker Groth16 proof generation, stale-quote invalidation, and signed Testnet borrow |
| `/portfolio` (`/loans` alias) | [app/portfolio/page.tsx](../../apps/web/app/portfolio/page.tsx) | Cross-market exposure progress bar (`Market A + Market B` breakdown), live loan history, and single-click full debt repayment |
| `/proof` | [app/proof/page.tsx](../../apps/web/app/proof/page.tsx) | Artifact integrity verification (`WASM` magic + `SHA-256` vs on-chain `vk_metadata()`), live Web Worker proving, 11-signal BN254 `Fr` inspector |
| `/security-lab` (`/demo` alias) | [app/security-lab/page.tsx](../../apps/web/app/security-lab/page.tsx) | Adversarial probes with explicit `RPC SIMULATION ONLY` vs `SIGNED TESTNET TX` badges (corrupted proof, `n + r` BN254 malleability, live custody audit, Testnet evidence trace) |
| `/protocol` (`/explorer` alias) | [app/protocol/page.tsx](../../apps/web/app/protocol/page.tsx) | Dynamic Caatinga contract registry table, dependency graph, `ctg status` snapshot, and Testnet domain separator inspection |

---

## 2. Client Security & Browser Proving Guarantees

1. **Web Worker Isolation (`apps/web/workers/prover.worker.ts`):**
   - Runs `snarkjs.groth16.fullProve` with `{ singleThread: true }` off the main UI thread (zero `SharedArrayBuffer` / COOP-COEP dependency) and a 32 MiB witness placeholder memory instead of the 2 GiB `circom_runtime` default.
   - Verifies HTTP `200`, `0x0061736d` WASM magic bytes, and exact WebCrypto `SHA-256` checksums against `/artifacts/manifest.json` before proving.
   - Never logs private witness values (`subject_secret`, `income`, `monthly_debt`, `assets`, `salt`, or Merkle paths).
2. **Freighter / Varial Wallet Guards (`apps/web/lib/wallet.ts`):**
   - Strictly checks Testnet network passphrase before signing and asserts `signerAddress === expectedAddress` after signing.
   - Never requests seed phrases or private keys in browser code.
3. **Zero Hardcoded Contract IDs & BigInt Decimal Safety:**
   - All contract addresses are loaded dynamically at runtime from `/deployments/manifest.json` (`scripts/verify-artifacts.ts` enforces zero `C...` ZekCap IDs in `apps/web`).
   - All 7-decimal `ZUSD` arithmetic uses `BigInt` formatting/parsing (`apps/web/lib/amounts.ts`).
   - UTC midnight boundary detector warns within `120` seconds of epoch rollover.
   - Soroban simulation `restorePreamble` (`Api.isSimulationRestore`) surfaces explicit archival restoration alerts before transaction submission.
