/**
 * V3 multi-asset lending (docs/adr/0005-v3-full-migration.md). Contract IDs come from the deployment
 * manifest; quotes, loans, history and vault state are always read from the contracts. Local math
 * here only labels the UI and mirrors the contract rules, it never decides anything.
 */
import { Client as MarketV3Client } from "../../../sdk/bindings/marketV3Usdc/src/index";
import { Client as VaultClient } from "../../../sdk/bindings/vaultUsdc/src/index";
import { Client as ControllerV3Client } from "../../../sdk/bindings/creditControllerV3/src/index";
import { Client as VerifierV3Client } from "../../../sdk/bindings/zkVerifierV3/src/index";
import type { CreditHistory } from "../../../sdk/bindings/creditControllerV3/src/types";
import { LoanState as LoanStateV } from "../../../sdk/bindings/marketV3Usdc/src/types";
import type { VaultState as VaultStateV } from "../../../sdk/bindings/vaultUsdc/src/types";
import type { TierPolicy } from "../../../sdk/bindings/tierPolicyRegistry/src/types";
import { Client as TierRegistryClient } from "../../../sdk/bindings/tierPolicyRegistry/src/index";
import { TIERS, type TierDef } from "../../../sdk/credentials/v3-tiers";
import type { DeploymentManifest } from "./manifest";
import { makeGuardedWalletSigner } from "./wallet";
import { Asset, BASE_FEE, Operation, TransactionBuilder, rpc as SorobanRpc } from "@stellar/stellar-sdk";
import { createRpcServer } from "./rpc";

export {
  LoanState,
  type LoanV3,
  type QuoteV3,
  type HealthV3,
  type BorrowRequest,
} from "../../../sdk/bindings/marketV3Usdc/src/types";
export { Tranche, type VaultState } from "../../../sdk/bindings/vaultUsdc/src/types";
export type { CreditHistory } from "../../../sdk/bindings/creditControllerV3/src/types";
export { TIERS, type TierDef };

export const UNIT = 10_000_000n;
export const USD = 1_000_000n;
export const DAY = 86_400n;
/** Reflector prices carry 14 decimals; the contracts report USD micros. */
export const HORIZON = "https://horizon-testnet.stellar.org";

export async function withTimeout<T>(promise: Promise<T>, ms: number, label = "Network request"): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${Math.round(ms / 1000)}s`)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export type AssetKey = "Usdc" | "Eurc" | "Usdt0" | "Eth";

export interface V3AssetInfo {
  key: AssetKey;
  slug: string;
  symbol: string;
  code: string;
  name: string;
  feed: string;
  decimals: number;
  market: string;
  vault: string;
  /** Default loan size in base units for the quote form. */
  sample: bigint;
  /** Price of the project's Testnet sell offer, XLM per token (scripts/bootstrap-*). */
  offerXlm: number;
}

export const V3_ASSETS: V3AssetInfo[] = [
  { key: "Usdc", slug: "tusdc", symbol: "tUSDC", code: "TUSDC", name: "Test USD Coin", feed: "USDC", decimals: 7, market: "marketV3Usdc", vault: "vaultUsdc", sample: 100n * UNIT, offerXlm: 9 },
  { key: "Eurc", slug: "teurc", symbol: "tEURC", code: "TEURC", name: "Test Euro Coin", feed: "EURC", decimals: 7, market: "marketV3Eurc", vault: "vaultEurc", sample: 100n * UNIT, offerXlm: 10 },
  { key: "Usdt0", slug: "tusdt0", symbol: "tUSDT0", code: "TUSDT0", name: "Test USDT0", feed: "USDT", decimals: 7, market: "marketV3Usdt0", vault: "vaultUsdt0", sample: 100n * UNIT, offerXlm: 9 },
  { key: "Eth", slug: "teth", symbol: "tETH", code: "TETH", name: "Test Ether", feed: "ETH", decimals: 7, market: "marketV3Eth", vault: "vaultEth", sample: UNIT / 20n, offerXlm: 30000 },
];

export const assetBySlug = (slug: string) => V3_ASSETS.find((a) => a.slug === slug.toLowerCase()) ?? null;
export const assetByMarket = (manifest: DeploymentManifest, contractId: string) =>
  V3_ASSETS.find((a) => manifest.contracts[a.market]?.contractId === contractId) ?? null;

export function hasV3(manifest: DeploymentManifest | null): manifest is DeploymentManifest {
  return Boolean(manifest?.contracts.creditControllerV3 && manifest?.contracts.marketV3Usdc);
}

/** Classic issuer of the synthetic assets (the admin account), from the manifest. */
export function assetIssuer(manifest: DeploymentManifest): string | null {
  const list = (manifest as unknown as { v3Assets?: { issuer: string }[] }).v3Assets;
  return list?.[0]?.issuer ?? manifest.asset?.issuer ?? null;
}

function opts(manifest: DeploymentManifest, contractId: string, signer?: string) {
  return {
    rpcUrl: manifest.rpcUrl,
    networkPassphrase: manifest.networkPassphrase,
    contractId,
    publicKey: signer,
    signTransaction: signer ? makeGuardedWalletSigner(signer, manifest.networkPassphrase) : undefined,
  };
}

export const marketClient = (m: DeploymentManifest, a: V3AssetInfo, signer?: string) =>
  new MarketV3Client(opts(m, m.contracts[a.market].contractId, signer));
export const vaultClient = (m: DeploymentManifest, a: V3AssetInfo, signer?: string) =>
  new VaultClient(opts(m, m.contracts[a.vault].contractId, signer));
export const controllerClient = (m: DeploymentManifest, signer?: string) =>
  new ControllerV3Client(opts(m, m.contracts.creditControllerV3.contractId, signer));
export const verifierClient = (m: DeploymentManifest, signer?: string) =>
  new VerifierV3Client(opts(m, m.contracts.zkVerifierV3.contractId, signer));

/** Formats integer base units without floating point. */
export function formatUnits(v: bigint, decimals = 7, maxFrac = 2): string {
  const neg = v < 0n;
  const abs = neg ? -v : v;
  const base = 10n ** BigInt(decimals);
  const whole = abs / base;
  let frac = (abs % base).toString().padStart(decimals, "0").slice(0, maxFrac).replace(/0+$/, "");
  if (maxFrac === 0) frac = "";
  const w = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${neg ? "-" : ""}${w}${frac ? "." + frac : ""}`;
}

export const formatUsd = (micros: bigint, maxFrac = 2) => `$${formatUnits(micros, 6, maxFrac)}`;

/** Parses a decimal token amount into base units, rejecting more decimals than the token has. */
export function parseUnits(input: string, decimals = 7): bigint {
  const s = input.trim();
  if (!/^\d+(\.\d+)?$/.test(s)) throw new Error("Enter a positive number");
  const [w, f = ""] = s.split(".");
  if (f.length > decimals) throw new Error(`At most ${decimals} decimals`);
  return BigInt(w) * 10n ** BigInt(decimals) + BigInt((f + "0".repeat(decimals)).slice(0, decimals));
}

export interface TierGate {
  tier: TierDef;
  unlocked: boolean;
  reason: string | null;
}

/** Mirrors `history_allows` in credit-controller-v3: volume strictly above, count at least. */
export function tierGates(h: CreditHistory | null, policies?: (TierPolicy | null)[]): TierGate[] {
  return TIERS.map((tier, i) => {
    const t = policies?.[i]?.terms;
    const minVolume = t ? t.min_volume_usd : tier.terms.minVolumeUsd;
    const minCount = t ? BigInt(t.min_count) : tier.terms.minCount;
    if (minVolume === 0n && minCount === 0n) return { tier, unlocked: true, reason: null };
    if (!h) return { tier, unlocked: false, reason: "No on-chain repayment history yet" };
    if (h.late_count > 0 || h.default_count > 0 || h.liquidation_count > 0) {
      return { tier, unlocked: false, reason: "Closed only to records without late payment, default or liquidation" };
    }
    const missing: string[] = [];
    if (h.qualified_principal_usd <= minVolume) {
      missing.push(`more than ${formatUsd(minVolume, 0)} repaid (now ${formatUsd(h.qualified_principal_usd, 0)})`);
    }
    if (BigInt(h.qualifying_count) < minCount) {
      missing.push(`${minCount} qualifying loans (now ${h.qualifying_count})`);
    }
    return { tier, unlocked: missing.length === 0, reason: missing.length ? `Needs ${missing.join(" and ")}` : null };
  });
}

export const tierCollateralPct = (t: TierDef) => Number(t.terms.collateralBps) / 100;

export interface AssetBalance {
  trustline: boolean;
  balance: bigint;
}

export interface WalletBalances {
  exists: boolean;
  xlm: bigint;
  /** XLM the account must keep: base reserve plus entries, in stroops. */
  xlmReserve: bigint;
  assets: Record<AssetKey, AssetBalance>;
}

import { sanitizeTxHash } from "./site";

const toUnits = (s: string) => {
  const [w, f = ""] = s.split(".");
  return BigInt(w) * UNIT + BigInt((f + "0000000").slice(0, 7));
};

export async function fetchBalances(account: string, issuer: string | null): Promise<WalletBalances> {
  const empty = Object.fromEntries(V3_ASSETS.map((a) => [a.key, { trustline: false, balance: 0n }])) as Record<AssetKey, AssetBalance>;
  const res = await fetch(`${HORIZON}/accounts/${encodeURIComponent(account)}`, {
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });
  if (res.status === 404) return { exists: false, xlm: 0n, xlmReserve: 0n, assets: empty };
  if (!res.ok) throw new Error(`Horizon ${res.status}`);
  const j = (await res.json()) as {
    subentry_count: number;
    balances: { asset_type: string; asset_code?: string; asset_issuer?: string; balance: string }[];
  };
  const assets = { ...empty };
  for (const a of V3_ASSETS) {
    const b = j.balances.find((x) => x.asset_code === a.code && x.asset_issuer === issuer);
    if (b) assets[a.key] = { trustline: true, balance: toUnits(b.balance) };
  }
  const native = j.balances.find((b) => b.asset_type === "native");
  return {
    exists: true,
    xlm: native ? toUnits(native.balance) : 0n,
    xlmReserve: BigInt(2 + j.subentry_count) * 5_000_000n,
    assets,
  };
}

/** Contract error number from a simulation or submit error, when present. */
export function contractErrorCode(err: unknown): number | null {
  const m = String(err instanceof Error ? err.message : err).match(/Error\(Contract, #(\d+)\)/);
  return m ? Number(m[1]) : null;
}

export const V3_ERRORS: Record<number, string> = {
  40: "Unauthorized",
  43: "Invalid amount",
  45: "Proof rejected by the verifier",
  46: "Malformed proof or signal encoding",
  47: "The UTC day changed after the proof was built, prove again",
  48: "Passport root is not active, refresh the passport",
  49: "Tier policy changed, quote again",
  50: "This proof was already used",
  52: "Unknown market",
  55: "Paused",
  56: "Asset is not on the allowlist",
  57: "Asset is disabled",
  58: "Price feed unavailable",
  59: "Price feed is stale",
  60: "Price feeds are too far apart in time",
  61: "Quote expired, quote again",
  62: "Price moved past your limits, quote again",
  63: "Your credit history changed, quote again",
  64: "This tier needs more repayment history",
  65: "This tier is closed after a late payment, default or liquidation",
  66: "A loan is overdue or under liquidation: repay it first",
  67: "An unresolved default blocks new loans",
  68: "At most 8 active loans",
  69: "Passport credit limit reached across all assets",
  70: "Not enough lender liquidity",
  71: "Not enough first-loss cover for this tier",
  72: "Loan is healthy, it cannot be liquidated",
  73: "Cure window still open",
  74: "Not enough free cash in the vault right now",
  75: "Invalid terms",
  76: "This wallet is not linked to the passport owner",
  77: "Vault tranche is insolvent",
  78: "Amount too small for one share",
  79: "Bid too small",
};

export function explainV3Error(err: unknown): string {
  const code = contractErrorCode(err);
  if (code !== null) return `${V3_ERRORS[code] ?? "Contract error"} (#${code})`;
  const msg = err instanceof Error ? err.message : String(err);
  return msg.length > 240 ? msg.slice(0, 240) + "..." : msg;
}

export function explorerTx(hash: string): string {
  const clean = sanitizeTxHash(hash);
  return clean ? `https://stellar.expert/explorer/testnet/tx/${clean}` : "https://stellar.expert/explorer/testnet";
}

export function explorerContract(id: string): string {
  return `https://stellar.expert/explorer/testnet/contract/${id}`;
}

export const tierRegistryClient = (m: DeploymentManifest) =>
  new TierRegistryClient(opts(m, m.contracts.tierPolicyRegistry.contractId));
export type { TierPolicy };

/**
 * Adds the trustline for a V3 test asset and, when `amount` is set, buys that much with test XLM
 * from the project's Testnet offer in the same transaction (strict receive: exact amount or fail).
 */
export async function setupAsset(
  manifest: DeploymentManifest,
  a: V3AssetInfo,
  address: string,
  amount: bigint | null,
  hasTrustline: boolean
): Promise<string> {
  const issuer = assetIssuer(manifest);
  if (!issuer) throw new Error("Asset issuer unknown in this deployment");
  const asset = new Asset(a.code, issuer);
  const server = createRpcServer(manifest.rpcUrl);
  const builder = new TransactionBuilder(await server.getAccount(address), {
    fee: BASE_FEE,
    networkPassphrase: manifest.networkPassphrase,
  });
  if (!hasTrustline) builder.addOperation(Operation.changeTrust({ asset }));
  if (amount && amount > 0n) {
    const dest = formatUnits(amount, 7, 7).replace(/,/g, "");
    // 5% above the offer price, in stroops, without floating point.
    const maxStroops = (amount * BigInt(Math.round(a.offerXlm * 100)) * 105n) / 10_000n;
    builder.addOperation(
      Operation.pathPaymentStrictReceive({
        sendAsset: Asset.native(),
        sendMax: formatUnits(maxStroops, 7, 7).replace(/,/g, ""),
        destination: address,
        destAsset: asset,
        destAmount: dest,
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
    throw new Error(`${a.symbol} setup did not succeed (${res.status}). Tx: ${sent.hash}`);
  }
  return sent.hash;
}

/** XLM price in USD at which a loan reaches its maintenance ratio. Prices are USD micros. */
export function liquidationXlmPrice(totalDue: bigint, debtPriceMicros: bigint, lockedXlm: bigint, maintenanceBps: number): number {
  if (lockedXlm <= 0n) return 0;
  return (Number(totalDue) * Number(debtPriceMicros) * maintenanceBps) / (10_000 * Number(lockedXlm) * 1e6);
}

export const fmtDate = (sec: number | bigint) =>
  new Date(Number(sec) * 1000).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

const YEAR = 31_536_000n;

/** Largest share count whose redemption the vault can pay from free cash now (proportional floor math). */
export function maxRedeemableShares(held: bigint, supply: bigint, nav: bigint, free: bigint): bigint {
  if (held <= 0n || free <= 0n || supply <= 0n || nav <= 0n) return 0n;
  const cap = ((free + 1n) * supply - 1n) / nav;
  return cap < held ? cap : held;
}

export interface VaultYield {
  openLoans: number;
  scanned: number;
  /** Annualized interest of open loans over senior NAV, in bps. Null when NAV is zero. */
  seniorGrossAprBps: bigint | null;
  /** Annualized cover premium of open reserves over junior NAV, in bps. The premium itself is paid upfront. */
  juniorPremiumRateBps: bigint | null;
}

/**
 * Indicative rates from the market's open loans (spec 8.4): each loan's fixed interest and premium,
 * annualized over its own term, divided by the tranche NAV. Not a measured return; the realized
 * return needs a time series the protocol does not keep yet.
 */
export async function vaultYield(m: DeploymentManifest, a: V3AssetInfo, s: VaultStateV, maxScan = 40): Promise<VaultYield> {
  const market = marketClient(m, a);
  const next = (await withTimeout(market.next_loan_id(), 8_000, "next_loan_id")).result;
  const first = next - BigInt(maxScan) > 1n ? next - BigInt(maxScan) : 1n;
  const ids: bigint[] = [];
  for (let i = next - 1n; i >= first; i--) ids.push(i);
  const loans: Array<Awaited<ReturnType<typeof market.get_loan>>["result"] extends { unwrap: () => infer L } ? L | null : never> = [];
  const BATCH = 8;
  for (let i = 0; i < ids.length; i += BATCH) {
    const chunk = ids.slice(i, i + BATCH);
    const settled = await Promise.allSettled(
      chunk.map((id) =>
        withTimeout(
          market.get_loan({ loan_id: id }).then((r) => (r.result.isOk() ? r.result.unwrap() : null)),
          8_000,
          "get_loan"
        )
      )
    );
    for (const res of settled) {
      if (res.status === "fulfilled" && res.value) loans.push(res.value);
    }
  }
  let interestPerYear = 0n;
  let premiumPerYear = 0n;
  let open = 0;
  for (const l of loans) {
    if (!l || (l.state !== LoanStateV.Active && l.state !== LoanStateV.Liquidating)) continue;
    const term = l.due_at - l.opened_at;
    if (term <= 0n) continue;
    open++;
    interestPerYear += (l.interest * YEAR) / term;
    premiumPerYear += (l.premium * YEAR) / term;
  }
  const seniorNav = s.senior_cash + s.senior_receivable;
  return {
    openLoans: open,
    scanned: ids.length,
    seniorGrossAprBps: seniorNav > 0n ? (interestPerYear * 10_000n) / seniorNav : null,
    juniorPremiumRateBps: s.junior_cash > 0n ? (premiumPerYear * 10_000n) / s.junior_cash : null,
  };
}
