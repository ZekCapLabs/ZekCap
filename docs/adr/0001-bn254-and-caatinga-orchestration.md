# ADR 0001: BN254 Groth16 + Poseidon Workflow with Caatinga Orchestration

- **Status:** Accepted
- **Date:** 2026-12-01
- **Milestone:** M0 Feasibility

## Context

ZekCap targets two Stellar/Caatinga hackathon tracks:
1. **Multi-Contract & Composable DeFi**: `>= 3` contracts deployed & wired via `caatinga.config.ts`, `ctg wire`, and `ctg status`.
2. **Zero-Knowledge & Privacy**: original Circom circuit, real on-chain Groth16 verifier deployed to Testnet via Caatinga, valid + invalid proof evidence, threat model, and friction log.

Inspection of the installed `@caatinga/cli@3.14.0` and `@caatinga/core@3.14.0` (`docs/zk.md`, `scaffolds/zk-verifier`) reveals two hard technical facts:
1. `ctg zk` validates **only `curve: "bls12381"`** (`BN254` fails `ctg zk` config validation).
2. `circomlib@2.0.5` ships Poseidon round constants tuned **specifically for BN254** (compiling `circomlib` `poseidon.circom` under `-p bls12381` silently reduces BN254 constants modulo BLS12-381 and diverges from `circomlibjs`). Meanwhile, `stellar/rs-soroban-poseidon@28.0.0` natively matches `circomlib` on **BN254** (up to `T = 6`, i.e., `<= 5` inputs per call), and live Stellar Testnet runs **Protocol 30**, supporting both `CAP-0074` (BN254 pairings), `CAP-0075` (Poseidon), and `CAP-0080` (`bn254_g1_msm` & `bn254_fr_*`).
3. Caatinga's `@caatinga/core` workspace build (`buildRoot: "."`) runs `stellar contract build` (`wasm32v1-none`) and deploys/wires any configured Soroban contracts (including `zk-verifier` and two separate instances `marketA` / `marketB` of `lending-market`) via `caatinga.config.ts` and `ctg wire`.

Both facts were verified by running the tool, see [ctg-zk-transcript.md](../evidence/ctg-zk-transcript.md). `curve: "bn254"` fails with `CAATINGA_INVALID_CONFIG` (expected "bls12381"). `ctg zk build` (3.14.1) compiles `CreditAuthorizationV1` on BLS12-381 and produces keys, but a valid ZekCap witness then fails at the Merkle root constraint. Using those keys would require a second Poseidon parameter set in the issuer, the SDK and `PolicyRegistry`, which hashes policies on-chain with the BN254 parameters. Caatinga documents BN254 as "out of scope" in its own `docs/zk.md` and states that this is a Caatinga scope decision and not a network limitation.

## Options Considered

1. **Use `ctg zk` directly with BLS12-381:** Would satisfy `ctg zk build` natively, but breaks `circomlibjs` and `PolicyRegistry` Poseidon compatibility unless maintaining custom BLS12-381 Poseidon round constants across JS, Circom, and Rust, and forfeits Protocol 26 `CAP-0080` BN254 `g1_msm` acceleration.
2. **Use Circom + snarkjs over BN254 + `soroban-sdk 28.0.0` + `soroban-poseidon 28.0.0`, while deploying, wiring, generating bindings, and verifying status of `zk-verifier` via Caatinga (`caatinga.config.ts`):** Preserves standard `circomlib` / `circomlibjs` / `rs-soroban-poseidon` parity, Protocol 25/26 BN254 host functions, and strict `R_BE` non-canonical scalar rejection (`soroban-examples` PR #396), while using Caatinga for contract compilation, deployment, artifact tracking (`caatinga.artifacts.json`), wiring (`ctg wire`), and status (`ctg status`).

## Decision

Adopt **Option 2**:
- Build `CreditAuthorizationV1` in Circom 2.2.3 over **BN254 (`bn128`)** with `circomlib` Poseidon (`<= 5` inputs per call via 2-layer chaining so `circomlib` and `soroban-poseidon 28.0.0` match identically).
- Pin Rust workspace to `soroban-sdk = "28.0.0"` + `soroban-poseidon = "28.0.0"` (verified compatible with `stellar 30.0.1` and Testnet Protocol 30).
- Implement `contracts/zk-verifier` using `env.crypto().bn254()` (with strict `< R_BE` canonical scalar rejection, `G1 = X||Y` 64B, `G2 = Xc1||Xc0||Yc1||Yc0` 128B, `crate-type = ["cdylib", "rlib"]`, and default `contract` feature disabled in sibling test dev-dependencies).
- Register `zk-verifier` inside `caatinga.config.ts` so Caatinga builds, deploys, tracks hashes/IDs, generates TS bindings, wires `credit-controller` via `${contracts.zkVerifier.contractId}`, and validates deployment freshness via `ctg status`.

## Consequences

- `ctg zk` subcommands are bypassed for circuit compilation (`circuits/scripts/` handles Circom + snarkjs + SHA-256 artifact manifests reproducibly); Caatinga handles all contract deployments (6 at the time of this decision), wiring, bindings, and `ctg status`.
- Recorded cleanly in `docs/CAATINGA_FRICTION_LOG.md` as justified under Track B rules (*"Use Caatinga's ZK workflow or justify an alternative"*).

## Update 2026-12-04: V3

The decision holds for `CreditAuthorizationV3` ([ADR 0005](./0005-v3-full-migration.md)). The V3 circuit uses the same Circom, BN254 and circomlib Poseidon stack, built by `circuits/scripts/build-circuit-v3.mjs`. `zkVerifierV3` is declared in `caatinga.config.ts` like every other contract: Caatinga builds and deploys it, passes its ID to `creditControllerV3` through `${contracts.zkVerifierV3.contractId}`, generates its bindings and checks it in `ctg status`. The deployment now has 21 instances from 13 codebases; current status output is in [caatinga-status.md](../evidence/caatinga-status.md).
