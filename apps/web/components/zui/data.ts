"use client";

import { useEffect, useState } from "react";
import type { DeploymentManifest } from "@/lib/manifest";
import { DAY, V3_ASSETS, hasV3, marketClient, vaultClient, type V3AssetInfo, type VaultState } from "@/lib/v3";

export interface VaultRow {
  asset: V3AssetInfo;
  state: VaultState | null;
  error: string | null;
}

/** Senior utilization in percent: lent out over senior NAV. */
export function utilizationPct(s: VaultState | null): number | null {
  if (!s) return null;
  const nav = s.senior_cash + s.senior_receivable;
  if (nav <= 0n) return 0;
  return Number((s.senior_receivable * 10_000n) / nav) / 100;
}

/** Live state of the four V3 vaults. */
export function useVaultStates(manifest: DeploymentManifest | null): VaultRow[] {
  const [rows, setRows] = useState<VaultRow[]>(() => V3_ASSETS.map((asset) => ({ asset, state: null, error: null })));
  useEffect(() => {
    if (!hasV3(manifest)) return;
    let live = true;
    Promise.all(
      V3_ASSETS.map(async (asset): Promise<VaultRow> => {
        try {
          return { asset, state: (await vaultClient(manifest, asset).get_state()).result, error: null };
        } catch (e) {
          return { asset, state: null, error: e instanceof Error ? e.message : String(e) };
        }
      })
    ).then((r) => live && setRows(r));
    return () => {
      live = false;
    };
  }, [manifest]);
  return rows;
}

/** USD micros as whole dollars for display, e.g. "$5,500". */
export function usdWhole(micros: bigint): string {
  const neg = micros < 0n;
  const v = (neg ? -micros : micros) / 1_000_000n;
  return `${neg ? "-" : ""}$${v.toLocaleString("en-US")}`;
}

/** Oracle USD price of one whole unit of each asset, in USD micros, read through each market's quote. */
export function useAssetPrices(manifest: DeploymentManifest | null): Record<string, bigint | null> {
  const [prices, setPrices] = useState<Record<string, bigint | null>>({});
  useEffect(() => {
    if (!hasV3(manifest)) return;
    let live = true;
    Promise.all(
      V3_ASSETS.map(async (a) => {
        try {
          const q = await marketClient(manifest, a).quote({ tier_id: 0, principal: a.sample, duration: 30n * DAY });
          return [a.key, q.result.unwrap().debt_price] as const;
        } catch {
          return [a.key, null] as const;
        }
      })
    ).then((r) => live && setPrices(Object.fromEntries(r)));
    return () => {
      live = false;
    };
  }, [manifest]);
  return prices;
}

/** Asset base units to USD micros at `price` (USD micros per whole unit). */
export const unitsToUsd = (units: bigint, price: bigint, decimals = 7) => (units * price) / 10n ** BigInt(decimals);
