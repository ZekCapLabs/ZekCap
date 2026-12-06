// Liquidation and TTL keeper for the V3 markets (spec section 12). Testnet only.
//
//   npx tsx scripts/keeper-v3.ts                 dry run: reads loans, simulates each action (no secret access)
//   npx tsx scripts/keeper-v3.ts --execute       submits start/cancel liquidation and TTL bumps
//   npx tsx scripts/keeper-v3.ts --execute --settle
//                                                also buys due lots with the keeper's debt tokens
//   --interval 300                               repeat every N seconds instead of one pass
//   --keeper zekcap-buyer                        Stellar CLI identity used only when --execute is set
//   --max-actions 25                             cap total tx submissions per pass
//   --max-loans 500                              cap recent loan IDs scanned per market
//   --max-settle-spend 0                         optional debt-token spend cap per pass (0 = unlimited)
//   --rpc-timeout-ms 15000                       per-RPC timeout in milliseconds
//   --max-retries 2                              bounded retry count after on-chain reconciliation
//
// Every action is permissionless on-chain; the keeper holds no special role.

import { execFileSync } from "child_process";
import { readFileSync } from "fs";
import { resolve } from "path";
import { pathToFileURL } from "url";
import {
  Account,
  BASE_FEE,
  Contract,
  Keypair,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
} from "@stellar/stellar-sdk";
import { basicNodeSigner } from "@stellar/stellar-sdk/contract";
import { Client as ControllerClient } from "../sdk/bindings/creditControllerV3/src/index.js";
import { Client as MarketClient } from "../sdk/bindings/marketV3Usdc/src/index.js";
import { Client as VaultClient } from "../sdk/bindings/vaultUsdc/src/index.js";

export const MARKETS = ["marketV3Usdc", "marketV3Eurc", "marketV3Usdt0", "marketV3Eth"] as const;
export const TTL_CONTRACTS = [
  "assetRegistry",
  "oracleRouter",
  "tierPolicyRegistry",
  "zkVerifierV3",
  "creditControllerV3",
  "vaultUsdc",
  "vaultEurc",
  "vaultUsdt0",
  "vaultEth",
  ...MARKETS,
] as const;

export const SIMULATION_SOURCE_PUBLIC_KEY =
  "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
const TESTNET_PASSPHRASE = "Test SDF Network ; September 2015";

// LoanState: 0 Active, 1 Liquidating, 2 Repaid, 3 Defaulted, 4 Liquidated.
export const LOAN_ACTIVE = 0;
export const LOAN_LIQUIDATING = 1;

export interface KeeperConfig {
  execute: boolean;
  settle: boolean;
  intervalSec: number;
  keeperAlias: string;
  manifestPath: string;
  maxActions: number;
  maxLoansPerMarket: number;
  maxSettleSpend: bigint;
  rpcTimeoutMs: number;
  maxRetries: number;
  retryDelayMs: number;
}

export interface KeeperSummary {
  scanned: number;
  started: number;
  cancelled: number;
  settled: number;
  ttl: number;
  skipped: number;
  simRefused: number;
  oracleErrors: number;
  insufficientBalance: number;
  reconciled: number;
  failed: number;
  hitActionCap: boolean;
  dryRun: boolean;
  lastSuccessfulScanIso: string | null;
}

export interface KeeperResultWrapper<T, E = { message?: string }> {
  isOk(): boolean;
  unwrap(): T;
  unwrapErr(): E;
}

export interface KeeperLoan {
  id: bigint;
  state: number;
  due_at: bigint;
  liquidation_started_at: bigint;
  principal: bigint;
  interest: bigint;
  locked_xlm: bigint;
  recovered?: bigint;
}

export interface KeeperHealth {
  liquidatable: boolean;
  health_bps: bigint;
  overdue?: boolean;
}

export interface KeeperMarketConfig {
  debt: string;
  cure_seconds: bigint;
}

export interface KeeperTxLike<T = unknown> {
  simulation?: unknown;
  result?: T;
  signAndSend: (opts?: { force?: boolean }) => Promise<{
    sendTransactionResponse?: { hash?: string; status?: string };
    getTransactionResponse?: { status?: string; returnValue?: unknown };
  }>;
}

export interface KeeperMarketClient {
  next_loan_id(): Promise<{ result: bigint }>;
  get_config(): Promise<{ result: KeeperResultWrapper<KeeperMarketConfig> }>;
  get_loan(args: { loan_id: bigint }): Promise<{ result: KeeperResultWrapper<KeeperLoan> }>;
  health(args: { loan_id: bigint }): Promise<{ result: KeeperResultWrapper<KeeperHealth> }>;
  start_liquidation(args: {
    loan_id: bigint;
  }): Promise<KeeperTxLike<KeeperResultWrapper<KeeperLoan>>>;
  cancel_liquidation(args: {
    loan_id: bigint;
  }): Promise<KeeperTxLike<KeeperResultWrapper<KeeperLoan>>>;
  settle_liquidation(args: {
    buyer: string;
    loan_id: bigint;
    max_payment: bigint;
    min_xlm: bigint;
  }): Promise<KeeperTxLike<KeeperResultWrapper<KeeperLoan>>>;
  extend_ttl(): Promise<KeeperTxLike>;
}

export interface KeeperTtlClient {
  extend_ttl(): Promise<KeeperTxLike>;
}

export interface KeeperManifest {
  rpcUrl: string;
  networkPassphrase: string;
  contracts: Record<string, { contractId: string }>;
}

export interface KeeperDeps {
  loadManifest(path: string): KeeperManifest;
  getNetworkPassphrase(rpcUrl: string, timeoutMs: number): Promise<string>;
  readKeeperSecret(alias: string): string;
  makeMarketClient(contractId: string, signerPublicKey: string, signerSecret: string | null, manifest: KeeperManifest, passphrase: string): KeeperMarketClient;
  makeTtlClient(key: string, contractId: string, signerPublicKey: string, signerSecret: string | null, manifest: KeeperManifest, passphrase: string): KeeperTtlClient;
  getTokenBalance(tokenId: string, owner: string, manifest: KeeperManifest, timeoutMs: number): Promise<bigint>;
  nowSec(): bigint;
  sleep(ms: number): Promise<void>;
  log(msg: string): void;
  warn(msg: string): void;
}

export function redactSecrets(input: unknown): string {
  const raw =
    input instanceof Error
      ? `${input.name}: ${input.message}`
      : typeof input === "string"
        ? input
        : (() => {
            try {
              return JSON.stringify(input);
            } catch {
              return String(input);
            }
          })();
  return raw
    .replace(/\bS[A-Z2-7]{55}\b/g, "[REDACTED_SECRET]")
    .replace(/\b[0-9a-fA-F]{64}\b/g, "[REDACTED_HEX]");
}

function readNumArg(argv: string[], name: string, fallback: number): number {
  const i = argv.indexOf(name);
  if (i <= 0 || i + 1 >= argv.length) return fallback;
  const n = Number(argv[i + 1]);
  if (!Number.isFinite(n) || n < 0) {
    throw new Error(`Invalid numeric argument for ${name}: ${argv[i + 1]}`);
  }
  return n;
}

function readStrArg(argv: string[], name: string, fallback: string): string {
  const i = argv.indexOf(name);
  return i > 0 && i + 1 < argv.length ? argv[i + 1] : fallback;
}

function readBigIntArg(argv: string[], name: string, fallback: bigint): bigint {
  const i = argv.indexOf(name);
  if (i <= 0 || i + 1 >= argv.length) return fallback;
  const v = BigInt(argv[i + 1]);
  if (v < 0n) {
    throw new Error(`Invalid bigint argument for ${name}: ${argv[i + 1]}`);
  }
  return v;
}

export function parseKeeperArgs(argv: string[] = process.argv): KeeperConfig {
  const maxActions = Math.max(1, Math.floor(readNumArg(argv, "--max-actions", 25)));
  const maxLoansPerMarket = Math.max(1, Math.floor(readNumArg(argv, "--max-loans", 500)));
  const rpcTimeoutMs = Math.max(100, Math.floor(readNumArg(argv, "--rpc-timeout-ms", 15_000)));
  const maxRetries = Math.max(0, Math.floor(readNumArg(argv, "--max-retries", 2)));
  const retryDelayMs = Math.max(0, Math.floor(readNumArg(argv, "--retry-delay-ms", 500)));
  return {
    execute: argv.includes("--execute"),
    settle: argv.includes("--settle"),
    intervalSec: readNumArg(argv, "--interval", 0),
    keeperAlias: readStrArg(argv, "--keeper", "zekcap-buyer"),
    manifestPath: readStrArg(argv, "--manifest", "deployments/testnet/manifest.json"),
    maxActions,
    maxLoansPerMarket,
    maxSettleSpend: readBigIntArg(argv, "--max-settle-spend", 0n),
    rpcTimeoutMs,
    maxRetries,
    retryDelayMs,
  };
}

export function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  return new Promise<T>((resolvePromise, rejectPromise) => {
    const timer = setTimeout(() => {
      rejectPromise(new Error(`RPC timeout after ${timeoutMs}ms (${label})`));
    }, timeoutMs);
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolvePromise(v);
      },
      (err) => {
        clearTimeout(timer);
        rejectPromise(err);
      }
    );
  });
}

const simError = (tx: { simulation?: unknown }): string =>
  tx.simulation && typeof tx.simulation === "object" && "error" in tx.simulation
    ? String((tx.simulation as { error: unknown }).error)
    : "";

const errCode = (e: string): string => e.match(/#(\d+)/)?.[0] ?? e.slice(0, 80);

function validateManifestConfig(manifest: KeeperManifest): void {
  if (
    !manifest.networkPassphrase ||
    manifest.networkPassphrase !== TESTNET_PASSPHRASE ||
    !manifest.networkPassphrase.startsWith("Test SDF Network")
  ) {
    throw new Error(`Refusing manifest network "${manifest.networkPassphrase}"`);
  }
  const url = manifest.rpcUrl ?? "";
  if (
    !url.startsWith("https://") &&
    !url.startsWith("http://127.0.0.1") &&
    !url.startsWith("http://localhost")
  ) {
    throw new Error(`Refusing insecure or invalid rpcUrl "${url}"`);
  }
}

function simulatedSettleCost(tx: KeeperTxLike<KeeperResultWrapper<KeeperLoan>>): bigint | null {
  try {
    if (tx.result && tx.result.isOk()) {
      const loan = tx.result.unwrap();
      if (typeof loan.recovered === "bigint" && loan.recovered > 0n) {
        return loan.recovered;
      }
    }
  } catch {
    // Keep null when simulation result is absent.
  }
  return null;
}

export function createDefaultDeps(): KeeperDeps {
  return {
    loadManifest(path) {
      return JSON.parse(readFileSync(resolve(path), "utf8")) as KeeperManifest;
    },
    async getNetworkPassphrase(rpcUrl, timeoutMs) {
      const server = new rpc.Server(rpcUrl);
      const net = await withTimeout(server.getNetwork(), timeoutMs, "getNetwork");
      return net.passphrase;
    },
    readKeeperSecret(alias) {
      return execFileSync("stellar", ["keys", "secret", alias], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      }).trim();
    },
    makeMarketClient(contractId, signerPublicKey, signerSecret, manifest, passphrase) {
      const kp = signerSecret ? Keypair.fromSecret(signerSecret) : null;
      return new MarketClient({
        rpcUrl: manifest.rpcUrl,
        networkPassphrase: passphrase,
        contractId,
        publicKey: signerPublicKey,
        signTransaction: kp
          ? basicNodeSigner(kp, passphrase).signTransaction
          : async (xdr: string) => ({ signedTxXdr: xdr, signerAddress: signerPublicKey }),
      }) as unknown as KeeperMarketClient;
    },
    makeTtlClient(key, contractId, signerPublicKey, signerSecret, manifest, passphrase) {
      const kp = signerSecret ? Keypair.fromSecret(signerSecret) : null;
      const base = {
        rpcUrl: manifest.rpcUrl,
        networkPassphrase: passphrase,
        contractId,
        publicKey: signerPublicKey,
        signTransaction: kp
          ? basicNodeSigner(kp, passphrase).signTransaction
          : async (xdr: string) => ({ signedTxXdr: xdr, signerAddress: signerPublicKey }),
      };
      if (key.startsWith("vault")) return new VaultClient(base) as unknown as KeeperTtlClient;
      if (key.startsWith("market")) return new MarketClient(base) as unknown as KeeperTtlClient;
      if (key === "creditControllerV3") return new ControllerClient(base) as unknown as KeeperTtlClient;
      return new VaultClient(base) as unknown as KeeperTtlClient;
    },
    async getTokenBalance(tokenId, owner, manifest, timeoutMs) {
      const server = new rpc.Server(manifest.rpcUrl);
      const contract = new Contract(tokenId);
      const source = new Account(owner, "0");
      const tx = new TransactionBuilder(source, {
        fee: BASE_FEE,
        networkPassphrase: manifest.networkPassphrase,
      })
        .addOperation(contract.call("balance", nativeToScVal(owner, { type: "address" })))
        .setTimeout(Math.max(10, Math.ceil(timeoutMs / 1000)))
        .build();
      const sim = await withTimeout(server.simulateTransaction(tx), timeoutMs, "token.balance");
      if (rpc.Api.isSimulationSuccess(sim) && sim.result) {
        return BigInt(scValToNative(sim.result.retval));
      }
      return 0n;
    },
    nowSec() {
      return BigInt(Math.floor(Date.now() / 1000));
    },
    sleep(ms) {
      return new Promise((r) => setTimeout(r, ms));
    },
    log(msg) {
      console.log(redactSecrets(msg));
    },
    warn(msg) {
      console.warn(redactSecrets(msg));
    },
  };
}

export async function runKeeperPass(
  config: KeeperConfig,
  deps: KeeperDeps = createDefaultDeps()
): Promise<KeeperSummary> {
  const manifest = deps.loadManifest(config.manifestPath);
  validateManifestConfig(manifest);

  const livePassphrase = await deps.getNetworkPassphrase(manifest.rpcUrl, config.rpcTimeoutMs);
  if (
    livePassphrase !== manifest.networkPassphrase ||
    livePassphrase !== TESTNET_PASSPHRASE ||
    !livePassphrase.startsWith("Test SDF Network")
  ) {
    throw new Error(`Refusing to run on "${livePassphrase}"`);
  }

  // Only read secret material when --execute is active; dry-run uses a synthetic read-only source address.
  let signerSecret: string | null = null;
  let publicKey = SIMULATION_SOURCE_PUBLIC_KEY;
  if (config.execute) {
    signerSecret = deps.readKeeperSecret(config.keeperAlias);
    publicKey = Keypair.fromSecret(signerSecret).publicKey();
  }

  const contractId = (k: string): string => {
    const entry = manifest.contracts[k];
    if (!entry?.contractId) throw new Error(`Missing contractId for ${k} in manifest`);
    return entry.contractId;
  };

  const now = deps.nowSec();
  const summary: KeeperSummary = {
    scanned: 0,
    started: 0,
    cancelled: 0,
    settled: 0,
    ttl: 0,
    skipped: 0,
    simRefused: 0,
    oracleErrors: 0,
    insufficientBalance: 0,
    reconciled: 0,
    failed: 0,
    hitActionCap: false,
    dryRun: !config.execute,
    lastSuccessfulScanIso: null,
  };

  const seenActions = new Set<string>();
  const balanceCache = new Map<string, bigint>();
  let actionsRemaining = config.maxActions;
  let spendUsed = 0n;

  const submitAction = async <T>(
    actionKey: string,
    label: string,
    buildTx: () => Promise<KeeperTxLike<T>>,
    isAlreadyDone?: () => Promise<boolean>
  ): Promise<boolean> => {
    if (seenActions.has(actionKey)) {
      summary.skipped++;
      return false;
    }
    if (actionsRemaining <= 0) {
      summary.hitActionCap = true;
      summary.skipped++;
      return false;
    }
    const tx = await withTimeout(buildTx(), config.rpcTimeoutMs, label);
    const err = simError(tx);
    if (err) {
      summary.simRefused++;
      deps.log(`[keeper] ${label}: refused in simulation ${errCode(err)}`);
      return false;
    }
    if (!config.execute) {
      seenActions.add(actionKey);
      actionsRemaining -= 1;
      deps.log(`[keeper] ${label}: would submit (dry run)`);
      return false;
    }

    seenActions.add(actionKey);
    actionsRemaining -= 1;

    for (let attempt = 0; attempt <= config.maxRetries; attempt++) {
      if (attempt > 0) {
        if (isAlreadyDone && (await isAlreadyDone())) {
          summary.reconciled++;
          deps.log(`[keeper] ${label}: state already reconciled on-chain; skipping retry`);
          return false;
        }
        await deps.sleep(config.retryDelayMs * attempt);
      }
      try {
        const sent = await withTimeout(tx.signAndSend({ force: true }), config.rpcTimeoutMs, `${label}#send`);
        const finalStatus = sent.getTransactionResponse?.status;
        if (
          sent.sendTransactionResponse?.status === "ERROR" ||
          (finalStatus && finalStatus !== "SUCCESS")
        ) {
          summary.failed++;
          deps.warn(
            `[keeper] ${label}: transaction ended with status=${finalStatus ?? sent.sendTransactionResponse?.status}`
          );
          return false;
        }
        deps.log(`[keeper] ${label}: ${sent.sendTransactionResponse?.hash ?? "submitted"}`);
        return true;
      } catch (e) {
        if (attempt >= config.maxRetries) {
          // Final reconciliation check avoids counting an actually-included tx as an unhandled crash.
          if (isAlreadyDone) {
            try {
              if (await isAlreadyDone()) {
                summary.reconciled++;
                deps.log(`[keeper] ${label}: confirmed on-chain after send error`);
                return false;
              }
            } catch {
              // Ignore reconciliation error after final attempt.
            }
          }
          summary.failed++;
          deps.warn(`[keeper] ${label}: send failed after ${attempt + 1} attempt(s): ${redactSecrets(e)}`);
          return false;
        }
        deps.warn(`[keeper] ${label}: transient send error (attempt ${attempt + 1}): ${redactSecrets(e)}`);
      }
    }
    return false;
  };

  for (const key of MARKETS) {
    try {
      const market = deps.makeMarketClient(contractId(key), publicKey, signerSecret, manifest, livePassphrase);
      const next = (await withTimeout(market.next_loan_id(), config.rpcTimeoutMs, `${key}.next_loan_id`)).result;
      const cfgRes = (await withTimeout(market.get_config(), config.rpcTimeoutMs, `${key}.get_config`)).result;
      if (!cfgRes.isOk()) {
        summary.failed++;
        deps.warn(`[keeper] ${key}: failed to read config: ${cfgRes.unwrapErr().message ?? "error"}`);
        continue;
      }
      const cfg = cfgRes.unwrap();
      const maxLoans = BigInt(config.maxLoansPerMarket);
      const startId = next > maxLoans ? next - maxLoans : 1n;

      for (let i = startId; i < next; i++) {
        try {
          const r = (await withTimeout(market.get_loan({ loan_id: i }), config.rpcTimeoutMs, `${key}#${i}.get_loan`)).result;
          if (!r.isOk()) continue;
          const loan = r.unwrap();
          if (loan.state !== LOAN_ACTIVE && loan.state !== LOAN_LIQUIDATING) continue;
          summary.scanned++;

          const overdue = now > loan.due_at;

          if (loan.state === LOAN_ACTIVE) {
            if (overdue) {
              // On-chain overdue start_liquidation requires no oracle, so never block on oracle health errors.
              const ok = await submitAction(
                `${key}:${i}:start`,
                `${key}#${i} start_liquidation (overdue)`,
                () => market.start_liquidation({ loan_id: i }),
                async () => {
                  const latest = (await withTimeout(market.get_loan({ loan_id: i }), config.rpcTimeoutMs, `${key}#${i}.reconcile`)).result;
                  return latest.isOk() && latest.unwrap().state !== LOAN_ACTIVE;
                }
              );
              if (ok) summary.started++;
              continue;
            }

            const hr = (await withTimeout(market.health({ loan_id: i }), config.rpcTimeoutMs, `${key}#${i}.health`)).result;
            if (!hr.isOk()) {
              summary.oracleErrors++;
              summary.skipped++;
              deps.log(`[keeper] ${key}#${i}: health unavailable (${hr.unwrapErr().message ?? "oracle error"}), skipped`);
              continue;
            }
            const h = hr.unwrap();
            if (h.liquidatable) {
              const ok = await submitAction(
                `${key}:${i}:start`,
                `${key}#${i} start_liquidation (health ${h.health_bps} bps)`,
                () => market.start_liquidation({ loan_id: i }),
                async () => {
                  const latest = (await withTimeout(market.get_loan({ loan_id: i }), config.rpcTimeoutMs, `${key}#${i}.reconcile`)).result;
                  return latest.isOk() && latest.unwrap().state !== LOAN_ACTIVE;
                }
              );
              if (ok) summary.started++;
            }
            continue;
          }

          // LOAN_LIQUIDATING path:
          if (!overdue) {
            const hr = (await withTimeout(market.health({ loan_id: i }), config.rpcTimeoutMs, `${key}#${i}.health`)).result;
            if (!hr.isOk()) {
              summary.oracleErrors++;
              summary.skipped++;
              deps.log(`[keeper] ${key}#${i}: health unavailable during liquidation (${hr.unwrapErr().message ?? "oracle error"}), skipped`);
              continue;
            }
            const h = hr.unwrap();
            if (!h.liquidatable) {
              const ok = await submitAction(
                `${key}:${i}:cancel`,
                `${key}#${i} cancel_liquidation (health ${h.health_bps} bps)`,
                () => market.cancel_liquidation({ loan_id: i }),
                async () => {
                  const latest = (await withTimeout(market.get_loan({ loan_id: i }), config.rpcTimeoutMs, `${key}#${i}.reconcile`)).result;
                  return latest.isOk() && latest.unwrap().state !== LOAN_LIQUIDATING;
                }
              );
              if (ok) summary.cancelled++;
              continue;
            }
          }

          const ready = overdue || now >= loan.liquidation_started_at + cfg.cure_seconds;
          if (!ready) {
            deps.log(
              `[keeper] ${key}#${i}: in cure window until ${new Date(Number(loan.liquidation_started_at + cfg.cure_seconds) * 1000).toISOString()}`
            );
            continue;
          }
          if (!config.settle) {
            deps.log(`[keeper] ${key}#${i}: ready for sale; run with --execute --settle to buy the lot`);
            continue;
          }

          const maxPayment = (loan.principal + loan.interest) * 2n;
          let buyerBalance: bigint | null = null;
          if (config.execute) {
            if (!balanceCache.has(cfg.debt)) {
              balanceCache.set(
                cfg.debt,
                await deps.getTokenBalance(cfg.debt, publicKey, manifest, config.rpcTimeoutMs)
              );
            }
            buyerBalance = balanceCache.get(cfg.debt) ?? 0n;
            if (buyerBalance <= 0n) {
              summary.insufficientBalance++;
              summary.skipped++;
              deps.warn(`[keeper] ${key}#${i}: buyer debt-token balance is zero (${cfg.debt}); skipping settle`);
              continue;
            }
          }

          const buildSettle = async () => {
            const tx = await market.settle_liquidation({
              buyer: publicKey,
              loan_id: i,
              max_payment: maxPayment,
              min_xlm: loan.locked_xlm,
            });
            if (config.execute && !simError(tx)) {
              const estCost = simulatedSettleCost(tx);
              if (estCost !== null) {
                if (buyerBalance !== null && buyerBalance < estCost) {
                  summary.insufficientBalance++;
                  return {
                    ...tx,
                    simulation: { error: `Error(Keeper, InsufficientBalance: need ${estCost}, have ${buyerBalance})` },
                  };
                }
                if (config.maxSettleSpend > 0n && spendUsed + estCost > config.maxSettleSpend) {
                  return {
                    ...tx,
                    simulation: { error: `Error(Keeper, SpendCapExceeded: ${spendUsed + estCost} > ${config.maxSettleSpend})` },
                  };
                }
              }
            }
            return tx;
          };

          const txCostRef: { cost: bigint | null } = { cost: null };
          const ok = await submitAction(
            `${key}:${i}:settle`,
            `${key}#${i} settle_liquidation`,
            async () => {
              const tx = await buildSettle();
              txCostRef.cost = simulatedSettleCost(tx);
              return tx;
            },
            async () => {
              const latest = (await withTimeout(market.get_loan({ loan_id: i }), config.rpcTimeoutMs, `${key}#${i}.reconcile`)).result;
              return latest.isOk() && latest.unwrap().state !== LOAN_LIQUIDATING;
            }
          );
          if (ok) {
            summary.settled++;
            if (txCostRef.cost !== null) {
              spendUsed += txCostRef.cost;
              if (buyerBalance !== null) {
                balanceCache.set(cfg.debt, buyerBalance > txCostRef.cost ? buyerBalance - txCostRef.cost : 0n);
              }
            }
          }
        } catch (loanErr) {
          summary.failed++;
          deps.warn(`[keeper] ${key}#${i}: loan scan error: ${redactSecrets(loanErr)}`);
        }
      }
    } catch (marketErr) {
      summary.failed++;
      deps.warn(`[keeper] ${key}: market scan error: ${redactSecrets(marketErr)}`);
    }
  }

  for (const key of TTL_CONTRACTS) {
    try {
      const client = deps.makeTtlClient(key, contractId(key), publicKey, signerSecret, manifest, livePassphrase);
      const ok = await submitAction(`${key}:extend_ttl`, `${key} extend_ttl`, () => client.extend_ttl());
      if (ok) summary.ttl++;
    } catch (ttlErr) {
      summary.failed++;
      deps.warn(`[keeper] ${key}: TTL bump error: ${redactSecrets(ttlErr)}`);
    }
  }

  if (summary.failed === 0) {
    summary.lastSuccessfulScanIso = new Date(Number(now) * 1000).toISOString();
  }
  deps.log(
    `[keeper] ${new Date(Number(now) * 1000).toISOString()} ${JSON.stringify(summary)}${config.execute ? "" : " (dry run)"}`
  );
  return summary;
}

export async function runKeeperLoop(
  config: KeeperConfig,
  deps: KeeperDeps = createDefaultDeps(),
  stopSignal?: AbortSignal
): Promise<KeeperSummary | null> {
  let last: KeeperSummary | null = null;
  do {
    if (stopSignal?.aborted) break;
    try {
      last = await runKeeperPass(config, deps);
    } catch (e) {
      deps.warn(`[keeper] pass error (continuing if interval active): ${redactSecrets(e)}`);
      if (config.intervalSec <= 0) throw e;
    }
    if (config.intervalSec > 0 && !stopSignal?.aborted) {
      await Promise.race([
        deps.sleep(config.intervalSec * 1000),
        new Promise<void>((res) => {
          stopSignal?.addEventListener("abort", () => res(), { once: true });
        }),
      ]);
    }
  } while (config.intervalSec > 0 && !stopSignal?.aborted);
  return last;
}

const isEntrypoint =
  typeof process !== "undefined" &&
  Array.isArray(process.argv) &&
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isEntrypoint) {
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  const cfg = parseKeeperArgs(process.argv);
  runKeeperLoop(cfg, createDefaultDeps(), controller.signal)
    .then(() => process.exit(0))
    .catch((e) => {
      console.error(redactSecrets(e));
      process.exit(1);
    });
}
