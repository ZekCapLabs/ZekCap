"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useAppContext } from "@/components/WalletContext";
import { TIERS, Tranche, V3_ASSETS, formatUnits, hasV3, vaultClient, vaultYield, withTimeout, type V3AssetInfo, type VaultState, type VaultYield } from "@/lib/v3";
import { BlockArt, Bento, Card, Coin, Icon, Mark, Notice, PageHeader } from "@/components/zui/ui";
import { unitsToUsd, usdWhole, useAssetPrices, utilizationPct } from "@/components/zui/data";
import { COINS } from "@/components/zui/art";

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
type Sort = "default" | "nav" | "util" | "liquidity";

export default function VaultsPage() {
  const { manifest, wallet } = useAppContext();
  const prices = useAssetPrices(manifest);
  const [rows, setRows] = useState<Row[]>(() => V3_ASSETS.map((asset) => ({ asset, state: null, mine: null })));
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<Sort>("default");

  useEffect(() => {
    if (!hasV3(manifest)) return;
    let live = true;
    V3_ASSETS.forEach(async (asset, idx) => {
      try {
        const v = vaultClient(manifest, asset);
        const state = (await withTimeout(v.get_state(), 10_000, `${asset.symbol} vault`)).result;
        let mine: { senior: bigint; junior: bigint } | null = null;
        if (wallet) {
          const [s, j] = await Promise.all([
            withTimeout(v.get_position({ owner: wallet.address, tranche: Tranche.Senior }), 8_000, `${asset.symbol} senior pos`),
            withTimeout(v.get_position({ owner: wallet.address, tranche: Tranche.Junior }), 8_000, `${asset.symbol} junior pos`),
          ]);
          mine = { senior: s.result, junior: j.result };
        }
        const yld = await vaultYield(manifest, asset, state).catch(() => null);
        if (live) setRows((prev) => prev.map((r, i) => (i === idx ? { asset, state, mine, yld } : r)));
      } catch (e) {
        const err = e instanceof Error ? e.message : String(e);
        if (live) setRows((prev) => prev.map((r, i) => (i === idx ? { asset, state: null, mine: null, error: err } : r)));
      }
    });
    return () => {
      live = false;
    };
  }, [manifest, wallet]);

  // USD view of each vault through the market's oracle price; null until both are read
  const navUsd = useMemo(
    () => rows.map((r) => (r.state && prices[r.asset.key] ? unitsToUsd(seniorNav(r.state), prices[r.asset.key]!, r.asset.decimals) : null)),
    [rows, prices]
  );
  const freeUsd = useMemo(
    () => rows.map((r) => (r.state && prices[r.asset.key] ? unitsToUsd(r.state.senior_cash, prices[r.asset.key]!, r.asset.decimals) : null)),
    [rows, prices]
  );
  const allNav = navUsd.every((v) => v !== null);
  const totalNav = navUsd.reduce<bigint>((s, v) => s + (v ?? 0n), 0n);
  const totalFree = freeUsd.reduce<bigint>((s, v) => s + (v ?? 0n), 0n);
  const weightedUtil = allNav && totalNav > 0n ? 100 - Number((totalFree * 10_000n) / totalNav) / 100 : null;

  const shown = useMemo(() => {
    const list = rows
      .map((r, i) => ({ r, i }))
      .filter(({ r }) => `${r.asset.symbol} ${r.asset.name}`.toLowerCase().includes(q.trim().toLowerCase()));
    if (sort === "default") return list;
    const metric = ({ r, i }: { r: Row; i: number }) =>
      sort === "nav" ? Number(navUsd[i] ?? -1n) : sort === "liquidity" ? Number(freeUsd[i] ?? -1n) : (utilizationPct(r.state) ?? -1);
    return [...list].sort((a, b) => metric(b) - metric(a));
  }, [rows, q, sort, navUsd, freeUsd]);

  const aprs = TIERS.map((t) => Number(t.terms.aprBps) / 100);
  const prem = TIERS.filter((t) => t.terms.guaranteeAprBps > 0n).map((t) => Number(t.terms.guaranteeAprBps) / 100);

  return (
    <>
      <PageHeader
        page="vaults"
        kicker="Borrow & earn / Liquidity"
        title="Liquidity markets"
        desc="Fund a vault: four independent test markets, each with a senior and a junior tranche. Funding needs a wallet only, no passport."
      />
      {!hasV3(manifest) && manifest && <Notice tone="warning">V3 vaults are not in this deployment.</Notice>}
      <Bento>
        <section className="z-card z-solid c8">
          <BlockArt />
          <small>Combined senior vault NAV, at oracle prices</small>
          <div className="z-huge">{allNav ? usdWhole(totalNav) : "…"}</div>
          <div className="z-meter" role="img" aria-label="Senior NAV by vault">
            {allNav && totalNav > 0n
              ? rows.map((r, i) => (
                  <i
                    key={r.asset.key}
                    title={`${r.asset.symbol}: ${usdWhole(navUsd[i] ?? 0n)}`}
                    style={{ width: `${Number(((navUsd[i] ?? 0n) * 10_000n) / totalNav) / 100}%`, background: COINS[r.asset.symbol]?.color }}
                  />
                ))
              : null}
          </div>
          <div className="v13-market-legend">
            {rows.map((r) => (
              <span key={r.asset.key}>
                <i style={{ background: COINS[r.asset.symbol]?.color }} />
                {r.asset.symbol}
              </span>
            ))}
          </div>
        </section>
        <section className="z-card c4 z-facts one">
          <div>
            <small>Free to lend, all vaults</small>
            <strong>{allNav ? usdWhole(totalFree) : "…"}</strong>
          </div>
          <div>
            <small>NAV-weighted utilization</small>
            <strong>{weightedUtil === null ? "…" : `${weightedUtil.toFixed(1)}%`}</strong>
          </div>
          <div>
            <small>Markets / tranches each</small>
            <strong>04 / 02</strong>
          </div>
        </section>

        <Card span={12} title="Market directory" side={<small>Testnet values</small>}>
          <div className="v10-market-filter">
            <label htmlFor="marketSearch" className="v10-search-label">
              <Icon name="search" />
              <input id="marketSearch" type="search" placeholder="Find an asset" aria-label="Find a market" value={q} onChange={(e) => setQ(e.target.value)} />
            </label>
            <label className="v10-sort-label" htmlFor="marketSort">
              Sort by{" "}
              <select id="marketSort" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
                <option value="default">Default</option>
                <option value="nav">NAV · high to low</option>
                <option value="util">Utilization · high to low</option>
                <option value="liquidity">Liquidity · high to low</option>
              </select>
            </label>
          </div>
          <div className="z-markets" id="v10-markets" data-tour="vaults-grid">
            {shown.map(({ r }) => {
              const s = r.state;
              const y = r.yld;
              const rate = (v: bigint | null | undefined) => (!y ? (s ? "Unavailable" : null) : y.openLoans === 0 ? "No open loans" : pct(v ?? null));
              const stat = (k: string, v: string | null) => (
                <div key={k}>
                  <small>{k}</small>
                  <b className={v === null ? "z-vault-missing" : ""}>{v ?? "—"}</b>
                </div>
              );
              return (
                <Link
                  key={r.asset.key}
                  className="z-market z-vault-entry"
                  data-market-row={r.asset.symbol}
                  href={`/vaults/${r.asset.slug}`}
                  style={{ "--tok": COINS[r.asset.symbol]?.color } as React.CSSProperties}
                >
                  <div className="z-vault-heading">
                    <span className="z-vault-identity">
                      <Coin symbol={r.asset.symbol} big />
                      <span>
                        <strong>{r.asset.symbol}</strong>
                        <small>{r.asset.name}</small>
                      </span>
                    </span>
                    <span className="z-vault-test">
                      <i />
                      Testnet
                    </span>
                  </div>
                  <div className="z-vault-lead">
                    <small>Senior NAV</small>
                    <div className={`z-vault-number ${s ? "" : "z-vault-missing"}`}>{s ? formatUnits(seniorNav(s)) : "—"}</div>
                    <span className="z-vault-caption">{s ? "Test token units" : r.error ? "Vault figures unavailable" : "Reading the vault…"}</span>
                  </div>
                  <div className="vault-stats z-vault-liquidity">
                    {stat("Free to lend", s ? formatUnits(s.senior_cash) : null)}
                    {stat("Lent out", s ? formatUnits(s.senior_receivable) : null)}
                    {stat("Cover free / reserved", s ? `${formatUnits(juniorFree(s))} / ${formatUnits(s.junior_reserved)}` : null)}
                    {stat("Active loans", s ? String(s.active_loans) : null)}
                  </div>
                  <div className="z-vault-performance">
                    <span className="z-vault-subhead">Returns & risk</span>
                    <div className="vault-stats">
                      {stat("Lend APR, indicative", rate(y?.seniorGrossAprBps))}
                      {stat("Cover premium run-rate", rate(y?.juniorPremiumRateBps))}
                      {stat("Interest / premiums earned", s ? `${formatUnits(s.interest_received)} / ${formatUnits(s.premiums_received)}` : null)}
                      {stat("Losses senior / junior", s ? `${formatUnits(s.senior_loss)} / ${formatUnits(s.junior_loss)}` : null)}
                      {stat("Realized return", s ? "Not enough data" : null)}
                      {r.mine && stat("Your shares (S / J)", `${formatUnits(r.mine.senior)} / ${formatUnits(r.mine.junior)}`)}
                    </div>
                  </div>
                  <span className="z-vault-cta">
                    <span>Lend or cover {r.asset.symbol}</span>
                    <span className="z-vault-arrow">
                      <Icon name="arrow" />
                    </span>
                  </span>
                </Link>
              );
            })}
          </div>
          {shown.length === 0 && <div className="empty">No matching markets. Try a different asset.</div>}
          <small>
            Test tokens have no market value. Indicative rates come from the loans open right now, annualized over the tranche NAV; a realized
            return needs a measured history. A dash means the vault could not be read.
          </small>
        </Card>

        <section className="z-card c6 z-role">
          <Mark kind="vault" />
          <div>
            <h2>Senior lending</h2>
            <p>
              Funds loans and earns their fixed interest ({Math.min(...aprs)}% to {Math.max(...aprs)}% APR by tier) after losses. Withdrawals
              depend on free cash.
            </p>
          </div>
        </section>
        <section className="z-card c6 z-role">
          <Mark kind="cover" />
          <div>
            <h2>Junior cover</h2>
            <p>
              Holds the reserve for the lower-collateral tiers, earns their cover premium ({prem.join("% or ")}% APR) and takes the first loss
              before senior lending.
            </p>
          </div>
        </section>
      </Bento>
    </>
  );
}
