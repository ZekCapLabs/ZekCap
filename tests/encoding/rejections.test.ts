import { readFileSync } from "fs";
import { describe, expect, it } from "vitest";
import { xdr, type rpc } from "@stellar/stellar-sdk";
import { diagnosticContractCodes, expectSimulatedError } from "../../scripts/lib/rejections.js";

type Sim = rpc.Api.SimulateTransactionResponse;
const failed = (error: string) => ({ error, events: [], id: "1", latestLedger: 1, _parsed: true }) as unknown as Sim;
const succeeded = { transactionData: {}, id: "1", latestLedger: 1, _parsed: true } as unknown as Sim;

const errorEvent = (topic: xdr.ScVal) =>
  ({ event: { body: { v0: { topics: [xdr.ScVal.scvSymbol("error"), topic] } } } }) as unknown as xdr.DiagnosticEvent;

describe("Rejection evidence helpers", () => {
  it("returns the code and name of the expected contract error", () => {
    expect(expectSimulatedError(failed("HostError: Error(Contract, #11)\n\nlog"), 11)).toEqual({
      code: 11,
      name: "AllowanceExceeded",
      raw: "HostError: Error(Contract, #11)",
    });
  });

  it("refuses a different contract error, a host error and a successful simulation", () => {
    expect(() => expectSimulatedError(failed("HostError: Error(Contract, #10)"), 9)).toThrow(/#10/);
    expect(() => expectSimulatedError(failed("HostError: Error(Storage, ExceededLimit)"), 9)).toThrow(/Storage/);
    expect(() => expectSimulatedError(succeeded, 9)).toThrow(/did not fail/);
    expect(() => expectSimulatedError(undefined, 9)).toThrow(/did not fail/);
  });

  it("collects only contract codes from diagnostic events", () => {
    const contract = xdr.ScVal.scvError(xdr.ScError.sceContract(11));
    const budget = xdr.ScVal.scvError(xdr.ScError.sceBudget("scecExceededLimit" as never));
    expect(diagnosticContractCodes([errorEvent(contract), errorEvent(contract), errorEvent(budget)])).toEqual([11]);
  });

  it("recorded evidence holds only FAILED transactions with the declared error and unchanged state", () => {
    const read = (dir: string) => readFileSync(`${dir}/rejection-evidence.json`, "utf8");
    const raw = read("deployments/testnet");
    expect(read("apps/web/public/deployments")).toBe(raw);
    const cases = Object.entries<Record<string, any>>(JSON.parse(raw).cases);
    expect(cases.map(([name, c]) => [name, c.onChain.error.code])).toEqual([
      ["corruptedProof", 5],
      ["nonCanonicalNullifier", 6],
      ["stolenProof", 5],
      ["stolenPassport", 23],
      ["replayedProof", 10],
      ["sharedAllowanceExceeded", 11],
      ["staleProofAfterPolicyUpgrade", 9],
    ]);
    for (const [, c] of cases) {
      expect(c.onChain.status).toBe("FAILED");
      expect(c.onChain.error).toEqual({ code: c.simulation.code, name: c.simulation.name });
      expect(c.expectedError).toBe(c.onChain.error.name);
      expect(c.stateUnchanged).toBe(true);
      expect(c.onChain.txHash).toMatch(/^[0-9a-f]{64}$/);
    }
  });
});
