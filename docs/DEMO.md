# ZekCap Demo and Video Script (V3, 3:00 or less)

One recording covers Track A (multi-contract, Caatinga) and Track B (zero knowledge). Everything shown runs on Stellar Testnet. Live site: https://zekcap.tech (or `npm --prefix apps/web run start`, port 3000).

## Reference state

- Network: Stellar Testnet, Protocol 30.
- Deployment: 21 contract instances from 13 codebases, all in [deployments/testnet/manifest.json](../deployments/testnet/manifest.json) and `ctg status --network testnet --strict`.
- V3 live run: [deployments/testnet/v3-evidence.json](../deployments/testnet/v3-evidence.json), produced by `npx tsx scripts/demo-v3.ts`.
- V1 on-chain rejections: [deployments/testnet/rejection-evidence.json](../deployments/testnet/rejection-evidence.json).

| Evidence | Transaction |
|---|---|
| V3 verifier returns `true` for a valid 18-signal proof | `a91f919e2fd0a86b5d3ad9d18a09efad9d4cc172d65b53a49981af7e1efd4c21` (ledger 6055737) |
| V3 verifier returns `false` for the same proof with principal + 1 | `f909846ad9599d0d9e9c40023b046c931feeca705bda280c652ea9abd0a4ef5f` (ledger 6055738) |
| Borrow 300 tUSDC on Quartz | `38aab8e5a37dc73912219d8f8eea25582c2af143a0cd15a0fb1d897728a0d379` |
| Borrow 200 tEURC on Onyx, prior risk includes the tUSDC loan | `a28a421f763297b1164ff6757c2f65b335ed9b4c2e962608fa40d1a46558e939` |
| Repay tUSDC, XLM returned | `8cc9ecef00bfa827c1fe38a9eed6158a78b79ae94a75eb5896aef260f1a22db4` |
| V1 shared limit refusal `#11 AllowanceExceeded` (FAILED on-chain) | `94108ea8713af957026c08953874a39f0eb83362e62cc511b4a0bf86fb150238` |
| V1 stolen passport `#23 WalletNotLinked` (FAILED on-chain) | `441b4f16f560571924a0ecee60b6c151d9302515fd41baac9ca0936a95975830` |

## Before recording

1. Fund the borrower wallet in Varial with test XLM (Friendbot) and load the public demo passport `public-v3-01` from `/onboarding`.
2. Open the terminal at the repository root for `ctg status`.
3. Check that the Reflector quote on `/` locks (the ring stops and shows the oracle time).

## Script

| Time | Screen | What to show and say |
|---|---|---|
| 0:00-0:20 | `/` | Problem: on-chain credit either leaks income or lets a borrower take the full limit from every lender. Show the quote ring locking on the live Reflector price for tUSDC, then switch the asset to tETH. "Lock XLM, borrow four assets, prove you qualify without showing what you earn." |
| 0:20-0:45 | terminal, `/protocol` | `ctg status --network testnet --strict`: 21 instances, dependencies resolved, bindings fresh. `/protocol`: the V3 call graph and the assets table. "`ctg wire` registered four markets and four vaults with the controller; no contract ID was copied by hand." |
| 0:45-1:10 | `/profile`, Proof studio | Passport valid, root active on-chain, owner bound to the wallet. Tier screen computed locally. Proof studio: 18 public signals, artifact SHA-256 hashes match the manifest. "Income, debt and assets stay in the browser; the chain sees pass or fail." |
| 1:10-1:55 | `/dashboard/borrow`, `/dashboard` | tUSDC, Quartz 150%, 30 days. Quote: XLM to lock, interest, liquidation price. Prove in the Web Worker (about 2 s), sign once, loan opens. Dashboard: risk in USD, health. Then the tier cards: Sapphire, Emerald, Diamond locked with the reason "no on-chain repayment history". Repay: the XLM returns in the same transaction. |
| 1:55-2:20 | `/vaults/tusdc` | Senior (Lend) and junior (Cover) tranches, free cash, reserve, preview of shares, the first-loss acknowledgment. "Lenders choose their risk; returns are variable, not promised." |
| 2:20-2:45 | `/security-lab` | V3 panel: on-chain `true` and `false` from the verifier; run the four live probes (valid, principal + 1, nullifier + r, 17 signals). Simulated refusals labelled as simulation: understated risk #69, replay #50, Sapphire #64, healthy liquidation #72. V1 panel: FAILED on-chain transactions, including the shared limit #11 and the stolen passport #23. |
| 2:45-3:00 | `/` track and FAQ | What runs today and the limits: test tokens, single-party trusted setup, not audited, liquidation needs a buyer. |

## Screenshots

Captured on 2026-12-06 from the V3 interface (tUSDC, tEURC, tUSDT0 and tETH markets on Stellar Testnet, 18-signal BN254 Groth16 proof, Varial wallet confirmation popups).

<table>
  <tr>
    <td width="50%" align="center"><img src="./screenshots/01-hero.png" alt="Overview" /><br /><sub>Hero: V3 landing page on Stellar Testnet with interactive 3D point cloud</sub></td>
    <td width="50%" align="center"><img src="./screenshots/02-passport.png" alt="Credit passport" /><br /><sub>Credit passport: credential kept in browser memory without on-chain exposure</sub></td>
  </tr>
  <tr>
    <td width="50%" align="center"><img src="./screenshots/03-borrow-varial.png" alt="Borrow with Varial" /><br /><sub>Borrow V3: local BN254 Groth16 proving and Varial wallet signature</sub></td>
    <td width="50%" align="center"><img src="./screenshots/04-borrow-tx-stellar-expert.png" alt="Borrow on Stellar Expert" /><br /><sub>Confirmed V3 <code>borrow()</code> on Stellar Expert (ledger 6109006, tx <code>abb4763d...</code>)</sub></td>
  </tr>
  <tr>
    <td width="50%" align="center"><img src="./screenshots/05-portfolio-repay.png" alt="Repayment receipt and collateral return" /><br /><sub>Repay V3: principal + interest settled and 1,254.76 XLM collateral returned</sub></td>
    <td width="50%" align="center"><img src="./screenshots/06-proof-workbench.png" alt="Proof studio" /><br /><sub>Proof studio: 12,058 R1CS constraints, 18 public signals and WASM/ZKEY SHA-256 hashes</sub></td>
  </tr>
  <tr>
    <td width="50%" align="center"><img src="./screenshots/07-security-lab.png" alt="Security Lab" /><br /><sub>Security Lab: 10/10 live adversarial simulations refused by Testnet contracts</sub></td>
    <td width="50%" align="center"><img src="./screenshots/08-caatinga-protocol.png" alt="Protocol architecture" /><br /><sub>Protocol architecture: Caatinga-wired V3 contract graph and live manifest bindings</sub></td>
  </tr>
</table>

## Commands

```powershell
npx tsx scripts/deploy.ts
npx tsx scripts/demo-v3.ts
npx tsx scripts/keeper-v3.ts
npm --prefix apps/web run start
```

`scripts/demo.ts` and `scripts/demo-rejections.ts` reproduce the V1 evidence.
