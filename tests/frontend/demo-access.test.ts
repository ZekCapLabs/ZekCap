import { mkdtempSync, readFileSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { afterAll, describe, expect, it } from "vitest";
import {
  createBorrowerCommitmentPayload,
  exportCurrentEnvelopes,
  issueOrRenewCredential,
  recombineEnvelopeWithSecret,
  revokeMemberAndRebuildRoot,
  type LocalBorrowerCredential,
} from "../../apps/issuer/src/roster.js";
import {
  TEST_ZUSD_AMOUNT,
  TEST_ZUSD_MAX_XLM,
  buildTestZusdOperations,
  chooseFreest,
  isPublicDemoPassport,
} from "../../apps/web/lib/demo-access.js";

const ISSUER = "GDG5KGISDQJBU7EJ2VFEP4GODRAIM73AJDJKK2IQOZGYQLCSMS4CASP3";
const WALLET = "GCJZBTIZUSGWNILYYULSZ76GPJYVS4INLOBH2HBKUHGV5JWKWRWMGGZK";
const read = (p: string) => readFileSync(p, "utf8");
const raw = read("deployments/testnet/demo-passports.json");
const file = JSON.parse(raw) as {
  schema: string;
  warning: string;
  rootHex: string;
  passports: Pick<LocalBorrowerCredential, "subjectSecretHex" | "envelope">[];
};

describe("Published demo passports", () => {
  it("are labelled public, synthetic and identical in both published copies", () => {
    expect(read("apps/web/public/deployments/demo-passports.json")).toBe(raw);
    expect(file.schema).toBe("zekcap.public-demo-passports.v1");
    expect(file.warning).toMatch(/PUBLIC SYNTHETIC/);
    for (const p of file.passports) expect(p.envelope.subjectRef).toMatch(/^public-demo-\d\d$/);
  });

  it("each verify against the published root with a distinct secret and leaf", async () => {
    expect(file.passports).toHaveLength(10);
    for (const p of file.passports) {
      expect(p.envelope.rootHex).toBe(file.rootHex);
      await recombineEnvelopeWithSecret(p.envelope, p.subjectSecretHex);
    }
    expect(new Set(file.passports.map((p) => p.subjectSecretHex)).size).toBe(10);
    expect(new Set(file.passports.map((p) => p.envelope.leafIndex)).size).toBe(10);
  });
});

describe("exportCurrentEnvelopes", () => {
  const dir = mkdtempSync(join(tmpdir(), "zekcap-export-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("refreshes the path of an older member and refuses revoked or unknown members", async () => {
    const roster = join(dir, "roster.json");
    const issue = async (ref: string) => {
      const init = await createBorrowerCommitmentPayload(ref);
      const { envelope } = await issueOrRenewCredential(roster, ISSUER, {
        ...init.issuerRequest,
        income: "80000000000",
        monthlyDebt: "9600000000",
        assets: "500000000000",
        allowance: "100000000000",
        expiryEpoch: "21000",
      });
      return { envelope, secret: init.localSecret.subjectSecretHex };
    };
    const first = await issue("member-1");
    const second = await issue("member-2");
    const {
      state,
      envelopes: [fresh],
    } = await exportCurrentEnvelopes(roster, ["member-1"]);

    expect(first.envelope.rootHex).not.toBe(second.envelope.rootHex);
    expect(fresh.rootHex).toBe(second.envelope.rootHex);
    expect(fresh.rootHex).toBe(state.currentRootHex);
    expect(fresh.leafHex).toBe(first.envelope.leafHex);
    await recombineEnvelopeWithSecret(fresh, first.secret);
    await expect(recombineEnvelopeWithSecret(fresh, second.secret)).rejects.toThrow(/does not match/);

    await revokeMemberAndRebuildRoot(roster, ISSUER, "member-1");
    await expect(exportCurrentEnvelopes(roster, ["member-1"])).rejects.toThrow(/Unknown or revoked/);
    await expect(exportCurrentEnvelopes(roster, ["nobody"])).rejects.toThrow(/Unknown or revoked/);
  });
});

describe("Testnet quickstart", () => {
  it("picks among the passports with the most unused allowance", () => {
    const items = [
      { id: "a", available: 70n },
      { id: "b", available: 100n },
      { id: "c", available: 100n },
    ];
    expect(chooseFreest(items, () => 0)?.id).toBe("b");
    expect(chooseFreest(items, () => 0.999)?.id).toBe("c");
    expect(chooseFreest([{ available: 0n }, { available: 0n }])).toBeNull();
    expect(chooseFreest([])).toBeNull();
  });

  it("buys an exact amount to the same account and adds the trustline only when missing", () => {
    const asset = JSON.parse(read("deployments/testnet/manifest.json")).asset as {
      code: string;
      issuer: string;
    };
    const first = buildTestZusdOperations(asset, WALLET, false);
    const again = buildTestZusdOperations(asset, WALLET, true);
    expect(first).toHaveLength(2);
    expect(again).toHaveLength(1);
    // The offer sells 5,000 ZUSD per XLM, so the cap leaves a 5% margin.
    expect(Number(TEST_ZUSD_MAX_XLM)).toBeCloseTo((Number(TEST_ZUSD_AMOUNT) / 5000) * 1.05, 6);
  });

  it("marks only published demo passports as public", () => {
    const cred = { envelope: { subjectRef: "public-demo-01" } } as never;
    const own = { envelope: { subjectRef: "demo-borrower-testnet-1" } } as never;
    expect(isPublicDemoPassport(cred)).toBe(true);
    expect(isPublicDemoPassport(own)).toBe(false);
    expect(isPublicDemoPassport(null)).toBe(false);
  });
});
