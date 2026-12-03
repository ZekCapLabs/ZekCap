/**
 * XLM-collateral tUSDC markets (ADR 0004). Quotes, health and balances always come from the
 * contracts and Horizon; nothing here is authoritative on its own.
 */
import {
  Asset,
  BASE_FEE,
  Operation,
  TransactionBuilder,
  rpc as SorobanRpc,
} from "@stellar/stellar-sdk";
import { Client as XlmMarketClient } from "../../../sdk/bindings/xlmMarketO/src/index";
import type { DeploymentManifest } from "./manifest";
import { createRpcServer } from "./rpc";
import { makeGuardedWalletSigner } from "./wallet";

export { XlmLoanStatus, type XlmLoan, type XlmQuote, type Health } from "../../../sdk/bindings/xlmMarketO/src/types";

const HORIZON = "https://horizon-testnet.stellar.org";
export const UNIT = 10_000_000n;
/** Oracle prices carry 14 decimals (Reflector). */
export const PRICE_DECIMALS = 14;

export type TierKey = "Q" | "O";

export interface TierInfo {
  key: TierKey;
  name: string;
  contract: "xlmMarketQ" | "xlmMarketO";
  collateralPct: number;
  maintenancePct: number;
}

/** Live tiers of this slice. The higher tiers need repayment history (V3, not deployed). */
export const LIVE_TIERS: TierInfo[] = [
  { key: "Q", name: "Quartz", contract: "xlmMarketQ", collateralPct: 150, maintenancePct: 120 },
  { key: "O", name: "Onyx", contract: "xlmMarketO", collateralPct: 130, maintenancePct: 104 },
];

export const LOCKED_TIERS = [
  { name: "Sapphire", collateralPct: 100, rule: "More than $1,000 repaid on time across at least 10 loans" },
  { name: "Emerald", collateralPct: 90, rule: "More than $5,000 across at least 50 loans, no late payment ever" },
  { name: "Diamond", collateralPct: 70, rule: "More than $10,000 across at least 100 loans, no late payment ever" },
];

export interface TusdcInfo {
  assetCode: string;
  issuer: string;
  sacContractId: string;
  xlmSacContractId: string;
  oracle: { contractId: string; provider: string };
  offer: { pricePerTusdcXlm: number };
}

export async function loadTusdcInfo(): Promise<TusdcInfo | null> {
  try {
    const res = await fetch("/deployments/tusdc.json", { cache: "no-store" });
    return res.ok ? ((await res.json()) as TusdcInfo) : null;
  } catch {
    return null;
  }
}

export function xlmMarketClient(manifest: DeploymentManifest, tier: TierKey, signer?: string) {
  const info = LIVE_TIERS.find((t) => t.key === tier)!;
  return new XlmMarketClient({
    rpcUrl: manifest.rpcUrl,
    networkPassphrase: manifest.networkPassphrase,
    contractId: manifest.contracts[info.contract].contractId,
    publicKey: signer,
    signTransaction: signer ? makeGuardedWalletSigner(signer, manifest.networkPassphrase) : undefined,
  });
}

export function hasXlmMarkets(manifest: DeploymentManifest | null): boolean {
  return Boolean(manifest?.contracts.xlmMarketQ && manifest?.contracts.xlmMarketO);
}

export interface Balances {
  exists: boolean;
  xlm: bigint;
  tusdc: bigint | null; // null = no trustline
}

function toUnits(decimal: string): bigint {
  const [whole, frac = ""] = decimal.split(".");
  return BigInt(whole) * UNIT + BigInt((frac + "0000000").slice(0, 7));
}

export async function fetchBalances(address: string, tusdc: TusdcInfo): Promise<Balances> {
  const res = await fetch(`${HORIZON}/accounts/${address}`, { cache: "no-store" });
  if (res.status === 404) return { exists: false, xlm: 0n, tusdc: null };
  if (!res.ok) throw new Error(`Horizon account lookup failed (HTTP ${res.status}).`);
  const acct = (await res.json()) as {
    balances: { asset_type: string; asset_code?: string; asset_issuer?: string; balance: string }[];
  };
  const native = acct.balances.find((b) => b.asset_type === "native");
  const t = acct.balances.find((b) => b.asset_code === tusdc.assetCode && b.asset_issuer === tusdc.issuer);
  return { exists: true, xlm: native ? toUnits(native.balance) : 0n, tusdc: t ? toUnits(t.balance) : null };
}

/**
 * Adds the tUSDC trustline and, when `amount` is set, buys that much tUSDC with test XLM from the
 * Testnet order book in the same transaction. A strict-receive path payment either delivers the
 * exact amount or fails.
 */
export async function setupTusdc(
  manifest: DeploymentManifest,
  tusdc: TusdcInfo,
  address: string,
  amount: string | null,
  hasTrustline: boolean
): Promise<string> {
  const asset = new Asset(tusdc.assetCode, tusdc.issuer);
  const server = createRpcServer(manifest.rpcUrl);
  const builder = new TransactionBuilder(await server.getAccount(address), {
    fee: BASE_FEE,
    networkPassphrase: manifest.networkPassphrase,
  });
  if (!hasTrustline) builder.addOperation(Operation.changeTrust({ asset }));
  if (amount) {
    const maxXlm = (Number(amount) * tusdc.offer.pricePerTusdcXlm * 1.05).toFixed(7);
    builder.addOperation(
      Operation.pathPaymentStrictReceive({
        sendAsset: Asset.native(),
        sendMax: maxXlm,
        destination: address,
        destAsset: asset,
        destAmount: amount,
        path: [],
      })
    );
  }
  const tx = builder.setTimeout(180).build();
  const { signedTxXdr } = await makeGuardedWalletSigner(address, manifest.networkPassphrase)(tx.toXDR());
  const sent = await server.sendTransaction(TransactionBuilder.fromXDR(signedTxXdr, manifest.networkPassphrase));
  if (sent.status !== "PENDING" && sent.status !== "DUPLICATE") {
    throw new Error(`Testnet did not accept the transaction (${sent.status}).`);
  }
  const res = await server.pollTransaction(sent.hash, { attempts: 30 });
  if (res.status !== SorobanRpc.Api.GetTransactionStatus.SUCCESS) {
    throw new Error(`tUSDC setup did not succeed (${res.status}). Tx: ${sent.hash}`);
  }
  return sent.hash;
}

/** Formats 7-decimal base units, rounding down. */
export function fmt7(v: bigint, digits = 2): string {
  const neg = v < 0n;
  const a = neg ? -v : v;
  const whole = a / UNIT;
  const frac = (a % UNIT).toString().padStart(7, "0").slice(0, digits);
  return `${neg ? "-" : ""}${whole.toLocaleString("en-US")}${digits > 0 ? "." + frac : ""}`;
}

export function fmtUsdPrice(p: bigint): string {
  return (Number(p) / 10 ** PRICE_DECIMALS).toFixed(4);
}

/**
 * XLM price (USD) at which the loan reaches its maintenance ratio:
 * p_liq = maintenance * principal * p_debt / (10000 * collateral).
 */
export function liquidationPrice(principal: bigint, collateralXlm: bigint, debtPrice: bigint, maintenanceBps: number): number {
  if (collateralXlm <= 0n) return 0;
  return (Number(principal) * Number(debtPrice) * maintenanceBps) / (10_000 * Number(collateralXlm) * 10 ** PRICE_DECIMALS);
}

export function parseTusdcInput(s: string): bigint | null {
  const t = s.trim();
  if (!/^\d+(\.\d{0,7})?$/.test(t)) return null;
  return toUnits(t);
}

/** Token balance of any address held in a Stellar Asset Contract, read by simulation. */
export async function sacBalance(manifest: DeploymentManifest, sac: string, holder: string): Promise<bigint | null> {
  const { Account, Contract, nativeToScVal, scValToNative } = await import("@stellar/stellar-sdk");
  const tx = new TransactionBuilder(new Account(manifest.asset.issuer, "0"), {
    fee: BASE_FEE,
    networkPassphrase: manifest.networkPassphrase,
  })
    .addOperation(new Contract(sac).call("balance", nativeToScVal(holder, { type: "address" })))
    .setTimeout(30)
    .build();
  const sim = await createRpcServer(manifest.rpcUrl).simulateTransaction(tx);
  if (SorobanRpc.Api.isSimulationSuccess(sim) && sim.result) return BigInt(scValToNative(sim.result.retval));
  return null;
}
