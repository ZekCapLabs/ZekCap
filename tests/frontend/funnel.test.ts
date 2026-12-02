import { describe, expect, it } from "vitest";
import { MIN_READY_ZUSD, isReadyToBorrow, missingForLoan, quoteLoan } from "../../apps/web/lib/funnel.js";

const issued = { mode: "issuer_imported" } as never;
const sandbox = { mode: "ephemeral_lab" } as never;
const wallet = { address: "G" };

describe("Loan funnel", () => {
  it("lists what is missing in the order a visitor should do it", () => {
    expect(missingForLoan({ wallet: null, zusdBalance: null, passport: null })).toEqual(["wallet", "zusd", "passport"]);
    expect(missingForLoan({ wallet, zusdBalance: 0n, passport: null })).toEqual(["zusd", "passport"]);
    expect(missingForLoan({ wallet, zusdBalance: MIN_READY_ZUSD, passport: null })).toEqual(["passport"]);
  });

  it("does not treat a sandbox passport or a short balance as ready", () => {
    expect(isReadyToBorrow({ wallet, zusdBalance: MIN_READY_ZUSD, passport: sandbox })).toBe(false);
    expect(isReadyToBorrow({ wallet, zusdBalance: MIN_READY_ZUSD - 1n, passport: issued })).toBe(false);
    expect(isReadyToBorrow({ wallet, zusdBalance: MIN_READY_ZUSD, passport: issued })).toBe(true);
  });

  it("quotes loans with the rounding of lending-market", () => {
    const a = { collateral_bps: 13000, apr_bps: 500, duration_seconds: 7_776_000n };
    // Values recorded on Testnet in demo-evidence.json for the 3,000 ZUSD loan on market A.
    expect(quoteLoan(30_000_000_000n, a)).toEqual({ collateral: 39_000_000_000n, interest: 369_863_014n });
    expect(quoteLoan(30_000_000_000n, a).collateral).toBe(MIN_READY_ZUSD);
    expect(quoteLoan(1n, a)).toEqual({ collateral: 2n, interest: 1n });
  });
});
