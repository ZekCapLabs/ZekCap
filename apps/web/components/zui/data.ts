"use client";

import { useEffect, useState } from "react";
import type { DeploymentManifest } from "@/lib/manifest";
import { DAY, V3_ASSETS, hasV3, marketClient, vaultClient, withTimeout, type V3AssetInfo, type VaultState } from "@/lib/v3";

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

/** Live state of the four V3 vaults, updated incrementally per vault with timeouts. */
export function useVaultStates(manifest: DeploymentManifest | null): VaultRow[] {
  const [rows, setRows] = useState<VaultRow[]>(() => V3_ASSETS.map((asset) => ({ asset, state: null, error: null })));
  useEffect(() => {
    if (!hasV3(manifest)) return;
    let live = true;
    V3_ASSETS.forEach((asset, idx) => {
      withTimeout(vaultClient(manifest, asset).get_state(), 10_000, `${asset.symbol} vault state`)
        .then((res) => {
          if (!live) return;
          setRows((prev) => prev.map((r, i) => (i === idx ? { asset, state: res.result, error: null } : r)));
        })
        .catch((e) => {
          if (!live) return;
          const msg = e instanceof Error ? e.message : String(e);
          setRows((prev) => prev.map((r, i) => (i === idx ? { asset, state: null, error: msg } : r)));
        });
    });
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

/** Oracle USD price of one whole unit of each asset, in USD micros, resolved independently per market. */
export function useAssetPrices(manifest: DeploymentManifest | null): Record<string, bigint | null> {
  const [prices, setPrices] = useState<Record<string, bigint | null>>({});
  useEffect(() => {
    if (!hasV3(manifest)) return;
    let live = true;
    V3_ASSETS.forEach((a) => {
      withTimeout(
        marketClient(manifest, a).quote({ tier_id: 0, principal: a.sample, duration: 30n * DAY }),
        10_000,
        `${a.symbol} oracle price`
      )
        .then((q) => {
          if (!live) return;
          setPrices((prev) => ({ ...prev, [a.key]: q.result.unwrap().debt_price }));
        })
        .catch(() => {
          if (!live) return;
          setPrices((prev) => ({ ...prev, [a.key]: null }));
        });
    });
    return () => {
      live = false;
    };
  }, [manifest]);
  return prices;
}

/** Asset base units to USD micros at `price` (USD micros per whole unit). */
export const unitsToUsd = (units: bigint, price: bigint, decimals = 7) => (units * price) / 10n ** BigInt(decimals);
