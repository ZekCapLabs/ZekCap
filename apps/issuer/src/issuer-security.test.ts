import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, describe, expect, it } from "vitest";
import { UNBOUND_OWNER, hex32FromScalar } from "../../../sdk/credentials/codec.js";
import {
  createBorrowerCommitmentPayload,
  issueOrRenewCredential,
  revokeMemberAndRebuildRoot,
} from "./roster.js";

const ISSUER_A = "GDG5KGISDQJBU7EJ2VFEP4GODRAIM73AJDJKK2IQOZGYQLCSMS4CASP3";
const ISSUER_B = "GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFSHONUCEOASW7QC7OX2H";
const OWNER_WALLET = "GBVOL67TMUQBGL4TZYNMY3ZQ5WGQYFPFD5VJRWXR72VA33VFNL225PL5";

const dirs: string[] = [];
function makeDir() {
  const d = mkdtempSync(join(tmpdir(), "zekcap-issuer-sec-"));
  dirs.push(d);
  return d;
}

afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

const V3_EXTRA = {
  totalAssets: "80000000000",
  liabilities: "10000000000",
  relationshipStartEpoch: "20390",
  issuanceEpoch: "20790",
  riskFlags: "7",
};

describe("H01 / H02 Issuer Roster Security", () => {
  it("H01 RED: refuses fresh non-demo schema-3 issuance with explicit null owner unless allowUnbound is set", async () => {
    const dir = makeDir();
    const roster = join(dir, "roster.json");
    const init = await createBorrowerCommitmentPayload("alice-prod-1");

    await expect(
      issueOrRenewCredential(roster, ISSUER_A, {
        ...init.issuerRequest,
        income: "8000000000",
        monthlyDebt: "960000000",
        assets: "50000000000",
        allowance: "10000000000",
        expiryEpoch: "21200",
        ownerAddress: null,
        v3: V3_EXTRA,
      })
    ).rejects.toThrow(/unbound|owner/i);
  });

  it("H01 RED: renewing an owner-bound passport without ownerAddress must not strip owner to zero", async () => {
    const dir = makeDir();
    const roster = join(dir, "roster.json");
    const init = await createBorrowerCommitmentPayload("alice-bound-1");

    const first = await issueOrRenewCredential(roster, ISSUER_A, {
      ...init.issuerRequest,
      income: "8000000000",
      monthlyDebt: "960000000",
      assets: "50000000000",
      allowance: "10000000000",
      expiryEpoch: "21200",
      ownerAddress: OWNER_WALLET,
      v3: V3_EXTRA,
    });
    expect(first.envelope.owner.address).toBe(OWNER_WALLET);
    expect(first.envelope.owner.bindingHex).not.toBe(hex32FromScalar(UNBOUND_OWNER));

    // Renewal omitting ownerAddress must either keep OWNER_WALLET or reject stripping to zero.
    const renewed = await issueOrRenewCredential(roster, ISSUER_A, {
      ...init.issuerRequest,
      income: "9000000000",
      monthlyDebt: "960000000",
      assets: "50000000000",
      allowance: "12000000000",
      expiryEpoch: "21300",
      v3: V3_EXTRA,
    });
    expect(renewed.envelope.owner.address).toBe(OWNER_WALLET);
    expect(renewed.envelope.owner.bindingHex).toBe(first.envelope.owner.bindingHex);
  });

  it("H02 RED: refuses renewing a revoked subject with the same credit identity", async () => {
    const dir = makeDir();
    const roster = join(dir, "roster.json");
    const init = await createBorrowerCommitmentPayload("alice-revoke-1");

    await issueOrRenewCredential(roster, ISSUER_A, {
      ...init.issuerRequest,
      income: "8000000000",
      monthlyDebt: "960000000",
      assets: "50000000000",
      allowance: "10000000000",
      expiryEpoch: "21200",
      ownerAddress: OWNER_WALLET,
      v3: V3_EXTRA,
    });

    await revokeMemberAndRebuildRoot(roster, ISSUER_A, "alice-revoke-1");

    await expect(
      issueOrRenewCredential(roster, ISSUER_A, {
        ...init.issuerRequest,
        income: "8000000000",
        monthlyDebt: "960000000",
        assets: "50000000000",
        allowance: "10000000000",
        expiryEpoch: "21300",
        ownerAddress: OWNER_WALLET,
        v3: V3_EXTRA,
      })
    ).rejects.toThrow(/revoked/i);
  });

  it("H02 RED: revokeMemberAndRebuildRoot rejects mismatched issuer or missing roster", async () => {
    const dir = makeDir();
    const roster = join(dir, "roster.json");
    const init = await createBorrowerCommitmentPayload("alice-issuer-1");

    await issueOrRenewCredential(roster, ISSUER_A, {
      ...init.issuerRequest,
      income: "8000000000",
      monthlyDebt: "960000000",
      assets: "50000000000",
      allowance: "10000000000",
      expiryEpoch: "21200",
      ownerAddress: OWNER_WALLET,
      v3: V3_EXTRA,
    });

    await expect(
      revokeMemberAndRebuildRoot(roster, ISSUER_B, "alice-issuer-1")
    ).rejects.toThrow(/issuer mismatch/i);

    await expect(
      revokeMemberAndRebuildRoot(join(dir, "missing.json"), ISSUER_A, "alice-issuer-1")
    ).rejects.toThrow(/not found|roster/i);
  });

  it("H02: refuses binding a second subject and credit identity to the same owner wallet", async () => {
    const dir = makeDir();
    const roster = join(dir, "roster.json");
    const first = await createBorrowerCommitmentPayload("alice-wallet-1");
    const second = await createBorrowerCommitmentPayload("alice-wallet-2");

    await issueOrRenewCredential(roster, ISSUER_A, {
      ...first.issuerRequest,
      income: "8000000000",
      monthlyDebt: "960000000",
      assets: "50000000000",
      allowance: "10000000000",
      expiryEpoch: "21200",
      ownerAddress: OWNER_WALLET,
      v3: V3_EXTRA,
    });

    await expect(
      issueOrRenewCredential(roster, ISSUER_A, {
        ...second.issuerRequest,
        income: "8000000000",
        monthlyDebt: "960000000",
        assets: "50000000000",
        allowance: "10000000000",
        expiryEpoch: "21200",
        ownerAddress: OWNER_WALLET,
        v3: V3_EXTRA,
      })
    ).rejects.toThrow(/owner wallet|already bound/i);

    await revokeMemberAndRebuildRoot(roster, ISSUER_A, "alice-wallet-1");

    await expect(
      issueOrRenewCredential(roster, ISSUER_A, {
        ...second.issuerRequest,
        income: "8000000000",
        monthlyDebt: "960000000",
        assets: "50000000000",
        allowance: "10000000000",
        expiryEpoch: "21200",
        ownerAddress: OWNER_WALLET,
        v3: V3_EXTRA,
      })
    ).rejects.toThrow(/owner wallet|already bound/i);
  });
});
