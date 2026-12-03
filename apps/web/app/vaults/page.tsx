"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useAppContext } from "@/components/WalletContext";
import { TIERS, Tranche, V3_ASSETS, formatUnits, hasV3, vaultClient, vaultYield, type V3AssetInfo, type VaultState, type VaultYield } from "@/lib/v3";

interface Row {
  asset: V3AssetInfo;
  state: VaultState | null;
  mine: { senior: bigint; junior: bigint } | null;
  yld?: VaultYield | null;
  error?: string;
}

const seniorNav = (s: VaultState) => s.senior_cash + s.senior_receivable;
const juniorFree = (s: VaultState) => s.junior_cash - s.junior_reserved;
const pct = (bps: bigint | null) => (bps === null ? "Unavailable" : `${(Number(bps) / 100).toFixed(2)}%`);

export default function VaultsPage() {
  const { manifest, wallet } = useAppContext();
  const [rows, setRows] = useState<Row[]>([]);

  useEffect(() => {
    if (!hasV3(manifest)) return;
    Promise.all(
      V3_ASSETS.map(async (asset): Promise<Row> => {
        try {
          const v = vaultClient(manifest, asset);
          const state = (await v.get_state()).result;
          let mine = null;
          if (wallet) {
            const [s, j] = await Promise.all([
              v.get_position({ owner: wallet.address, tranche: Tranche.Senior }),
              v.get_position({ owner: wallet.address, tranche: Tranche.Junior }),
            ]);
            mine = { senior: s.result, junior: j.result };
          }
          const yld = await vaultYield(manifest, asset, state).catch(() => null);
          return { asset, state, mine, yld };
        } catch (e) {
          return { asset, state: null, mine: null, error: e instanceof Error ? e.message : String(e) };
        }
      })
    ).then(setRows);
  }, [manifest, wallet]);

  const aprs = TIERS.map((t) => Number(t.terms.aprBps) / 100);
  const prem = TIERS.filter((t) => t.terms.guaranteeAprBps > 0n).map((t) => Number(t.terms.guaranteeAprBps) / 100);

  return (
    <div className="max-w-5xl mx-auto space-y-8">
      <header>
        <p className="font-mono text-xs uppercase tracking-[0.12em] text-[#86E8B7]">Vaults</p>
        <h1 className="mt-2 font-display text-3xl font-semibold text-[#DCD8B1]">Fund a vault</h1>
        <p className="mt-3 max-w-2xl text-sm leading-relaxed text-[#b5b08f]">
          Each asset has its own vault with two tranches. <strong className="text-[#DCD8B1]">Lend (senior)</strong> funds loans and earns their fixed
          interest ({Math.min(...aprs)}% to {Math.max(...aprs)}% APR by tier) after losses. <strong className="text-[#DCD8B1]">Cover (junior)</strong> holds
          the reserve for the lower-collateral tiers, earns their cover premium ({prem.join("% or ")}% APR) and takes the first loss.
          Returns are variable and not guaranteed. Pools are separate; a deposit never moves to another asset. The indicative rates below come from
          the loans open right now (their fixed interest or premium, annualized, over the tranche NAV); a realized return needs a measured history.
        </p>
        <p className="mt-2 text-xs text-[#8a8569]">Funding needs a wallet only, no passport. Stellar Testnet, test tokens.</p>
      </header>

      {!hasV3(manifest) && <p className="text-sm text-[#b5b08f]">V3 vaults are not in this deployment.</p>}

      <div className="grid gap-4 sm:grid-cols-2">
        {(rows.length ? rows : V3_ASSETS.map((asset) => ({ asset, state: null, mine: null }) as Row)).map((r) => (
          <Link key={r.asset.key} href={`/vaults/${r.asset.slug}`} className="rounded-2xl border border-[#4D1212] p-5 hover:border-[#6e2121] space-y-3 block">
            <div className="flex items-baseline justify-between">
              <span className="font-mono text-xl text-[#DCD8B1]">{r.asset.symbol}</span>
              <span className="rounded border border-[#4D1212] px-1.5 py-0.5 text-[10px] uppercase text-[#8a8569]">test token · testnet</span>
            </div>
            {r.error && <p className="text-xs text-rose-300">Unavailable: {r.error}</p>}
            {r.state ? (
              <dl className="grid grid-cols-2 gap-2 text-xs">
                <D k="Senior NAV" v={formatUnits(seniorNav(r.state))} />
                <D k="Free to lend" v={formatUnits(r.state.senior_cash)} />
                <D k="Lent out" v={formatUnits(r.state.senior_receivable)} />
                <D k="Cover free / reserved" v={`${formatUnits(juniorFree(r.state))} / ${formatUnits(r.state.junior_reserved)}`} />
                <D k="Interest / premiums earned" v={`${formatUnits(r.state.interest_received)} / ${formatUnits(r.state.premiums_received)}`} />
                <D k="Losses senior / junior" v={`${formatUnits(r.state.senior_loss)} / ${formatUnits(r.state.junior_loss)}`} />
                <D k="Active loans" v={String(r.state.active_loans)} />
                <D k="Lend APR, indicative" v={!r.yld ? "Unavailable" : r.yld.openLoans === 0 ? "No open loans" : pct(r.yld.seniorGrossAprBps)} />
                <D k="Cover premium run-rate" v={!r.yld ? "Unavailable" : r.yld.openLoans === 0 ? "No open loans" : pct(r.yld.juniorPremiumRateBps)} />
                <D k="Realized return" v="Not enough data" />
                {r.mine && <D k="Your shares (S / J)" v={`${formatUnits(r.mine.senior)} / ${formatUnits(r.mine.junior)}`} />}
              </dl>
            ) : (
              !r.error && <p className="text-xs text-[#8a8569]">Reading the vault...</p>
            )}
            <span className="text-sm text-[#86E8B7]">Lend or cover {r.asset.symbol} →</span>
          </Link>
        ))}
      </div>
    </div>
  );
}

function D({ k, v }: { k: string; v: string }) {
  return (
    <div>
      <dt className="text-[#8a8569]">{k}</dt>
      <dd className="font-mono text-[#DCD8B1]">{v}</dd>
    </div>
  );
}
