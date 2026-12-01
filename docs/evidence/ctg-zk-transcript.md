# ctg zk transcripts

Recorded on 2026-12-01 on Windows 10, Node 22.13.1, circom 2.2.3 on PATH. Temporary and home directories are replaced by `<tmp>` and `<home>`. Output is otherwise unedited.

## 1. ctg zk init (3.14.0)

```text
✔ Created ZK project at <tmp>/zkprobe
```

## 2. ctg zk build, unmodified scaffold (3.14.0)

Fails on Windows although circom 2.2.3 is on PATH.

```text
$ ctg 3.14.0 | ctg zk build main
ℹ Network: testnet (config)
ℹ Building circuit "main" with curve bls12381...

──────────────────────────────────────────────────
  ✖ Error
──────────────────────────────────────────────────
  Unsupported platform for automatic circom install: win32

  Code: CAATINGA_ZK_UNSUPPORTED_PLATFORM

  Hint: Install circom 2.x manually and ensure it is on PATH.
──────────────────────────────────────────────────

exit 1
```

## 3. ctg zk build, unmodified scaffold (3.14.1)

```text
$ ctg 3.14.1 | ctg zk build main
ℹ Network: testnet (config)
ℹ Building circuit "main" with curve bls12381...
ℹ No pinned circom release for win32-x64; using circom 2.2.3 from circom (not checksum-verified by Caatinga)
ℹ Compiling <tmp>/zkprobe\circuits\main.circom...
ℹ Installing snarkjs v0.7.5 into <home>\.caatinga\zk-tools\snarkjs-0.7.5-locked (first run only)...
ℹ snarkjs installed → <home>\.caatinga\zk-tools\snarkjs-0.7.5-locked\node_modules\.bin\snarkjs
ℹ Generating dev powers-of-tau (bls12-381, size 8)...
ℹ Using cached snarkjs v0.7.5
ℹ powers-of-tau ready → <home>\.caatinga\zk-tools\ptau\bls12-381\pot8_final.ptau
ℹ Running Groth16 trusted setup...
✔ Built circuit "main"
⚠ Single-party development trusted setup (network: testnet). Do not use on mainnet for production.
⚠ New proving and verification keys were generated: re-run `ctg zk prove main` before invoking.
exit 0
```

## 4. ctg zk build with curve "bn254" (3.14.1)

```text
$ ctg 3.14.1 | ctg zk build main

──────────────────────────────────────────────────
  ✖ Error
──────────────────────────────────────────────────
  caatinga.config.ts is invalid.

  Code: CAATINGA_INVALID_CONFIG

  Hint: zk.circuits.main.curve: Invalid input: expected "bls12381"
──────────────────────────────────────────────────

exit 1
```

## 5. ctg zk build with the ZekCap circuit on bls12381 (3.14.1)

`circuits/main.circom` replaced with `circuits/credit_authorization.circom` and its components, circomlib 2.0.5. The first run generated powers-of-tau of size 16 in 9 min 27 s (file timestamps 22:45:57 to 22:55:23) and was killed by a 570 s limit right after. The second run used the cached file and finished in about 25 seconds:

```text
ℹ Network: testnet (config)
ℹ Building circuit "main" with curve bls12381...
ℹ No pinned circom release for win32-x64; using circom 2.2.3 from circom (not checksum-verified by Caatinga)
ℹ Compiling <tmp>/zkprobe\circuits\main.circom...
ℹ Using cached snarkjs v0.7.5
ℹ Using cached powers-of-tau (bls12-381, size 16)
ℹ Running Groth16 trusted setup...
✔ Built circuit "main"
⚠ Single-party development trusted setup (network: testnet). Do not use on mainnet for production.
⚠ New proving and verification keys were generated: re-run `ctg zk prove main` before invoking.
exit 0
```

`snarkjs r1cs info`: curve bls12-381, 19,366 constraints, 11 public inputs.

## 6. Witness of a valid ZekCap input

The same `input.json`, built by `sdk/prover/witness.ts`, was given to both compiled circuits with `snarkjs wtns calculate`. The BN254 build accepts it (exit 0). The BLS12-381 build from step 5 rejects it:

```text
ERROR:  4 Error in template CreditAuthorizationV1_312 line: 79
Error: Assert Failed.
```

Line 79 is `root === merkle.root`. Poseidon produces different values in the two fields, so credentials issued with circomlibjs do not verify.

## 7. ctg zk prove after an interrupted build (3.14.1)

After step 5 succeeded, `main.circom` and `input.json` were replaced with the scaffold identity circuit. `ctg zk build main` was killed as soon as the new `main.r1cs` was written. `.artifacts/zk/main` then held the new `main.r1cs` (128 bytes) together with `circuit_final.zkey` (13,355,332 bytes), `verification_key.json` and `ceremony.json` of the ZekCap circuit.

```text
$ ctg zk prove main
  Command failed: snarkjs groth16 fullprove ...
  Code: CAATINGA_COMMAND_FAILED
  Hint: [ERROR] snarkJS: Error: Invalid witness length. Circuit: 19357, witness: 2
exit 1
```
