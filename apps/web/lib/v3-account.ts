"use client";
/**
 * Reads a borrower's V3 position: loans in all four markets, the credit history and booked risk of
 * the passport's credit ID, and wallet balances. Every value comes from a contract or Horizon.
 */
import { useCallback, useEffect, useState } from "react";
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
  type CreditHistory,
  type HealthV3,
  type LoanV3,
  type V3AssetInfo,
  type WalletBalances,
} from "./v3";
import { fetchV3LoanTxMap, type LoanTxSummary } from "./v3-tx";

export interface LoanRow {
  asset: V3AssetInfo;
  loan: LoanV3;
  health: HealthV3 | null;
}

export interface V3Account {
  loading: boolean;
  error: string | null;
  loans: LoanRow[];
  txMap: Record<string, LoanTxSummary>;
  history: CreditHistory | null;
  riskUsd: bigint | null;
  creditIdHex: string | null;
  balances: WalletBalances | null;
  refresh: () => Promise<void>;
}

export const isOpen = (l: LoanV3) => l.state === LoanState.Active || l.state === LoanState.Liquidating;

export async function loadLoans(manifest: DeploymentManifest, borrower: string): Promise<LoanRow[]> {
  const rows = await Promise.all(
    V3_ASSETS.map(async (asset) => {
      const m = marketClient(manifest, asset);
      const loans = (await m.get_loans_of({ borrower, start: 0, limit: 50 })).result;
      return Promise.all(
        loans.map(async (loan) => {
          let health: HealthV3 | null = null;
          if (isOpen(loan)) {
            const h = (await m.health({ loan_id: loan.id })).result;
            health = h.isOk() ? h.unwrap() : null;
          }
          return { asset, loan, health };
        })
      );
    })
  );
  return rows.flat().sort((a, b) => Number(b.loan.opened_at - a.loan.opened_at));
}

export function useV3Account(
  manifest: DeploymentManifest | null,
  wallet: string | null,
  passport: PassportV3 | null
): V3Account {
  const [state, setState] = useState<Omit<V3Account, "refresh">>({
    loading: false,
    error: null,
    loans: [],
    txMap: {},
    history: null,
    riskUsd: null,
    creditIdHex: null,
    balances: null,
  });

  const refresh = useCallback(async () => {
    if (!hasV3(manifest) || !wallet) return;
    setState((s) => ({ ...s, loading: true, error: null }));
    try {
      const [loans, balances, cid] = await Promise.all([
        loadLoans(manifest, wallet),
        fetchBalances(wallet, assetIssuer(manifest)),
        passport ? creditIdHexV3(passport, manifest.domains.creditDomainHex) : Promise.resolve(null),
      ]);
      const txMapPromise = fetchV3LoanTxMap(manifest, wallet, loans).catch(() => ({} as Record<string, LoanTxSummary>));
      let history: CreditHistory | null = null;
      let riskUsd: bigint | null = null;
      if (cid) {
        const ctrl = controllerClient(manifest);
        const id = hexToBytes(cid);
        history = (await ctrl.get_history({ credit_id: id })).result;
        const r = (await ctrl.get_risk_usd({ credit_id: id })).result;
        riskUsd = r.isOk() ? r.unwrap() : null;
      }
      const txMap = await txMapPromise;
      setState({ loading: false, error: null, loans, txMap, history, riskUsd, creditIdHex: cid, balances });
    } catch (e) {
      setState((s) => ({ ...s, loading: false, error: e instanceof Error ? e.message : String(e) }));
    }
  }, [manifest, wallet, passport]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  return { ...state, refresh };
}
