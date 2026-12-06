import { Keypair } from "@stellar/stellar-sdk";
import { describe, expect, it, vi } from "vitest";
import {
  LOAN_ACTIVE,
  LOAN_LIQUIDATING,
  MARKETS,
  SIMULATION_SOURCE_PUBLIC_KEY,
  TTL_CONTRACTS,
  parseKeeperArgs,
  redactSecrets,
  runKeeperLoop,
  runKeeperPass,
  type KeeperConfig,
  type KeeperDeps,
  type KeeperHealth,
  type KeeperLoan,
  type KeeperManifest,
  type KeeperMarketClient,
  type KeeperResultWrapper,
  type KeeperTxLike,
} from "../../scripts/keeper-v3.js";

const TEST_PASSPHRASE = "Test SDF Network ; September 2015";
const MOCK_EPHEMERAL_BUYER = Keypair.random();

function ok<T>(value: T): KeeperResultWrapper<T> {
  return {
    isOk: () => true,
    unwrap: () => value,
    unwrapErr: () => {
      throw new Error("unwrapErr on Ok");
    },
  };
}

function err<T>(message: string): KeeperResultWrapper<T> {
  return {
    isOk: () => false,
    unwrap: () => {
      throw new Error(message);
    },
    unwrapErr: () => ({ message }),
  };
}

function defaultManifest(overrides?: Partial<KeeperManifest>): KeeperManifest {
  const contracts: Record<string, { contractId: string }> = {};
  for (const k of TTL_CONTRACTS) {
    contracts[k] = { contractId: `C_${k.toUpperCase()}` };
  }
  return {
    rpcUrl: "https://soroban-testnet.stellar.org",
    networkPassphrase: TEST_PASSPHRASE,
    contracts,
    ...overrides,
  };
}

function baseConfig(overrides?: Partial<KeeperConfig>): KeeperConfig {
  return {
    ...parseKeeperArgs(["node", "keeper-v3.ts"]),
    retryDelayMs: 0,
    rpcTimeoutMs: 500,
    ...overrides,
  };
}

interface MockLoanEntry {
  loan: KeeperLoan;
  health?: KeeperResultWrapper<KeeperHealth>;
}

function buildHarness(opts?: {
  manifest?: KeeperManifest;
  livePassphrase?: string;
  nowSec?: bigint;
  loansByMarket?: Record<string, MockLoanEntry[]>;
  nextIdOffset?: bigint;
  tokenBalance?: bigint | ((tokenId: string) => bigint);
  txHook?: (action: string, loanId?: bigint) => Partial<KeeperTxLike>;
}) {
  const secretCalls: string[] = [];
  const sentActions: string[] = [];
  const logs: string[] = [];
  const warns: string[] = [];

  const loans = opts?.loansByMarket ?? {};
  const balances = opts?.tokenBalance ?? 10_000_000_000n;

  const makeTx = (action: string, loanId?: bigint, recovered = 1_000_000n): KeeperTxLike<any> => {
    const custom = opts?.txHook?.(action, loanId);
    const defaultTx: KeeperTxLike<any> = {
      simulation: custom?.simulation ?? undefined,
      result: custom?.result ?? ok({ recovered }),
      signAndSend:
        custom?.signAndSend ??
        (async () => {
          sentActions.push(loanId !== undefined ? `${action}#${loanId}` : action);
          return {
            sendTransactionResponse: { hash: `tx_${action}_${loanId ?? "ttl"}`, status: "PENDING" },
            getTransactionResponse: { status: "SUCCESS" },
          };
        }),
    };
    return defaultTx;
  };

  const deps: KeeperDeps = {
    loadManifest: () => opts?.manifest ?? defaultManifest(),
    getNetworkPassphrase: async () => opts?.livePassphrase ?? TEST_PASSPHRASE,
    readKeeperSecret: (alias) => {
      secretCalls.push(alias);
      return MOCK_EPHEMERAL_BUYER.secret();
    },
    makeMarketClient: (contractId) => {
      const marketKey = Object.entries((opts?.manifest ?? defaultManifest()).contracts).find(
        ([, v]) => v.contractId === contractId
      )?.[0]!;
      const entries = loans[marketKey] ?? [];
      const client: KeeperMarketClient = {
        next_loan_id: async () => ({
          result: (opts?.nextIdOffset ?? 0n) + BigInt(entries.length) + 1n,
        }),
        get_config: async () => ({
          result: ok({ debt: `DEBT_${marketKey}`, cure_seconds: 1800n }),
        }),
        get_loan: async ({ loan_id }) => {
          const found = entries.find((e) => e.loan.id === loan_id);
          return { result: found ? ok(found.loan) : err("missing") };
        },
        health: async ({ loan_id }) => {
          const found = entries.find((e) => e.loan.id === loan_id);
          return {
            result:
              found?.health ??
              ok({
                liquidatable: false,
                health_bps: 15000n,
              }),
          };
        },
        start_liquidation: async ({ loan_id }) => makeTx(`${marketKey}:start`, loan_id),
        cancel_liquidation: async ({ loan_id }) => makeTx(`${marketKey}:cancel`, loan_id),
        settle_liquidation: async ({ loan_id }) => makeTx(`${marketKey}:settle`, loan_id, 5_000_000n),
        extend_ttl: async () => makeTx(`${marketKey}:extend_ttl`),
      };
      return client;
    },
    makeTtlClient: (key) => ({
      extend_ttl: async () => makeTx(`${key}:extend_ttl`),
    }),
    getTokenBalance: async (tokenId) =>
      typeof balances === "function" ? balances(tokenId) : balances,
    nowSec: () => opts?.nowSec ?? 1_800_000_000n,
    sleep: async () => {},
    log: (m) => logs.push(m),
    warn: (m) => warns.push(m),
  };

  return { deps, secretCalls, sentActions, logs, warns };
}

describe("H12 keeper-v3 operational reliability & safety", () => {
  it("dry-run never reads secret key and never submits transactions", async () => {
    const h = buildHarness({
      loansByMarket: {
        marketV3Usdc: [
          {
            loan: {
              id: 1n,
              state: LOAN_ACTIVE,
              due_at: 1_800_000_999n,
              liquidation_started_at: 0n,
              principal: 1_000_000n,
              interest: 50_000n,
              locked_xlm: 2_000_000n,
            },
            health: ok({ liquidatable: true, health_bps: 11_000n }),
          },
        ],
      },
    });
    expect(SIMULATION_SOURCE_PUBLIC_KEY).toMatch(/^G/);
    const summary = await runKeeperPass(baseConfig({ execute: false, settle: true }), h.deps);
    expect(h.secretCalls).toHaveLength(0);
    expect(h.sentActions).toHaveLength(0);
    expect(summary.dryRun).toBe(true);
    expect(summary.scanned).toBe(1);
    expect(summary.started).toBe(0);
    expect(summary.ttl).toBe(0);
  });

  it("rejects wrong network passphrase and insecure non-local rpcUrl", async () => {
    const hBadNet = buildHarness({
      livePassphrase: "Public Global Stellar Network ; September 2015",
    });
    await expect(runKeeperPass(baseConfig(), hBadNet.deps)).rejects.toThrow(/Refusing to run/);

    const hBadUrl = buildHarness({
      manifest: defaultManifest({ rpcUrl: "http://example.com/rpc" }),
    });
    await expect(runKeeperPass(baseConfig(), hBadUrl.deps)).rejects.toThrow(/rpcUrl/);
  });

  it("starts overdue loans even when oracle health() fails, skips healthy loans", async () => {
    const now = 1_800_000_500n;
    const h = buildHarness({
      nowSec: now,
      loansByMarket: {
        marketV3Usdc: [
          // Healthy loan -> excluded
          {
            loan: {
              id: 1n,
              state: LOAN_ACTIVE,
              due_at: now + 5000n,
              liquidation_started_at: 0n,
              principal: 1_000n,
              interest: 10n,
              locked_xlm: 2_000n,
            },
            health: ok({ liquidatable: false, health_bps: 15_000n }),
          },
          // Overdue loan with broken/stale oracle (#59) -> MUST still trigger start_liquidation!
          {
            loan: {
              id: 2n,
              state: LOAN_ACTIVE,
              due_at: now - 10n,
              liquidation_started_at: 0n,
              principal: 1_000n,
              interest: 10n,
              locked_xlm: 2_000n,
            },
            health: err("Error(Contract, #59)"),
          },
          // Non-overdue loan with broken oracle -> skipped safely with oracleErrors incremented
          {
            loan: {
              id: 3n,
              state: LOAN_ACTIVE,
              due_at: now + 500n,
              liquidation_started_at: 0n,
              principal: 1_000n,
              interest: 10n,
              locked_xlm: 2_000n,
            },
            health: err("Error(Contract, #59)"),
          },
        ],
      },
    });

    const summary = await runKeeperPass(baseConfig({ execute: true }), h.deps);
    expect(summary.scanned).toBe(3);
    expect(summary.started).toBe(1);
    expect(summary.oracleErrors).toBe(1);
    expect(h.sentActions).toContain("marketV3Usdc:start#2");
    expect(h.sentActions).not.toContain("marketV3Usdc:start#1");
    expect(h.sentActions).not.toContain("marketV3Usdc:start#3");
    expect(summary.ttl).toBe(TTL_CONTRACTS.length);
  });

  it("respects cure window and executes cancel or settle when eligible", async () => {
    const now = 1_800_001_000n;
    const h = buildHarness({
      nowSec: now,
      loansByMarket: {
        marketV3Usdc: [
          // Still in cure window (< 1800s) and underwater -> wait
          {
            loan: {
              id: 1n,
              state: LOAN_LIQUIDATING,
              due_at: now + 5000n,
              liquidation_started_at: now - 600n,
              principal: 1_000_000n,
              interest: 10_000n,
              locked_xlm: 5_000_000n,
            },
            health: ok({ liquidatable: true, health_bps: 10_000n }),
          },
          // Price recovered -> cancel_liquidation
          {
            loan: {
              id: 2n,
              state: LOAN_LIQUIDATING,
              due_at: now + 5000n,
              liquidation_started_at: now - 600n,
              principal: 1_000_000n,
              interest: 10_000n,
              locked_xlm: 5_000_000n,
            },
            health: ok({ liquidatable: false, health_bps: 13_000n }),
          },
          // Cure elapsed + still underwater -> settle_liquidation
          {
            loan: {
              id: 3n,
              state: LOAN_LIQUIDATING,
              due_at: now + 5000n,
              liquidation_started_at: now - 2000n,
              principal: 1_000_000n,
              interest: 10_000n,
              locked_xlm: 5_000_000n,
            },
            health: ok({ liquidatable: true, health_bps: 10_000n }),
          },
        ],
      },
    });

    const summary = await runKeeperPass(baseConfig({ execute: true, settle: true }), h.deps);
    expect(summary.cancelled).toBe(1);
    expect(summary.settled).toBe(1);
    expect(h.sentActions).toContain("marketV3Usdc:cancel#2");
    expect(h.sentActions).toContain("marketV3Usdc:settle#3");
    expect(h.sentActions).not.toContain("marketV3Usdc:settle#1");
  });

  it("blocks settlement when keeper debt-token balance is zero or insufficient, and respects maxSettleSpend", async () => {
    const now = 1_800_001_000n;
    const dueLoan = (id: bigint): MockLoanEntry => ({
      loan: {
        id,
        state: LOAN_LIQUIDATING,
        due_at: now - 10n,
        liquidation_started_at: now - 100n,
        principal: 10_000_000n,
        interest: 100_000n,
        locked_xlm: 5_000_000n,
      },
    });

    // Zero debt balance -> no settle tx submitted
    const hZero = buildHarness({
      nowSec: now,
      tokenBalance: 0n,
      loansByMarket: { marketV3Usdc: [dueLoan(1n)] },
    });
    const sZero = await runKeeperPass(baseConfig({ execute: true, settle: true }), hZero.deps);
    expect(sZero.settled).toBe(0);
    expect(sZero.insufficientBalance).toBe(1);
    expect(hZero.sentActions).not.toContain("marketV3Usdc:settle#1");

    // Partial balance / spend cap: two eligible settlements cost 5_000_000 each -> maxSettleSpend=6_000_000 allows only #1
    const hCap = buildHarness({
      nowSec: now,
      tokenBalance: 100_000_000n,
      loansByMarket: { marketV3Usdc: [dueLoan(1n), dueLoan(2n)] },
    });
    const sCap = await runKeeperPass(
      baseConfig({ execute: true, settle: true, maxSettleSpend: 6_000_000n }),
      hCap.deps
    );
    expect(sCap.settled).toBe(1);
    expect(hCap.sentActions).toContain("marketV3Usdc:settle#1");
    expect(hCap.sentActions).not.toContain("marketV3Usdc:settle#2");
  });

  it("caps scan window (--max-loans) and total work per tick (--max-actions)", async () => {
    const now = 1_800_001_000n;
    const entries: MockLoanEntry[] = [1n, 2n, 3n, 4n, 5n].map((id) => ({
      loan: {
        id,
        state: LOAN_ACTIVE,
        due_at: now - 10n,
        liquidation_started_at: 0n,
        principal: 100n,
        interest: 10n,
        locked_xlm: 100n,
      },
    }));
    const h = buildHarness({
      nowSec: now,
      loansByMarket: { marketV3Usdc: entries },
    });
    // maxLoans=3 scans IDs 3, 4, 5 only; maxActions=2 submits only first 2 actions total
    const summary = await runKeeperPass(
      baseConfig({ execute: true, maxLoansPerMarket: 3, maxActions: 2 }),
      h.deps
    );
    expect(summary.scanned).toBe(3);
    expect(summary.started).toBe(2);
    expect(summary.hitActionCap).toBe(true);
    expect(h.sentActions).toEqual(["marketV3Usdc:start#3", "marketV3Usdc:start#4"]);
  });

  it("skips simulation failures without signing, retries transient RPC errors ONLY if ledger state unconfirmed (reconciles no double-spend)", async () => {
    const now = 1_800_001_000n;
    let loan2State = LOAN_ACTIVE;
    let sendCalls = 0;

    const h = buildHarness({
      nowSec: now,
      loansByMarket: {
        marketV3Usdc: [
          {
            loan: {
              id: 1n,
              state: LOAN_ACTIVE,
              due_at: now - 10n,
              liquidation_started_at: 0n,
              principal: 100n,
              interest: 10n,
              locked_xlm: 100n,
            },
          },
          {
            loan: {
              get id() {
                return 2n;
              },
              get state() {
                return loan2State;
              },
              due_at: now - 10n,
              liquidation_started_at: 0n,
              principal: 100n,
              interest: 10n,
              locked_xlm: 100n,
            },
          },
          {
            loan: {
              id: 3n,
              state: LOAN_LIQUIDATING,
              due_at: now - 10n,
              liquidation_started_at: now - 100n,
              principal: 100n,
              interest: 10n,
              locked_xlm: 100n,
            },
          },
        ],
      },
      txHook: (action, loanId) => {
        if (action === "marketV3Usdc:start" && loanId === 1n) {
          return { simulation: { error: "Error(Contract, #54)" } };
        }
        if (action === "marketV3Usdc:start" && loanId === 2n) {
          return {
            signAndSend: async () => {
              sendCalls++;
              // First submission actually succeeded on-chain despite RPC socket timeout!
              loan2State = LOAN_LIQUIDATING;
              throw new Error(`RPC timeout with secret ${MOCK_EPHEMERAL_BUYER.secret()}`);
            },
          };
        }
        if (action === "marketV3Usdc:settle" && loanId === 3n) {
          return {
            signAndSend: async () => ({
              sendTransactionResponse: { hash: "tx_fail", status: "PENDING" },
              getTransactionResponse: { status: "FAILED" },
            }),
          };
        }
        return {};
      },
    });

    const summary = await runKeeperPass(
      baseConfig({ execute: true, settle: true, maxRetries: 2 }),
      h.deps
    );
    expect(summary.simRefused).toBe(1);
    expect(sendCalls).toBe(1); // Reconciled before retry -> did NOT re-submit!
    expect(summary.reconciled).toBe(1);
    expect(summary.failed).toBe(1);
    expect(summary.lastSuccessfulScanIso).toBeNull();
    // TTL renewals still executed cleanly despite individual loan failures
    expect(summary.ttl).toBe(TTL_CONTRACTS.length);
    // Secret seed MUST be redacted from all logs/warnings!
    expect(h.warns.join("\n")).not.toContain(MOCK_EPHEMERAL_BUYER.secret());
    expect(h.warns.join("\n")).toContain("[REDACTED_SECRET]");
  });

  it("survives transient pass failures in interval mode and stops cleanly on AbortSignal", async () => {
    let ticks = 0;
    const controller = new AbortController();
    const h = buildHarness();
    const deps: KeeperDeps = {
      ...h.deps,
      getNetworkPassphrase: async () => {
        ticks++;
        if (ticks === 1) throw new Error("temporary RPC outage");
        controller.abort();
        return TEST_PASSPHRASE;
      },
    };
    const last = await runKeeperLoop(baseConfig({ intervalSec: 1 }), deps, controller.signal);
    expect(ticks).toBe(2);
    expect(last?.dryRun).toBe(true);
    expect(last?.lastSuccessfulScanIso).not.toBeNull();
    expect(MARKETS.length).toBe(4);
    expect(redactSecrets(`leak ${MOCK_EPHEMERAL_BUYER.secret()}`)).toBe("leak [REDACTED_SECRET]");
  });
});
