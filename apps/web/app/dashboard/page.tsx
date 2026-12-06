"use client";

import React, { useMemo, useRef } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { SurplusClaims } from "@/components/v3/SurplusClaims";
import { useAppContext } from "@/components/WalletContext";
import { usePassportV3 } from "@/lib/passport-v3";
import { isOpen, useV3Account, type LoanRow } from "@/lib/v3-account";
import { TIERS, fmtDate, formatUnits, hasV3, tierGates } from "@/lib/v3";
import { ArrowLink, Bar, BlockArt, Bento, Card, Coin, Gem, Icon, Kpi, Kv, Mark, Notice, PageHeader } from "@/components/zui/ui";
import { usdWhole, utilizationPct, useVaultStates } from "@/components/zui/data";
import { useCountUp } from "@/components/zui/useZuiMotion";
import { LoanChart } from "@/components/zui/LoanChart";

const loanHref = (r: LoanRow) => `/dashboard/loans/${r.asset.slug}-${r.loan.id}`;

export default function DashboardPage() {
  const router = useRouter();
  const { manifest, wallet, walletBusy, connectWallet } = useAppContext();
  const passport = usePassportV3();
  const account = useV3Account(manifest, wallet?.address ?? null, passport);
  const vaults = useVaultStates(manifest);

  const open = account.loans.filter((r) => isOpen(r.loan));
  const gates = useMemo(() => tierGates(account.history), [account.history]);
  const allowance = passport ? BigInt(passport.envelope.attributes.allowance) : null;
  const used = account.riskUsd ?? open.reduce((s, r) => s + r.loan.booked_usd, 0n);
  const available = allowance !== null ? (allowance > used ? allowance - used : 0n) : null;
  const usedPct = allowance && allowance > 0n ? Math.min(100, Number((used * 10_000n) / allowance) / 100) : 0;
  const alerts = open.filter((r) => r.health && (r.health.liquidatable || r.health.overdue));
  const h = account.history;
  const qualifying = h ? h.qualifying_count : 0;
  const qualifiedUsd = h ? h.qualified_principal_usd : 0n;

  const hugeRef = useRef<HTMLDivElement>(null);
  const availableText = available !== null ? usdWhole(available) : "—";
  useCountUp(hugeRef, available !== null ? Number(available / 1_000_000n) : 0, (v) => `$${Math.round(v).toLocaleString("en-US")}`, availableText);

  const next = !wallet
    ? {
        title: "Connect your wallet",
        text: "Use any supported Stellar wallet on Testnet. ZekCap never asks for a seed phrase.",
        label: walletBusy ? "Connecting…" : "Connect wallet",
        mark: "wallet",
        run: () => void connectWallet(),
      }
    : !passport
      ? {
          title: "Set up your passport",
          text: "Load your credit passport, or a public demo one, to unlock borrowing.",
          label: "Open Getting started",
          mark: "identity",
          run: () => router.push("/onboarding"),
        }
      : open.length === 0
        ? {
            title: "Take your first loan",
            text: "Lock XLM, prove eligibility in this browser and borrow one of four test assets.",
            label: "Borrow an asset",
            mark: "proof",
            run: () => router.push("/dashboard/borrow"),
          }
        : {
            title: "Review your passport",
            text: "See your tier progress and what the next tier needs.",
            label: "Manage passport",
            mark: "identity",
            run: () => router.push("/profile"),
          };

  const chartLoans = [...account.loans].sort((a, b) => Number(a.loan.opened_at - b.loan.opened_at)).slice(-15);

  return (
    <>
      <PageHeader
        page="dashboard"
        kicker={`Workspace / ${wallet ? `${wallet.address.slice(0, 4)}…${wallet.address.slice(-4)}` : "Not connected"}`}
        title="Overview"
        desc="Your credit, positions and next step in one view."
        actions={<ArrowLink href="/dashboard/history">Account activity</ArrowLink>}
      />
      {!wallet && <Notice>Connect a Stellar wallet on Testnet to see your credit tier, shared USD limit, and open loans.</Notice>}
      {wallet && !hasV3(manifest) && <Notice tone="warning">V3 markets are not in this deployment.</Notice>}
      {account.error && <Notice tone="danger">Could not read the chain: {account.error}</Notice>}
      {alerts.length > 0 && (
        <Notice tone="warning">
          {alerts.length} loan{alerts.length > 1 ? "s need" : " needs"} attention: past due or below the maintenance level.{" "}
          <Link href="/dashboard/loans">Open My loans</Link>
        </Notice>
      )}
      {wallet && <SurplusClaims />}
      <Bento>
        <section className="z-card z-solid c8" data-tour="dash-credit">
          <BlockArt />
          <small>Available shared credit{allowance === null ? " · passport needed" : ""}</small>
          <div className="z-huge" ref={hugeRef}>
            {availableText}
          </div>
          <div className="z-meter" role="img" aria-label={`${usedPct.toFixed(1)} percent of shared credit used`}>
            {allowance && allowance > 0n
              ? open.map((r, i) => (
                  <i
                    key={`${r.asset.key}-${r.loan.id}`}
                    className={`m${i % 3}`}
                    style={{ width: `${Math.min(100, Number((r.loan.booked_usd * 10_000n) / allowance) / 100)}%` }}
                    title={`${r.asset.symbol} #${r.loan.id}`}
                  />
                ))
              : null}
          </div>
          <div className="row between z-meter-key">
            <span>{usedPct.toFixed(1)}% used</span>
            <span>{allowance !== null ? `${usdWhole(allowance)} allowance from your passport` : "Allowance comes from your passport"}</span>
          </div>
          <div className="row wrap z-actions">
            <button type="button" className="z-invert" onClick={() => router.push("/dashboard/borrow")}>
              Borrow an asset <Icon name="arrow" />
            </button>
            <Link className="z-onsolid" href="/dashboard/loans">
              Manage loans <Icon name="arrow" />
            </Link>
          </div>
        </section>
        <Card span={4} title="Your next step">
          <div className="z-next">
            <Mark kind={next.mark} />
            <h3>{next.title}</h3>
            <p>{next.text}</p>
            <button type="button" className="primary block" onClick={next.run} disabled={!wallet && walletBusy}>
              {next.label}
            </button>
          </div>
        </Card>
        <Kpi span={4} label="Outstanding principal" value={usdWhole(open.reduce((s, r) => s + r.loan.booked_usd, 0n))} desc="USD booked at origination" shape="circle" />
        <Kpi span={4} label="Active positions" value={String(open.length).padStart(2, "0")} desc="Across four lending markets, max 8" shape="square" />
        <Kpi span={4} label="Qualifying repayments" value={String(qualifying).padStart(2, "0")} desc={h ? "From the controller ledger" : "Needs a passport"} shape="triangle" />
        <Card span={7} title="Active positions" side={<ArrowLink href="/dashboard/loans">View all</ArrowLink>}>
          {open.length ? (
            <div className="v10-position-list">
              {open.map((r) => (
                <Link className="v10-position" key={`${r.asset.key}-${r.loan.id}`} href={loanHref(r)}>
                  <span className="row">
                    <Coin symbol={r.asset.symbol} big />
                    <span>
                      <strong>{r.asset.symbol}</strong>
                      <small>
                        #{r.loan.id.toString()} · {TIERS[r.loan.tier_id]?.name}
                      </small>
                    </span>
                  </span>
                  <span>
                    <small>Principal</small>
                    <strong>{formatUnits(r.loan.principal)}</strong>
                  </span>
                  <span>
                    <small>Due date</small>
                    <strong>{fmtDate(r.loan.due_at)}</strong>
                  </span>
                  <Icon name="arrow" />
                </Link>
              ))}
            </div>
          ) : (
            <p className="empty">
              {account.loading ? "Reading four markets…" : "No active positions."} {!account.loading && <Link href="/dashboard/borrow">Explore borrowing</Link>}
            </p>
          )}
        </Card>
        <Card span={5} title="Credit progression" side={<small>From your on-chain record</small>} className="z-progress">
          <div className="tier-track">
            {gates.map((g, i) => (
              <div className={`tier-point ${g.unlocked ? "unlocked" : ""}`} key={g.tier.id} title={g.reason ?? undefined}>
                <Gem i={i} />
                <strong>{Number(g.tier.terms.collateralBps) / 100}%</strong>
                <small>{g.tier.name}</small>
                <small>{g.unlocked ? "Eligible" : "Locked"}</small>
              </div>
            ))}
          </div>
          <Kv k="Qualifying repayments" v={`${qualifying} / 10`} />
          <Bar pct={(qualifying / 10) * 100} />
          <Kv k="Qualifying USD volume" v={`${usdWhole(qualifiedUsd)} / >$1,000`} />
          <Bar pct={Number(qualifiedUsd / 10_000n) / 10} />
          <small>Sapphire needs 10 on-time loans and more than $1,000 repaid. Each loan still needs a valid proof and passport checks.</small>
        </Card>
        <Card span={8} title="Credit activity" side={<small>Your loans, USD booked</small>}>
          <LoanChart rows={chartLoans} />
        </Card>
        <Card span={4} title="Market access" side={<ArrowLink href="/vaults">Vaults</ArrowLink>}>
          <div className="z-list">
            {vaults.map((v) => {
              const u = utilizationPct(v.state);
              return (
                <Link key={v.asset.key} href={`/vaults/${v.asset.slug}`}>
                  <Coin symbol={v.asset.symbol} />
                  <span>
                    <strong>{v.asset.symbol}</strong>
                    <Bar pct={u ?? 0} />
                  </span>
                  <small>{u === null ? (v.error ? "n/a" : "…") : `${u.toFixed(0)}%`}</small>
                </Link>
              );
            })}
          </div>
          <small>Senior vault utilization, live</small>
        </Card>
      </Bento>
    </>
  );
}
