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
  validateBrowserCredential,
} from "../../apps/web/lib/passport";
import {
  quoteDepositMinShares,
  quoteLoan,
  quoteWithdrawMinAmount,
} from "../../apps/web/lib/funnel";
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
        marketAddress: "CDOO7WHPEQWHFXJ4F6RB6EW7ZW24HYTKCTIIQXRWSS4524ZNN6DOF7DE",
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

  it("computes exact ceiling loan quotes and strictly enforces LP slippage floors", () => {
    const loanQ = quoteLoan(30_000_000_000n, {
      collateral_bps: 13_000,
      apr_bps: 500,
      duration_seconds: 7_776_000n,
    });
    expect(loanQ.collateral).toBe(39_000_000_000n);
    expect(loanQ.interest).toBe(369_863_014n);

    const dep = quoteDepositMinShares(10_000_000_000n, {
      available_liquidity: 100_000_000_000n,
      outstanding_principal: 50_000_000_000n,
      total_shares: 100_000_000_000n,
    });
    expect(dep.expectedShares).toBe(6_666_666_666n);
    expect(dep.minShares).toBeGreaterThan(0n);
    expect(dep.minShares).toBeLessThanOrEqual(dep.expectedShares);

    // Rejects sub-dust deposit that rounds down to 0 shares
    expect(() =>
      quoteDepositMinShares(1n, {
        available_liquidity: 100n,
        outstanding_principal: 0n,
        total_shares: 1n,
      })
    ).toThrow(/dust/i);

    const wd = quoteWithdrawMinAmount(5_000_000_000n, {
      available_liquidity: 100_000_000_000n,
      outstanding_principal: 50_000_000_000n,
      total_shares: 100_000_000_000n,
    });
    expect(wd.expectedAmount).toBe(7_500_000_000n);
    expect(wd.minAmount).toBeGreaterThan(0n);
    expect(wd.minAmount).toBeLessThanOrEqual(wd.expectedAmount);
  });

  it("validates untrusted passport JSON strictly before storing or proving", async () => {
    const valid = await createEphemeralLabCredential({
      subjectRef: "valid-check",
      income: "80000000000",
      monthlyDebt: "9600000000",
      assets: "500000000000",
      allowance: "100000000000",
      expiryEpoch: "22000",
    });
    expect(validateBrowserCredential(valid).subjectSecretHex).toBe(valid.subjectSecretHex);

    // Real issuer LocalBorrowerCredential JSON places leafIndex and leafHex on envelope directly
    const { leafHex, leafIndex, ...issuerMerkle } = valid.envelope.merkle;
    const issuerShape = {
      schema: "zekcap.local-credential.v1",
      subjectSecretHex: valid.subjectSecretHex,
      envelope: {
        ...valid.envelope,
        issuerAddress: "GBRRV3R77DS6YNJN7VHEEZLYQHRD2WMAPIA7YZHRJALSENSUKEPZEEDM",
        leafIndex,
        leafHex,
        merkle: issuerMerkle,
      },
    };
    const normalizedIssuer = validateBrowserCredential(issuerShape);
    expect(normalizedIssuer.mode).toBe("issuer_imported");
    expect(normalizedIssuer.envelope.merkle.leafHex).toBe(leafHex);
    expect(normalizedIssuer.envelope.merkle.leafIndex).toBe(leafIndex);

    // Non-canonical >= r subjectSecretHex
    expect(() =>
      validateBrowserCredential({
        ...valid,
        subjectSecretHex: "30644e72e131a029b85045b68181585d2833e84879b9709143e1f593f0000001",
      })
    ).toThrow(/canonical/i);

    // Zero secret rejected
    expect(() =>
      validateBrowserCredential({
        ...valid,
        subjectSecretHex: "0".repeat(64),
      })
    ).toThrow(/canonical/i);

    // Wrong Merkle sibling depth rejected
    expect(() =>
      validateBrowserCredential({
        ...valid,
        envelope: {
          ...valid.envelope,
          merkle: {
            ...valid.envelope.merkle,
            siblingsHex: valid.envelope.merkle.siblingsHex.slice(0, 8),
          },
        },
      })
    ).toThrow(/depth-16/i);

    // Non-binary path index rejected
    expect(() =>
      validateBrowserCredential({
        ...valid,
        envelope: {
          ...valid.envelope,
          merkle: {
            ...valid.envelope.merkle,
            pathIndices: [2, ...valid.envelope.merkle.pathIndices.slice(1)],
          },
        },
      })
    ).toThrow(/0 or 1/i);
  });
});
