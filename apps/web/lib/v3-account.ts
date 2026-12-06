"use client";
/**
 * Reads a borrower's V3 position across the four markets using bounded contract chunks,
 * RPC timeouts, and optional Horizon operation pagination so large ledgers never hang the UI.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { DeploymentManifest } from "./manifest";
import type { PassportV3 } from "./passport-v3";
import { creditIdHexV3 } from "./passport-v3";
import { hexToBytes } from "./proof-codec";
import {
  LoanState,
  V3_ASSETS,
  assetIssuer,
  controllerClient,
  fetchBalances,
  hasV3,
  marketClient,
  withTimeout,
  type AssetKey,
  type CreditHistory,
  type HealthV3,
  type LoanV3,
  type V3AssetInfo,
  type WalletBalances,
} from "./v3";
import { fetchV3LoanTxPage, mergeLoanTxMaps, readRecordedLoanTxs, type LoanTxSummary } from "./v3-tx";

export interface LoanRow {
  asset: V3AssetInfo;
  loan: LoanV3;
  health: HealthV3 | null;
}

export type MarketLoanCursors = Record<AssetKey, { start: number; done: boolean }>;

export interface UseV3AccountOptions {
  /** Only load Horizon tx operations on screens showing tx links (Activity / My loans). */
  includeTxMap?: boolean;
  /** Number of Horizon ops fetched per page (default 40). */
  txPageSize?: number;
  /** Contract chunk size per market (default 25, max 50 in contract). */
  loanChunkSize?: number;
}

export interface V3Account {
  loading: boolean;
  loadingMore: boolean;
  hasMoreLoans: boolean;
  loadingOlderTxs: boolean;
  hasMoreTxs: boolean;
  error: string | null;
  loans: LoanRow[];
  txMap: Record<string, LoanTxSummary>;
  history: CreditHistory | null;
  riskUsd: bigint | null;
  creditIdHex: string | null;
  balances: WalletBalances | null;
  refresh: () => Promise<void>;
  loadMoreLoans: () => Promise<LoanRow[]>;
  loadAllLoans: () => Promise<LoanRow[]>;
  loadOlderTxs: () => Promise<void>;
}

export const isOpen = (l: LoanV3) => l.state === LoanState.Active || l.state === LoanState.Liquidating;

export function emptyMarketCursors(): MarketLoanCursors {
  return {
    Usdc: { start: 0, done: false },
    Eurc: { start: 0, done: false },
    Usdt0: { start: 0, done: false },
    Eth: { start: 0, done: false },
  };
}

export function anyMarketHasMore(cursors: MarketLoanCursors): boolean {
  return Object.values(cursors).some((c) => !c.done);
}

export function mergeSortedLoans(existing: readonly LoanRow[], incoming: readonly LoanRow[]): LoanRow[] {
  const byKey = new Map<string, LoanRow>();
  for (const r of existing) byKey.set(`${r.asset.key}-${r.loan.id.toString()}`, r);
  for (const r of incoming) byKey.set(`${r.asset.key}-${r.loan.id.toString()}`, r);
  return Array.from(byKey.values()).sort((a, b) => Number(b.loan.opened_at - a.loan.opened_at));
}

export async function loadLoansChunk(
  manifest: DeploymentManifest,
  borrower: string,
  cursors: MarketLoanCursors,
  chunkSize = 25
): Promise<{ rows: LoanRow[]; nextCursors: MarketLoanCursors }> {
  const limit = Math.max(1, Math.min(50, chunkSize));
  const nextCursors: MarketLoanCursors = {
    Usdc: { ...cursors.Usdc },
    Eurc: { ...cursors.Eurc },
    Usdt0: { ...cursors.Usdt0 },
    Eth: { ...cursors.Eth },
  };

  const settled = await Promise.allSettled(
    V3_ASSETS.map(async (asset) => {
      const cur = cursors[asset.key];
      if (cur.done) return [];
      const m = marketClient(manifest, asset);
      const loans = (
        await withTimeout(m.get_loans_of({ borrower, start: cur.start, limit }), 10_000, `${asset.symbol} loans`)
      ).result;
      nextCursors[asset.key] = {
        start: cur.start + loans.length,
        done: loans.length < limit,
      };
      const healthResults = await Promise.allSettled(
        loans.map(async (loan) => {
          let health: HealthV3 | null = null;
          if (isOpen(loan)) {
            const h = (await withTimeout(m.health({ loan_id: loan.id }), 8_000, `${asset.symbol} health`)).result;
            health = h.isOk() ? h.unwrap() : null;
          }
          return { asset, loan, health };
        })
      );
      return healthResults
        .filter((r): r is PromiseFulfilledResult<LoanRow> => r.status === "fulfilled")
        .map((r) => r.value);
    })
  );

  const rows: LoanRow[] = [];
  for (const res of settled) {
    if (res.status === "fulfilled") rows.push(...res.value);
  }
  return { rows: rows.sort((a, b) => Number(b.loan.opened_at - a.loan.opened_at)), nextCursors };
}

/** Backwards-compatible helper loading paginated chunks up to 8 batches (200 loans) per market cleanly. */
export async function loadLoans(manifest: DeploymentManifest, borrower: string): Promise<LoanRow[]> {
  let cursors = emptyMarketCursors();
  let merged: LoanRow[] = [];
  for (let i = 0; i < 8 && anyMarketHasMore(cursors); i++) {
    const chunk = await loadLoansChunk(manifest, borrower, cursors, 25);
    merged = mergeSortedLoans(merged, chunk.rows);
    cursors = chunk.nextCursors;
  }
  return merged;
}

export function useV3Account(
  manifest: DeploymentManifest | null,
  wallet: string | null,
  passport: PassportV3 | null,
  options: UseV3AccountOptions = {}
): V3Account {
  const includeTxMap = options.includeTxMap ?? false;
  const txPageSize = options.txPageSize ?? 40;
  const loanChunkSize = options.loanChunkSize ?? 25;

  const [state, setState] = useState<{
    loading: boolean;
    loadingMore: boolean;
    hasMoreLoans: boolean;
    loadingOlderTxs: boolean;
    hasMoreTxs: boolean;
    error: string | null;
    loans: LoanRow[];
    txMap: Record<string, LoanTxSummary>;
    history: CreditHistory | null;
    riskUsd: bigint | null;
    creditIdHex: string | null;
    balances: WalletBalances | null;
  }>({
    loading: false,
    loadingMore: false,
    hasMoreLoans: false,
    loadingOlderTxs: false,
    hasMoreTxs: false,
    error: null,
    loans: [],
    txMap: {},
    history: null,
    riskUsd: null,
    creditIdHex: null,
    balances: null,
  });

  const cursorsRef = useRef<MarketLoanCursors>(emptyMarketCursors());
  const txCursorRef = useRef<string | null>(null);
  const loansRef = useRef<LoanRow[]>([]);
  const refreshSeqRef = useRef(0);
  const moreLoansSeqRef = useRef(0);
  const olderTxsSeqRef = useRef(0);
  loansRef.current = state.loans;

  const refresh = useCallback(async () => {
    const seq = ++refreshSeqRef.current;
    moreLoansSeqRef.current += 1;
    olderTxsSeqRef.current += 1;
    if (!hasV3(manifest) || !wallet) {
      cursorsRef.current = emptyMarketCursors();
      txCursorRef.current = null;
      setState({
        loading: false,
        loadingMore: false,
        hasMoreLoans: false,
        loadingOlderTxs: false,
        hasMoreTxs: false,
        error: null,
        loans: [],
        txMap: {},
        history: null,
        riskUsd: null,
        creditIdHex: null,
        balances: null,
      });
      return;
    }
    const initCursors = emptyMarketCursors();
    cursorsRef.current = initCursors;
    txCursorRef.current = null;
    setState((s) => ({ ...s, loading: true, error: null }));

    try {
      const [chunk, balances, cid] = await Promise.all([
        loadLoansChunk(manifest, wallet, initCursors, loanChunkSize),
        fetchBalances(wallet, assetIssuer(manifest)),
        passport ? creditIdHexV3(passport, manifest.domains.creditDomainHex) : Promise.resolve(null),
      ]);
      if (seq !== refreshSeqRef.current) return;
      cursorsRef.current = chunk.nextCursors;

      // Seed immediately with session-recorded tx hashes (zero Horizon latency for recent actions).
      const localMap: Record<string, LoanTxSummary> = {};
      if (includeTxMap) {
        for (const [k, entries] of Object.entries(readRecordedLoanTxs(wallet))) {
          localMap[k] = {
            borrowTxHash: entries.find((e) => e.action === "borrow")?.txHash,
            repayTxHash: entries.find((e) => e.action === "repay")?.txHash,
            lastTxHash: entries[0]?.txHash,
            actions: [...entries],
          };
        }
      }

      const txPagePromise = includeTxMap
        ? fetchV3LoanTxPage(manifest, wallet, chunk.rows, { limit: txPageSize }).catch(() => ({
            map: localMap,
            nextCursor: null,
            hasMore: false,
          }))
        : Promise.resolve({ map: localMap, nextCursor: null, hasMore: false });

      let history: CreditHistory | null = null;
      let riskUsd: bigint | null = null;
      if (cid) {
        const ctrl = controllerClient(manifest);
        const id = hexToBytes(cid);
        const [histRes, riskRes] = await Promise.allSettled([
          withTimeout(ctrl.get_history({ credit_id: id }), 10_000, "credit history"),
          withTimeout(ctrl.get_risk_usd({ credit_id: id }), 10_000, "risk exposure"),
        ]);
        if (seq !== refreshSeqRef.current) return;
        if (histRes.status === "fulfilled") history = histRes.value.result;
        if (riskRes.status === "fulfilled") {
          riskUsd = riskRes.value.result.isOk() ? riskRes.value.result.unwrap() : null;
        }
      }

      const txPage = await txPagePromise;
      if (seq !== refreshSeqRef.current) return;
      txCursorRef.current = txPage.nextCursor;

      setState({
        loading: false,
        loadingMore: false,
        hasMoreLoans: anyMarketHasMore(chunk.nextCursors),
        loadingOlderTxs: false,
        hasMoreTxs: txPage.hasMore,
        error: null,
        loans: chunk.rows,
        txMap: txPage.map,
        history,
        riskUsd,
        creditIdHex: cid,
        balances,
      });
    } catch (e) {
      if (seq !== refreshSeqRef.current) return;
      setState((s) => ({
        ...s,
        loading: false,
        error: e instanceof Error ? e.message : String(e),
      }));
    }
  }, [manifest, wallet, passport, includeTxMap, txPageSize, loanChunkSize]);

  const loadMoreLoans = useCallback(async (): Promise<LoanRow[]> => {
    if (!hasV3(manifest) || !wallet || !anyMarketHasMore(cursorsRef.current)) return loansRef.current;
    const seq = ++moreLoansSeqRef.current;
    const refreshSeq = refreshSeqRef.current;
    setState((s) => ({ ...s, loadingMore: true }));
    try {
      const chunk = await loadLoansChunk(manifest, wallet, cursorsRef.current, loanChunkSize);
      if (seq !== moreLoansSeqRef.current || refreshSeq !== refreshSeqRef.current) return loansRef.current;
      cursorsRef.current = chunk.nextCursors;
      const merged = mergeSortedLoans(loansRef.current, chunk.rows);
      setState((s) => ({
        ...s,
        loadingMore: false,
        hasMoreLoans: anyMarketHasMore(chunk.nextCursors),
        loans: merged,
      }));
      return merged;
    } catch {
      if (seq === moreLoansSeqRef.current && refreshSeq === refreshSeqRef.current) {
        setState((s) => ({ ...s, loadingMore: false }));
      }
      return loansRef.current;
    }
  }, [manifest, wallet, loanChunkSize]);

  const loadAllLoans = useCallback(async (): Promise<LoanRow[]> => {
    if (!hasV3(manifest) || !wallet) return loansRef.current;
    const seq = ++moreLoansSeqRef.current;
    const refreshSeq = refreshSeqRef.current;
    let current = loansRef.current;
    setState((s) => ({ ...s, loadingMore: true }));
    try {
      for (let i = 0; i < 12 && anyMarketHasMore(cursorsRef.current); i++) {
        const chunk = await loadLoansChunk(manifest, wallet, cursorsRef.current, loanChunkSize);
        if (seq !== moreLoansSeqRef.current || refreshSeq !== refreshSeqRef.current) return loansRef.current;
        cursorsRef.current = chunk.nextCursors;
        current = mergeSortedLoans(current, chunk.rows);
      }
      if (seq !== moreLoansSeqRef.current || refreshSeq !== refreshSeqRef.current) return loansRef.current;
      setState((s) => ({
        ...s,
        loadingMore: false,
        hasMoreLoans: anyMarketHasMore(cursorsRef.current),
        loans: current,
      }));
      return current;
    } catch {
      if (seq === moreLoansSeqRef.current && refreshSeq === refreshSeqRef.current) {
        setState((s) => ({ ...s, loadingMore: false }));
      }
      return current;
    }
  }, [manifest, wallet, loanChunkSize]);

  const loadOlderTxs = useCallback(async (): Promise<void> => {
    if (!hasV3(manifest) || !wallet || !txCursorRef.current) return;
    const seq = ++olderTxsSeqRef.current;
    const refreshSeq = refreshSeqRef.current;
    setState((s) => ({ ...s, loadingOlderTxs: true }));
    try {
      const page = await fetchV3LoanTxPage(manifest, wallet, loansRef.current, {
        limit: txPageSize,
        cursor: txCursorRef.current,
      });
      if (seq !== olderTxsSeqRef.current || refreshSeq !== refreshSeqRef.current) return;
      txCursorRef.current = page.nextCursor;
      setState((s) => ({
        ...s,
        loadingOlderTxs: false,
        hasMoreTxs: page.hasMore,
        txMap: mergeLoanTxMaps(s.txMap, page.map),
      }));
    } catch {
      if (seq === olderTxsSeqRef.current && refreshSeq === refreshSeqRef.current) {
        setState((s) => ({ ...s, loadingOlderTxs: false }));
      }
    }
  }, [manifest, wallet, txPageSize]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  return { ...state, refresh, loadMoreLoans, loadAllLoans, loadOlderTxs };
}
