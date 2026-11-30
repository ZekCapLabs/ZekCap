# Toolchain & Pinned Versions (`docs/TOOLCHAIN.md`)

**Last Verified:** 2026-12-01  
**Target Network:** Stellar Testnet (`Test SDF Network ; September 2015`, live RPC `https://soroban-testnet.stellar.org`, verified `protocolVersion: 30`)

## Pinned Tools & SDK Versions

| Component | Exact Installed / Pinned Version | Verification Command / Source |
|---|---|---|
| **Rust / Cargo** | `rustc 1.98.0 (88d9e12ae 2026-08-18)` | `rustc --version` (`rust-toolchain.toml`) |
| **Rust WASM Target** | `wasm32v1-none` | `rustup target list --installed` |
| **Stellar CLI** | `stellar 30.0.1` (`stellar-xdr 30.0.0`) | `stellar --version` |
| **Soroban SDK (Rust)** | `28.0.0` (aligned with `soroban-poseidon 28.0.0`, `stellar-cli 30 >= 28`, Protocol 25/26/28 CAPs) | `Cargo.toml` |
| **Soroban Poseidon** | `soroban-poseidon 28.0.0` | `cargo info soroban-poseidon@28.0.0` |
| **Caatinga CLI / Core / Client / ZK** | `3.14.0` (`@caatinga/cli`, `@caatinga/core`, `@caatinga/client`, `@caatinga/zk`) | `ctg --version` |
| **Circom** | `circom compiler 2.2.3` | `circom --version` |
| **circomlib** | `2.0.5` | `package.json` |
| **circomlibjs** | `0.1.7` | `package.json` |
| **snarkjs** | `0.7.6` | `snarkjs --version` |
| **Node.js / pnpm** | `v22.13.1` / `npm` / `pnpm` | `node -v` |
| **Stellar JS SDK** | `@stellar/stellar-sdk 17.4.0` | `package.json` |
| **Wallet SDK** | `@stellar/freighter-api 6.0.1` (backwards-compatible with `@stellar/varial-sdk 7.0.0`) | `npm view` |

## Inspected Caatinga CLI Commands (`ctg 3.14.0`)

Verified live via `--help`:
- `ctg --help`: `init`, `identity`, `build`, `deploy`, `upgrade`, `rollback`, `wire`, `invoke`, `read`, `estimate`, `doctor`, `status`, `migrate`, `inspect`, `sync-env`, `zk`, `smoke`, `regression`, `ci`, `generate`, `version`.
- `ctg zk --help`: `init`, `build`, `import-ceremony`, `verify-ceremony`, `prove`, `invoke`.
- `ctg zk init --help`: `[-t, --template <template>] [--minimal] [--force] [projectName]`.
- `ctg zk build --help`: `[--embed-vk] [-n, --network <network>] [--allow-dev-ceremony] [circuitName]`.
- `ctg wire --help`: `[-n, --network <network>] [-s, --source <source>] [-y, --yes]`.
- `ctg status --help`: `[-n, --network <network>] [--json] [--strict]`.

## Funded Testnet Identities (Aliases Only — No Secrets Stored in Repo)

| Role | Stellar CLI Alias | Public Address |
|---|---|---|
| Deployer | `zekcap-deployer` | `GD3UG2MEPEDGEVLA3RP55GLXCANHQE2BADZSTMH5MBSPGZGLAOQ77U7Q` |
| Protocol Admin | `zekcap-admin` | `GBRRV3R77DS6YNJN7VHEEZLYQHRD2WMAPIA7YZHRJALSENSUKEPZEEDM` |
| Synthetic Issuer | `zekcap-issuer` | `GDG5KGISDQJBU7EJ2VFEP4GODRAIM73AJDJKK2IQOZGYQLCSMS4CASP3` |
| Demo LP | `zekcap-lp` | `GDGMJXUPJJYNU6PS6NLHRTT3VKEZSPWBNKA7R7CPU247CXTP2WWGSRKW` |
| Demo Borrower | `zekcap-borrower` | `GCJZBTIZUSGWNILYYULSZ76GPJYVS4INLOBH2HBKUHGV5JWKWRWMGGZK` |
