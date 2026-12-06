"use client";

import { Address, scValToNative, StrKey, xdr } from "@stellar/stellar-sdk";
import type { DeploymentManifest } from "./manifest";
import { HORIZON, V3_ASSETS, type LoanV3, type V3AssetInfo } from "./v3";

export type LoanTxAction = "borrow" | "repay" | "add_collateral" | "resolve_default";

export interface LoanTxEntry {
  action: LoanTxAction;
  txHash: string;
  createdAt?: string;
}

export interface LoanTxSummary {
  borrowTxHash?: string;
  repayTxHash?: string;
  lastTxHash?: string;
  actions: LoanTxEntry[];
}

export interface LoanRef {
  asset: V3AssetInfo;
  loan: LoanV3;
}

interface HorizonParam {
  type?: string;
  value?: string;
}

interface HorizonOp {
  type?: string;
  function?: string;
  transaction_hash?: string;
  transaction_successful?: boolean;
  created_at?: string;
  parameters?: HorizonParam[];
}

const SESSION_TX_KEY = "zekcap_v3_loan_txs_v1";

/** Extracts a transaction hash reliably across stellar-sdk response shapes and built transactions. */
export function extractSentTxHash(
  sent: {
    sendTransactionResponse?: { hash?: string };
    getTransactionResponse?: { txHash?: string; hash?: string };
  },
  assembledTx?: { built?: { hash?: () => Uint8Array | { toString: (enc: "hex") => string } } }
): string {
  const fromSend = sent.sendTransactionResponse?.hash;
  if (fromSend) return fromSend;
  const fromGet = sent.getTransactionResponse?.txHash ?? sent.getTransactionResponse?.hash;
  if (fromGet) return fromGet;
  try {
    const h = assembledTx?.built?.hash?.();
    if (!h) return "";
    if (h instanceof Uint8Array) {
      return Array.from(h, (b) => b.toString(16).padStart(2, "0")).join("");
    }
    return h.toString("hex");
  } catch {
    return "";
  }
}

export function loanSlugKey(assetSlug: string, loanId: bigint | number | string): string {
  return `${assetSlug}-${loanId.toString()}`;
}

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function isSafeStorageKey(key: string): boolean {
  return Boolean(key) && !FORBIDDEN_KEYS.has(key);
}

function parseSafeStore(raw: string | null): Record<string, Record<string, LoanTxEntry[]>> {
  const cleanStore: Record<string, Record<string, LoanTxEntry[]>> = Object.create(null);
  if (!raw) return cleanStore;
  const parsed = JSON.parse(raw) as unknown;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return cleanStore;
  for (const [walletKey, byLoan] of Object.entries(parsed as Record<string, unknown>)) {
    if (!StrKey.isValidEd25519PublicKey(walletKey) || !byLoan || typeof byLoan !== "object" || Array.isArray(byLoan)) {
      continue;
    }
    const cleanByLoan: Record<string, LoanTxEntry[]> = Object.create(null);
    for (const [loanKey, list] of Object.entries(byLoan as Record<string, unknown>)) {
      if (!isSafeStorageKey(loanKey) || !Array.isArray(list)) continue;
      cleanByLoan[loanKey] = list.filter(
        (e): e is LoanTxEntry =>
          Boolean(e) &&
          typeof e === "object" &&
          typeof (e as LoanTxEntry).txHash === "string" &&
          typeof (e as LoanTxEntry).action === "string"
      );
    }
    cleanStore[walletKey] = cleanByLoan;
  }
  return cleanStore;
}

export function recordLoanTx(wallet: string, loanKey: string, action: LoanTxAction, txHash: string) {
  if (!txHash || typeof window === "undefined") return;
  if (!StrKey.isValidEd25519PublicKey(wallet) || !isSafeStorageKey(loanKey)) return;
  try {
    const raw = window.sessionStorage.getItem(SESSION_TX_KEY);
    const store = parseSafeStore(raw);
    const byWallet = store[wallet] ?? Object.create(null);
    const list = byWallet[loanKey] ?? [];
    if (!list.some((e) => e.txHash === txHash && e.action === action)) {
      byWallet[loanKey] = [{ action, txHash, createdAt: new Date().toISOString() }, ...list];
      store[wallet] = byWallet;
      window.sessionStorage.setItem(SESSION_TX_KEY, JSON.stringify(store));
    }
  } catch {
    /* ignore storage errors */
  }
}

export function readRecordedLoanTxs(wallet: string): Record<string, LoanTxEntry[]> {
  if (typeof window === "undefined" || !StrKey.isValidEd25519PublicKey(wallet)) return {};
  try {
    const raw = window.sessionStorage.getItem(SESSION_TX_KEY);
    if (!raw) return {};
    const store = parseSafeStore(raw);
    const byWallet = store[wallet];
    if (!byWallet) return {};
    const out: Record<string, LoanTxEntry[]> = {};
    for (const [k, v] of Object.entries(byWallet)) out[k] = v;
    return out;
  } catch {
    return {};
  }
}

export function clearRecordedLoanTxs(): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(SESSION_TX_KEY);
  } catch {
    /* ignore storage errors */
  }
}

function decodeAddress(param?: HorizonParam): string | null {
  if (!param?.value || param.type !== "Address") return null;
  try {
    return Address.fromScVal(xdr.ScVal.fromXDR(param.value, "base64")).toString();
  } catch {
    return null;
  }
}

function decodeSym(param?: HorizonParam): string | null {
  if (!param?.value || param.type !== "Sym") return null;
  try {
    const v = scValToNative(xdr.ScVal.fromXDR(param.value, "base64"));
    return typeof v === "string" ? v : null;
  } catch {
    return null;
  }
}

function decodeU64(param?: HorizonParam): string | null {
  if (!param?.value) return null;
  try {
    const v = scValToNative(xdr.ScVal.fromXDR(param.value, "base64"));
    if (typeof v === "bigint" || typeof v === "number") return v.toString();
    return null;
  } catch {
    return null;
  }
}

function addEntry(map: Record<string, LoanTxSummary>, key: string, entry: LoanTxEntry) {
  const cur = map[key] ?? { actions: [] };
  if (!cur.actions.some((a) => a.txHash === entry.txHash && a.action === entry.action)) {
    cur.actions.push(entry);
  }
  if (!cur.lastTxHash) cur.lastTxHash = entry.txHash;
  if (entry.action === "borrow" && !cur.borrowTxHash) cur.borrowTxHash = entry.txHash;
  if (entry.action === "repay" && !cur.repayTxHash) cur.repayTxHash = entry.txHash;
  map[key] = cur;
}

export interface FetchV3LoanTxPageResult {
  map: Record<string, LoanTxSummary>;
  nextCursor: string | null;
  hasMore: boolean;
}

function extractHorizonCursor(nextHref?: string, records?: HorizonOp[]): string | null {
  if (nextHref) {
    try {
      const c = new URL(nextHref).searchParams.get("cursor");
      if (c) return c;
    } catch {
      /* fall through to record paging_token */
    }
  }
  const last = records?.[records.length - 1] as (HorizonOp & { paging_token?: string }) | undefined;
  return last?.paging_token ?? null;
}

export function mergeLoanTxMaps(
  base: Record<string, LoanTxSummary>,
  incoming: Record<string, LoanTxSummary>
): Record<string, LoanTxSummary> {
  const out: Record<string, LoanTxSummary> = { ...base };
  for (const [k, summary] of Object.entries(incoming)) {
    for (const entry of summary.actions) {
      addEntry(out, k, entry);
    }
  }
  return out;
}

/**
 * Fetches one paginated slice of V3 market operations for `accountAddress` from Horizon
 * and matches `borrow`, `repay`, `add_collateral`, and `resolve_default` transactions to loans.
 */
export async function fetchV3LoanTxPage(
  manifest: DeploymentManifest,
  accountAddress: string,
  loans: readonly LoanRef[],
  opts: { limit?: number; cursor?: string | null; timeoutMs?: number } = {}
): Promise<FetchV3LoanTxPageResult> {
  const out: Record<string, LoanTxSummary> = {};
  const limit = Math.max(1, Math.min(200, opts.limit ?? 40));

  if (!opts.cursor) {
    const recorded = readRecordedLoanTxs(accountAddress);
    for (const [k, entries] of Object.entries(recorded)) {
      for (const e of entries) addEntry(out, k, e);
    }
  }

  if (!accountAddress || loans.length === 0) {
    return { map: out, nextCursor: null, hasMore: false };
  }

  const contractToAsset = new Map<string, V3AssetInfo>();
  for (const asset of V3_ASSETS) {
    const cid = manifest.contracts[asset.market]?.contractId;
    if (cid) contractToAsset.set(cid, asset);
  }
  if (contractToAsset.size === 0) {
    return { map: out, nextCursor: null, hasMore: false };
  }

  const horizon = manifest.network === "mainnet" ? "https://horizon.stellar.org" : HORIZON;
  const cursorPart = opts.cursor ? `&cursor=${encodeURIComponent(opts.cursor)}` : "";
  const res = await fetch(
    `${horizon}/accounts/${encodeURIComponent(accountAddress)}/operations?order=desc&limit=${limit}${cursorPart}`,
    {
      cache: "no-store",
      signal: AbortSignal.timeout(opts.timeoutMs ?? 10_000),
    }
  );
  if (!res.ok) return { map: out, nextCursor: null, hasMore: false };

  const data = (await res.json()) as {
    _links?: { next?: { href?: string } };
    _embedded?: { records?: HorizonOp[] };
  };
  const records = data._embedded?.records ?? [];
  const borrowOps: Array<{ slug: string; txHash: string; createdAt?: string; tsSec: number }> = [];

  for (const op of records) {
    if (op.transaction_successful === false) continue;
    if (op.type !== "invoke_host_function" || op.function !== "HostFunctionTypeHostFunctionTypeInvokeContract") continue;
    const contractId = decodeAddress(op.parameters?.[0]);
    const fn = decodeSym(op.parameters?.[1]);
    const txHash = op.transaction_hash;
    if (!contractId || !fn || !txHash) continue;
    const asset = contractToAsset.get(contractId);
    if (!asset) continue;

    if (fn === "repay" || fn === "resolve_default") {
      const idStr = decodeU64(op.parameters?.[3]);
      if (idStr) addEntry(out, loanSlugKey(asset.slug, idStr), { action: fn, txHash, createdAt: op.created_at });
    } else if (fn === "add_collateral") {
      const idStr = decodeU64(op.parameters?.[2]);
      if (idStr) addEntry(out, loanSlugKey(asset.slug, idStr), { action: "add_collateral", txHash, createdAt: op.created_at });
    } else if (fn === "borrow" && op.created_at) {
      const tsSec = Math.floor(Date.parse(op.created_at) / 1000);
      if (Number.isFinite(tsSec)) borrowOps.push({ slug: asset.slug, txHash, createdAt: op.created_at, tsSec });
    }
  }

  // Match borrow transactions to loans on the same market by closest ledger timestamp (within 120s).
  const matchedBorrowHashes = new Set<string>();
  for (const r of loans) {
    const key = loanSlugKey(r.asset.slug, r.loan.id);
    if (out[key]?.borrowTxHash) {
      matchedBorrowHashes.add(out[key].borrowTxHash!);
      continue;
    }
    const opened = Number(r.loan.opened_at);
    let best: (typeof borrowOps)[number] | null = null;
    let bestDiff = 121;
    for (const op of borrowOps) {
      if (op.slug !== r.asset.slug || matchedBorrowHashes.has(op.txHash)) continue;
      const diff = Math.abs(op.tsSec - opened);
      if (diff < bestDiff) {
        bestDiff = diff;
        best = op;
      }
    }
    if (best) {
      matchedBorrowHashes.add(best.txHash);
      addEntry(out, key, { action: "borrow", txHash: best.txHash, createdAt: best.createdAt });
    }
  }

  const nextCursor = extractHorizonCursor(data._links?.next?.href, records);
  return {
    map: out,
    nextCursor,
    hasMore: Boolean(nextCursor && records.length >= limit),
  };
}

/**
 * Fetches V3 market operations for `accountAddress` from Horizon and matches
 * `borrow`, `repay`, `add_collateral`, and `resolve_default` transactions to each loan.
 */
export async function fetchV3LoanTxMap(
  manifest: DeploymentManifest,
  accountAddress: string,
  loans: readonly LoanRef[],
  opts: { limit?: number } = {}
): Promise<Record<string, LoanTxSummary>> {
  const { map } = await fetchV3LoanTxPage(manifest, accountAddress, loans, { limit: opts.limit ?? 50 });
  return map;
}
