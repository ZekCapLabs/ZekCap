import { afterEach, describe, expect, it, vi } from "vitest";
import {
  computeDtiBps,
  formatBps,
  formatDueCountdown,
  formatDurationDays,
  formatZusd,
  getEpochClockStatus,
  isLoanPastDue,
  parseZusdInput,
  shortenHash,
} from "../../apps/web/lib/amounts";
import { formatProtocolError, ZEKCAP_ERROR_MESSAGES } from "../../apps/web/lib/errors";
import { safeRandomId, sha256HexSafe } from "../../apps/web/lib/crypto-safe";
import { createHash } from "crypto";
import {
  buildBrowserWitnessInput,
  createBrowserCommitmentRequest,
  createEphemeralLabCredential,
  loadSessionCredential,
  purgeLegacyLocalStorageCredential,
  saveSessionCredential,
} from "../../apps/web/lib/passport";
import { BN254_R, encodePublicSignalsArray, hexToBytes } from "../../apps/web/lib/proof-codec";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Frontend Amount, Error, Clock, and Passport Utilities", () => {
  it("parses and formats 7-decimal ZUSD values accurately without float drift", () => {
    expect(parseZusdInput("3000")).toBe(30_000_000_000n);
    expect(parseZusdInput("1,250.5")).toBe(12_505_000_000n);
    expect(parseZusdInput("0.0000001")).toBe(1n);

    expect(formatZusd(30_000_000_000n)).toBe("3,000 ZUSD");
    expect(formatZusd(12_505_000_000n)).toBe("1,250.5 ZUSD");
    expect(formatZusd(12_505_000_000n, { withUnit: false })).toBe("1,250.5");

    expect(() => parseZusdInput("-5")).toThrow();
    expect(() => parseZusdInput("1.12345678")).toThrow();
    expect(() => parseZusdInput("abc")).toThrow();
  });

  it("formats BPS, days, DTI, hashes, and <120s UTC midnight warning", () => {
    expect(formatBps(1200)).toBe("12.00%");
    expect(computeDtiBps(960_0000000n, 8000_0000000n)).toBe(1200);
    expect(formatDurationDays(90n * 86_400n)).toBe("90d");
    expect(shortenHash("0123456789abcdef0123456789abcdef", 6, 4)).toBe("012345...cdef");

    // 119 seconds before midnight -> nearBoundary true
    const beforeMidnight = getEpochClockStatus((86_400 - 119) * 1000);
    expect(beforeMidnight.epoch).toBe(0n);
    expect(beforeMidnight.secondsToUtcMidnight).toBe(119);
    expect(beforeMidnight.nearBoundary).toBe(true);

    // 120 seconds before midnight -> nearBoundary false
    const safeWindow = getEpochClockStatus((86_400 - 120) * 1000);
    expect(safeWindow.nearBoundary).toBe(false);
  });

  it("maps every protocol ZekCapError #1..#22 and wallet errors cleanly", () => {
    for (let code = 1; code <= 22; code++) {
      expect(ZEKCAP_ERROR_MESSAGES[code]).toBeDefined();
      const formatted = formatProtocolError(new Error(`HostError: Error(Contract, #${code})`));
      expect(formatted).toContain(`#${code}`);
      expect(formatted).toContain(ZEKCAP_ERROR_MESSAGES[code].code);
    }
    expect(formatProtocolError(new Error("User rejected signing"))).toContain("cancelled");
    expect(formatProtocolError(new Error("WrongNetwork selected"))).toContain("Testnet");
  });

  it("builds valid client commitment requests and ephemeral witness inputs with canonical signals", async () => {
    const req = await createBrowserCommitmentRequest("test-subject");
    expect(req.subjectSecretHex).toHaveLength(64);
    expect(req.issuerRequest.secretCommitmentHex).toHaveLength(64);

    const cred = await createEphemeralLabCredential({
      subjectRef: "unit-lab",
      income: "80000000000",
      monthlyDebt: "9600000000",
      assets: "500000000000",
      allowance: "100000000000",
      expiryEpoch: "21000",
    });
    expect(cred.envelope.merkle.siblingsHex).toHaveLength(16);

    const witness = await buildBrowserWitnessInput({
      cred,
      creditDomainHex: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
      borrowerAddress: "GD3UG2MEPEDGEVLA3RP55GLXCANHQE2BADZSTMH5MBSPGZGLAOQ77U7Q",
      policy: {
        marketAddress: "CAFLK3PXFNNC6ZWPBRPZCTXE4GFYLWB7GTSCGOMQCA5BNRWUJBC7YUK5",
        version: 1,
        minIncome: 50_000_000_000n,
        maxDtiBps: 2000,
        minAssets: 200_000_000_000n,
        collateralBps: 13000,
        aprBps: 500,
        durationSeconds: 7_776_000n,
        maxPrincipal: 100_000_000_000n,
      },
      amount: 30_000_000_000n,
      nonce: 12345n,
      epoch: 20788n,
    });

    const pubSignals = [
      String(witness.root),
      String(witness.credit_id),
      String(witness.allowance),
      String(witness.policy_hash),
      String(witness.amount),
      String(witness.market_binding),
      String(witness.borrower_binding),
      String(witness.nonce),
      String(witness.nullifier),
      String(witness.epoch),
      String(witness.domain),
    ];
    const encoded = encodePublicSignalsArray(pubSignals);
    expect(encoded).toHaveLength(11);
    for (const hex of encoded) {
      expect(hexToBytes(hex)).toHaveLength(32);
    }

    expect(() => encodePublicSignalsArray([...pubSignals.slice(0, 7), BN254_R.toString(), ...pubSignals.slice(8)])).toThrow();
  });

  it("generates UUIDs and SHA-256 hex cleanly even without secure-context WebCrypto", async () => {
    const getRandomValues = globalThis.crypto.getRandomValues.bind(globalThis.crypto);
    vi.stubGlobal("crypto", { getRandomValues });

    const id = safeRandomId();
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);

    const payload = new TextEncoder().encode("zekcap-http-sha256-fallback-check");
    const expected = createHash("sha256").update(payload).digest("hex");
    expect(await sha256HexSafe(payload)).toBe(expected);
  });

  it("evaluates loan due boundary and due countdown accurately", () => {
    expect(isLoanPastDue(1_700_000_100n, 1_700_000_099)).toBe(false);
    expect(isLoanPastDue(1_700_000_100n, 1_700_000_100)).toBe(true);
    expect(isLoanPastDue(1_700_000_100n, 1_700_000_460)).toBe(true);

    expect(formatDueCountdown(1_700_000_100n, 1_700_000_460)).toBe("Overdue 6m");
    expect(formatDueCountdown(1_700_172_800n, 1_700_000_000)).toBe("Due in 2d");
  });

  it("never stores secrets in localStorage and mirrors into sessionStorage only on opt-in", async () => {
    const makeStore = (initial: Record<string, string> = {}) => {
      const data = new Map<string, string>(Object.entries(initial));
      return {
        getItem: (k: string) => data.get(k) ?? null,
        setItem: (k: string, v: string) => {
          data.set(k, v);
        },
        removeItem: (k: string) => {
          data.delete(k);
        },
      };
    };

    const localStorage = makeStore({ zekcap_local_passport_v1: "{\"stale\":true}" });
    const sessionStorage = makeStore();
    vi.stubGlobal("window", { localStorage, sessionStorage });

    const cred = await createEphemeralLabCredential({
      subjectRef: "ram-only",
      income: "10000000000",
      monthlyDebt: "1000000000",
      assets: "20000000000",
      allowance: "30000000000",
      expiryEpoch: "22000",
    });

    // RAM-only default purges stale localStorage and writes nothing to either storage
    saveSessionCredential(cred, false);
    expect(localStorage.getItem("zekcap_local_passport_v1")).toBeNull();
    expect(sessionStorage.getItem("zekcap_session_passport_v1")).toBeNull();
    expect(loadSessionCredential()).toBeNull();

    // Opt-in volatile tab session mirrors only to sessionStorage and keeps localStorage empty
    saveSessionCredential(cred, true);
    expect(localStorage.getItem("zekcap_local_passport_v1")).toBeNull();
    expect(sessionStorage.getItem("zekcap_session_passport_v1")).toBeTruthy();
    expect(loadSessionCredential()?.subjectSecretHex).toBe(cred.subjectSecretHex);

    purgeLegacyLocalStorageCredential();
    saveSessionCredential(null, true);
    expect(sessionStorage.getItem("zekcap_session_passport_v1")).toBeNull();
  });
});
