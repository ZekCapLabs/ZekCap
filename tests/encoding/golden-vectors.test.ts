import { describe, expect, it } from "vitest";
import vectors from "./golden-vectors.json" with { type: "json" };
import {
  BN254_FP,
  BN254_R,
  addressBinding,
  assertCanonicalScalar,
  computeCreditDomain,
  computeCreditId,
  computeEmptyLeaf,
  computeLeaf,
  computeMerkleNode,
  computeNullifier,
  computePolicyHash,
  computeProofDomain,
  computeSecretCommitment,
  encodePublicSignalsArray,
  encodeSnarkjsProofToHex,
  hex32FromBaseField,
  hex32FromScalar,
  scalarFromHex,
} from "../../sdk/credentials/codec.js";

describe("ZekCap Canonical Encoding & Cross-Language Golden Vectors", () => {
  it("matches all G... and C... Soroban ScVal::Address bindings", async () => {
    expect(vectors.addresses.length).toBeGreaterThanOrEqual(9);
    for (const item of vectors.addresses) {
      const got = await addressBinding(item.address);
      expect(hex32FromScalar(got)).toBe(item.bindingHex);
      expect(got < BN254_R).toBe(true);
    }
  });

  it("matches domain separators and empty leaf constant", async () => {
    expect(hex32FromScalar(await computeEmptyLeaf())).toBe(vectors.constants.emptyLeafHex);
    for (const d of vectors.domains) {
      expect(
        hex32FromScalar(await computeCreditDomain(d.passphrase, d.controller))
      ).toBe(d.creditDomainHex);
      expect(
        hex32FromScalar(
          await computeProofDomain(BigInt(d.circuitVersion), d.passphrase, d.controller)
        )
      ).toBe(d.proofDomainHex);
    }
  });

  it("matches Poseidon commitments, 2-layer leaves, merkle nodes, creditIds, policyHashes, nullifiers", async () => {
    for (const c of vectors.commitments) {
      const got = await computeSecretCommitment(BigInt("0x" + c.secretHex));
      expect(hex32FromScalar(got)).toBe(c.commitmentHex);
    }
    for (const l of vectors.leaves) {
      const got = await computeLeaf({
        secretCommitment: BigInt("0x" + l.secretCommitmentHex),
        salt: BigInt("0x" + l.saltHex),
        income: BigInt(l.income),
        monthlyDebt: BigInt(l.monthlyDebt),
        assets: BigInt(l.assets),
        allowance: BigInt(l.allowance),
        expiryEpoch: BigInt(l.expiryEpoch),
        owner: BigInt("0x" + l.ownerHex),
        schemaVersion: BigInt(l.schemaVersion),
      });
      expect(hex32FromScalar(got)).toBe(l.leafHex);
    }
    expect(
      hex32FromScalar(
        await computeMerkleNode(
          BigInt("0x" + vectors.merklePair.leftHex),
          BigInt("0x" + vectors.merklePair.rightHex)
        )
      )
    ).toBe(vectors.merklePair.parentHex);

    for (const cid of vectors.creditIds) {
      const got = await computeCreditId(
        BigInt("0x" + cid.secretHex),
        BigInt("0x" + cid.creditDomainHex)
      );
      expect(hex32FromScalar(got)).toBe(cid.creditIdHex);
    }

    for (const p of vectors.policies) {
      const got = await computePolicyHash({
        marketBinding: BigInt("0x" + p.marketBindingHex),
        version: BigInt(p.version),
        minIncome: BigInt(p.minIncome),
        maxDtiBps: BigInt(p.maxDtiBps),
        minAssets: BigInt(p.minAssets),
        collateralBps: BigInt(p.collateralBps),
        aprBps: BigInt(p.aprBps),
        durationSeconds: BigInt(p.durationSeconds),
        maxPrincipal: BigInt(p.maxPrincipal),
      });
      expect(hex32FromScalar(got)).toBe(p.policyHashHex);
    }

    for (const n of vectors.nullifiers) {
      const got = await computeNullifier({
        subjectSecret: BigInt("0x" + n.secretHex),
        domain: BigInt("0x" + n.domainHex),
        marketBinding: BigInt("0x" + n.marketBindingHex),
        nonce: BigInt("0x" + n.nonceHex),
        borrowerBinding: BigInt("0x" + n.borrowerBindingHex),
        amount: BigInt(n.amount),
        policyHash: BigInt("0x" + n.policyHashHex),
        epoch: BigInt(n.epoch),
      });
      expect(hex32FromScalar(got)).toBe(n.nullifierHex);
    }
  });

  it("distinguishes BN254 Fr (< r) for scalars from Fp (< p) for curve coordinates", () => {
    // Reject r, r+1, negative scalars
    expect(() => assertCanonicalScalar(BN254_R)).toThrow();
    expect(() => assertCanonicalScalar(BN254_R + 42n)).toThrow();
    expect(() => assertCanonicalScalar(-1n)).toThrow();
    expect(() => scalarFromHex(BN254_R.toString(16))).toThrow();

    // Base field Fp allows values in [r, p) while rejecting >= p
    const betweenRAndP = BN254_R + 100n;
    expect(betweenRAndP < BN254_FP).toBe(true);
    expect(() => hex32FromScalar(betweenRAndP)).toThrow();
    expect(hex32FromBaseField(betweenRAndP).length).toBe(64);
    expect(() => hex32FromBaseField(BN254_FP)).toThrow();

    // G2 encoding places imaginary X[1], Y[1] before real X[0], Y[0]
    const encoded = encodeSnarkjsProofToHex({
      pi_a: ["1", "2"],
      pi_b: [
        ["10", "11"],
        ["20", "21"],
      ],
      pi_c: ["3", "4"],
    });
    expect(encoded.a).toBe("0".repeat(63) + "1" + "0".repeat(63) + "2");
    expect(encoded.b).toBe(
      "b".padStart(64, "0") +
        "a".padStart(64, "0") +
        "15".padStart(64, "0") +
        "14".padStart(64, "0")
    );
    expect(encoded.c).toBe("0".repeat(63) + "3" + "0".repeat(63) + "4");

    // 12-signal strict length & canonical guard
    expect(() => encodePublicSignalsArray([1n, 2n])).toThrow();
    expect(() =>
      encodePublicSignalsArray([1, 2, 3, 4, 5, 6, 7, 8, BN254_R + 1n, 10, 11, 12])
    ).toThrow();
    expect(encodePublicSignalsArray([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])).toHaveLength(12);
  });
});
