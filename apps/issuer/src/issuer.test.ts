import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, describe, expect, it } from "vitest";
import {
  createBorrowerCommitmentPayload,
  issueOrRenewCredential,
  recombineEnvelopeWithSecret,
  revokeMemberAndRebuildRoot,
} from "./roster.js";
import { SparsePoseidonMerkleTree } from "./tree.js";

const ISSUER_ADDR = "GDG5KGISDQJBU7EJ2VFEP4GODRAIM73AJDJKK2IQOZGYQLCSMS4CASP3";
const dirsToClean: string[] = [];

function makeTempDir() {
  const dir = mkdtempSync(join(tmpdir(), "zekcap-issuer-test-"));
  dirsToClean.push(dir);
  return dir;
}

afterEach(() => {
  while (dirsToClean.length > 0) {
    const dir = dirsToClean.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("Local Borrower-Commitment Issuer CLI & Sparse Merkle Tree", () => {
  it("issues credential without seeing subject_secret and recombines cleanly on client", async () => {
    const dir = makeTempDir();
    const rosterPath = join(dir, "roster.local.json");

    const clientInit = await createBorrowerCommitmentPayload("alice-synthetic-1");
    expect(clientInit.localSecret.subjectSecretHex).toHaveLength(64);
    expect("subjectSecretHex" in clientInit.issuerRequest).toBe(false);

    const { state, envelope } = await issueOrRenewCredential(rosterPath, ISSUER_ADDR, {
      subjectRef: clientInit.issuerRequest.subjectRef,
      secretCommitmentHex: clientInit.issuerRequest.secretCommitmentHex,
      income: "80000000000",
      monthlyDebt: "9600000000",
      assets: "500000000000",
      allowance: "100000000000",
      expiryEpoch: "21000",
    });

    expect(state.rootVersion).toBe(1);
    expect("subjectSecretHex" in envelope).toBe(false);

    const rosterDisk = readFileSync(rosterPath, "utf8");
    expect(rosterDisk.includes(clientInit.localSecret.subjectSecretHex)).toBe(false);

    const localCred = await recombineEnvelopeWithSecret(
      envelope,
      clientInit.localSecret.subjectSecretHex
    );
    expect(localCred.subjectSecretHex).toBe(clientInit.localSecret.subjectSecretHex);
  });

  it("blocks Sybil replacement under existing subjectRef or duplicate commitment across subjects", async () => {
    const dir = makeTempDir();
    const rosterPath = join(dir, "roster.local.json");

    const borrowerA = await createBorrowerCommitmentPayload("borrower-a");
    const borrowerB = await createBorrowerCommitmentPayload("borrower-b");

    await issueOrRenewCredential(rosterPath, ISSUER_ADDR, {
      subjectRef: "borrower-a",
      secretCommitmentHex: borrowerA.issuerRequest.secretCommitmentHex,
      income: "80000000000",
      monthlyDebt: "9600000000",
      assets: "500000000000",
      allowance: "100000000000",
      expiryEpoch: "21000",
    });

    // Different commitment pretending to be borrower-a -> rejected
    await expect(
      issueOrRenewCredential(rosterPath, ISSUER_ADDR, {
        subjectRef: "borrower-a",
        secretCommitmentHex: borrowerB.issuerRequest.secretCommitmentHex,
        income: "80000000000",
        monthlyDebt: "9600000000",
        assets: "500000000000",
        allowance: "100000000000",
        expiryEpoch: "21000",
      })
    ).rejects.toThrow(/Sybil replacement rejected/i);

    // Same commitment registering under second synthetic identity -> rejected
    await expect(
      issueOrRenewCredential(rosterPath, ISSUER_ADDR, {
        subjectRef: "borrower-b",
        secretCommitmentHex: borrowerA.issuerRequest.secretCommitmentHex,
        income: "80000000000",
        monthlyDebt: "9600000000",
        assets: "500000000000",
        allowance: "100000000000",
        expiryEpoch: "21000",
      })
    ).rejects.toThrow(/different synthetic subject/i);
  });

  it("supports legitimate renewal with same commitment and revokes cleanly by rebuilding root", async () => {
    const dir = makeTempDir();
    const rosterPath = join(dir, "roster.local.json");

    const b1 = await createBorrowerCommitmentPayload("user-1");
    const b2 = await createBorrowerCommitmentPayload("user-2");

    const r1 = await issueOrRenewCredential(rosterPath, ISSUER_ADDR, {
      subjectRef: "user-1",
      secretCommitmentHex: b1.issuerRequest.secretCommitmentHex,
      income: "80000000000",
      monthlyDebt: "9600000000",
      assets: "500000000000",
      allowance: "100000000000",
      expiryEpoch: "21000",
    });

    // Renew user-1 retains leafIndex 0 and increments rootVersion
    const r1Renew = await issueOrRenewCredential(rosterPath, ISSUER_ADDR, {
      subjectRef: "user-1",
      secretCommitmentHex: b1.issuerRequest.secretCommitmentHex,
      income: "90000000000",
      monthlyDebt: "9600000000",
      assets: "600000000000",
      allowance: "120000000000",
      expiryEpoch: "22000",
    });
    expect(r1Renew.envelope.leafIndex).toBe(0);
    expect(r1Renew.state.rootVersion).toBe(2);
    expect(r1Renew.envelope.rootHex).not.toBe(r1.envelope.rootHex);

    const r2 = await issueOrRenewCredential(rosterPath, ISSUER_ADDR, {
      subjectRef: "user-2",
      secretCommitmentHex: b2.issuerRequest.secretCommitmentHex,
      income: "50000000000",
      monthlyDebt: "5000000000",
      assets: "250000000000",
      allowance: "50000000000",
      expiryEpoch: "21000",
    });
    expect(r2.envelope.leafIndex).toBe(1);

    // Revoke user-1 -> tree rebuilds with only user-2
    const rev = await revokeMemberAndRebuildRoot(rosterPath, ISSUER_ADDR, "user-1");
    expect(rev.state.rootVersion).toBe(4);
    expect(rev.newRootHex).not.toBe(rev.revokedRootHex);

    // Old user-1 proof fails against newRootHex
    const validOldLeafAgainstNewRoot = await SparsePoseidonMerkleTree.verifyProof(
      BigInt("0x" + r1Renew.envelope.leafHex),
      {
        root: BigInt("0x" + rev.newRootHex),
        siblings: r1Renew.envelope.merkle.siblingsHex.map((s) => BigInt("0x" + s)),
        pathIndices: r1Renew.envelope.merkle.pathIndices,
      }
    );
    expect(validOldLeafAgainstNewRoot).toBe(false);
  });

  it("refuses concurrent roster write via lockfile and rejects wrong local secret on combine", async () => {
    const dir = makeTempDir();
    const rosterPath = join(dir, "roster.local.json");
    const lockPath = `${rosterPath}.lock`;
    writeFileSync(lockPath, "locked");

    const b = await createBorrowerCommitmentPayload("locked-user");
    await expect(
      issueOrRenewCredential(rosterPath, ISSUER_ADDR, {
        subjectRef: "locked-user",
        secretCommitmentHex: b.issuerRequest.secretCommitmentHex,
        income: "80000000000",
        monthlyDebt: "9600000000",
        assets: "500000000000",
        allowance: "100000000000",
        expiryEpoch: "21000",
      })
    ).rejects.toThrow(/lockfile/i);
    rmSync(lockPath);

    const { envelope } = await issueOrRenewCredential(rosterPath, ISSUER_ADDR, {
      subjectRef: "locked-user",
      secretCommitmentHex: b.issuerRequest.secretCommitmentHex,
      income: "80000000000",
      monthlyDebt: "9600000000",
      assets: "500000000000",
      allowance: "100000000000",
      expiryEpoch: "21000",
    });

    const wrong = await createBorrowerCommitmentPayload("other");
    await expect(
      recombineEnvelopeWithSecret(envelope, wrong.localSecret.subjectSecretHex)
    ).rejects.toThrow(/does not match envelope secretCommitmentHex/i);
  });

  it("enforces issuerAddress on revocation and blocks silent un-revocation without reinstate flag", async () => {
    const dir = makeTempDir();
    const rosterPath = join(dir, "roster.json");
    const otherIssuer = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
    const borrower = await createBorrowerCommitmentPayload("alice-sec");

    await issueOrRenewCredential(rosterPath, ISSUER_ADDR, {
      subjectRef: "alice-sec",
      secretCommitmentHex: borrower.issuerRequest.secretCommitmentHex,
      income: "80000000000",
      monthlyDebt: "9600000000",
      assets: "500000000000",
      allowance: "100000000000",
      expiryEpoch: "21000",
    });

    await expect(
      revokeMemberAndRebuildRoot(rosterPath, otherIssuer, "alice-sec")
    ).rejects.toThrow(/issuer mismatch/i);

    await revokeMemberAndRebuildRoot(rosterPath, ISSUER_ADDR, "alice-sec");

    await expect(
      issueOrRenewCredential(rosterPath, ISSUER_ADDR, {
        subjectRef: "alice-sec",
        secretCommitmentHex: borrower.issuerRequest.secretCommitmentHex,
        income: "80000000000",
        monthlyDebt: "9600000000",
        assets: "500000000000",
        allowance: "100000000000",
        expiryEpoch: "22000",
      })
    ).rejects.toThrow(/revoked/i);
  });
});
