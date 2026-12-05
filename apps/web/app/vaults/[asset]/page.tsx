"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { useAppContext } from "@/components/WalletContext";
import { TxNotice } from "@/components/v3/LoanActions";
import { useTxFlow } from "@/components/v3/TxModals";
import { ArrowLink, BlockArt, Card, Coin, Icon, Kv, Notice, NumberControl, PageHeader } from "@/components/zui/ui";
import { unitsToUsd, usdWhole, useAssetPrices, utilizationPct } from "@/components/zui/data";
import { extractSentTxHash } from "@/lib/v3-tx";
import {
  Tranche,
  assetBySlug,
  assetIssuer,
  explainV3Error,
  explorerContract,
  fetchBalances,
  formatUnits,
  hasV3,
  maxRedeemableShares,
  parseUnits,
  setupAsset,
  vaultClient,
  vaultYield,
  type VaultState,
  type VaultYield,
  type WalletBalances,
} from "@/lib/v3";

const SLIPPAGE_BPS = 9_950n;

export default function VaultPage() {
  const params = useParams<{ asset: string }>();
  const asset = assetBySlug(params.asset ?? "");
  const { manifest, wallet, walletBusy, connectWallet } = useAppContext();
  const flow = useTxFlow();
  const prices = useAssetPrices(manifest);
  const [tranche, setTranche] = useState<Tranche>(Tranche.Senior);
  const [mode, setMode] = useState<"deposit" | "redeem">("deposit");
  const [input, setInput] = useState("");
  const [ack, setAck] = useState(false);
  const [state, setState] = useState<VaultState | null>(null);
  const [yld, setYld] = useState<VaultYield | null | "error">(null);
  const [shares, setShares] = useState<{ s: bigint; j: bigint }>({ s: 0n, j: 0n });
  const [value, setValue] = useState<{ s: bigint | null; j: bigint | null }>({ s: null, j: null });
  const [preview, setPreview] = useState<bigint | null>(null);
  const [bal, setBal] = useState<WalletBalances | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ text: string; txHash: string } | null>(null);

  const load = useCallback(async () => {
    if (!hasV3(manifest) || !asset) return;
    const v = vaultClient(manifest, asset);
    const st = (await v.get_state()).result;
    setState(st);
    vaultYield(manifest, asset, st).then(setYld).catch(() => setYld("error"));
    if (wallet) {
      const [s, j, b] = await Promise.all([
        v.get_position({ owner: wallet.address, tranche: Tranche.Senior }).then((r) => r.result),
        v.get_position({ owner: wallet.address, tranche: Tranche.Junior }).then((r) => r.result),
        fetchBalances(wallet.address, assetIssuer(manifest)),
      ]);
      setShares({ s, j });
      setBal(b);
      const val = async (t: Tranche, n: bigint) => {
        if (n === 0n) return 0n;
        const r = (await v.preview_redeem({ tranche: t, shares: n })).result;
        return r.isOk() ? r.unwrap() : null;
      };
      setValue({ s: await val(Tranche.Senior, s), j: await val(Tranche.Junior, j) });
    }
  }, [manifest, asset, wallet]);

  useEffect(() => {
    load().catch((e) => setErr(explainV3Error(e)));
  }, [load]);

  const amount = (() => {
    try {
      return input ? parseUnits(input, 7) : null;
    } catch {
      return null;
    }
  })();

  useEffect(() => {
    setPreview(null);
    if (!hasV3(manifest) || !asset || !amount) return;
    const v = vaultClient(manifest, asset);
    const p = mode === "deposit" ? v.preview_deposit({ tranche, amount }) : v.preview_redeem({ tranche, shares: amount });
    p.then((r) => setPreview(r.result.isOk() ? r.result.unwrap() : null)).catch(() => setPreview(null));
  }, [manifest, asset, amount, mode, tranche]);

  if (!asset)
    return (
      <PageHeader
        page="vaults"
        kicker="Liquidity"
        title="Unknown vault"
        desc="Try one of the four markets."
        actions={
          <ArrowLink href="/vaults">
            All markets
          </ArrowLink>
        }
      />
    );

  const held = bal?.assets[asset.key];
  const free = state ? (tranche === Tranche.Senior ? state.senior_cash : state.junior_cash - state.junior_reserved) : null;
  const myShares = tranche === Tranche.Senior ? shares.s : shares.j;
  const maxNow =
    state && free !== null
      ? tranche === Tranche.Senior
        ? maxRedeemableShares(myShares, state.senior_shares, state.senior_cash + state.senior_receivable, free)
        : maxRedeemableShares(myShares, state.junior_shares, state.junior_cash, free)
      : null;
  const pct = (bps: bigint | null) => (bps === null ? "Unavailable" : `${(Number(bps) / 100).toFixed(2)}%`);
  const illiquid = mode === "redeem" && preview !== null && free !== null && preview > free;
  const needAck = tranche === Tranche.Junior && mode === "deposit";

  const submit = async () => {
    if (!hasV3(manifest) || !wallet || !amount || preview === null) return;
    setBusy(true);
    setErr(null);
    const trancheLabel = tranche === Tranche.Senior ? "Senior lend" : "Junior cover";
    const actionVerb = mode === "deposit" ? "Deposit" : "Withdraw";
    try {
      await flow.run({
        title: `${actionVerb} ${asset.symbol} (${trancheLabel})`,
        summary: [
          { label: "Vault", value: `${asset.symbol} vault` },
          { label: "Tranche", value: trancheLabel },
          {
            label: mode === "deposit" ? "Amount to deposit" : "Shares to redeem",
            value: mode === "deposit" ? `${formatUnits(amount)} ${asset.symbol}` : `${formatUnits(amount)} shares`,
          },
          {
            label: "Expected output",
            value: mode === "deposit" ? `≈ ${formatUnits(preview)} shares` : `≈ ${formatUnits(preview)} ${asset.symbol}`,
          },
        ],
        steps: [
          `Simulate ${mode} against ${asset.symbol} vault contract`,
          "Sign transaction in wallet",
          "Confirm tranche shares settlement on Stellar",
        ],
        execute: async (advance) => {
          const v = vaultClient(manifest, asset, wallet.address);
          const min = (preview * SLIPPAGE_BPS) / 10_000n;
          const tx =
            mode === "deposit"
              ? await v.deposit({ owner: wallet.address, tranche, amount, min_shares: min })
              : await v.redeem({ owner: wallet.address, tranche, shares: amount, min_assets: min });
          if (tx.simulation && "error" in tx.simulation) throw new Error(String(tx.simulation.error));
          advance(1, "Waiting for wallet signature…");
          const sent = await tx.signAndSend();
          const out = sent.result.unwrap();
          advance(2, "Confirming vault settlement on Stellar Testnet…");
          const txHash = extractSentTxHash(sent, tx);
          const text =
            mode === "deposit"
              ? `Deposited ${formatUnits(amount)} ${asset.symbol} for ${formatUnits(out)} shares`
              : `Redeemed ${formatUnits(amount)} shares for ${formatUnits(out)} ${asset.symbol}`;
          setMsg({ text, txHash });
          setInput("");
          await load();
          return {
            title: `${trancheLabel} ${mode === "deposit" ? "deposit" : "withdrawal"} receipt`,
            serial: `STELLAR TESTNET · ${asset.symbol} ${trancheLabel.toUpperCase()}`,
            headline:
              mode === "deposit"
                ? `Deposited ${formatUnits(amount)} ${asset.symbol}`
                : `Withdrew ${formatUnits(out)} ${asset.symbol}`,
            rows: [
              { label: "Vault market", value: `${asset.symbol} vault` },
              { label: "Capital tranche", value: trancheLabel },
              {
                label: mode === "deposit" ? "Amount deposited" : "Shares redeemed",
                value: mode === "deposit" ? `${formatUnits(amount)} ${asset.symbol}` : `${formatUnits(amount)} shares`,
              },
              {
                label: mode === "deposit" ? "LP shares minted" : "Assets received",
                value: mode === "deposit" ? `${formatUnits(out)} shares` : `${formatUnits(out)} ${asset.symbol}`,
              },
            ],
            txHash,
            recordedAt: new Date().toLocaleString(),
            note: "Protected by 0.5% slippage guard against the quoted share preview.",
            completedTitle: `${actionVerb} transaction complete`,
            completedSteps: [
              `${actionVerb} simulated against vault contract`,
              "Signed in wallet & submitted to Stellar",
              `Settled on-chain (${trancheLabel})`,
            ],
            toastText: text,
            primaryHref: "/dashboard/history",
            primaryLabel: "View Activity",
          };
        },
      });
    } finally {
      setBusy(false);
    }
  };

  const trust = async () => {
    if (!hasV3(manifest) || !wallet) return;
    setBusy(true);
    setErr(null);
    try {
      await flow.run({
        title: `Adding ${asset.symbol} trustline`,
        summary: [
          { label: "Asset", value: asset.symbol },
          { label: "Action", value: "Enable Stellar SAC trustline" },
        ],
        steps: [
          `Build ${asset.symbol} changeTrust transaction`,
          "Sign in wallet",
          "Confirm trustline on Stellar",
        ],
        execute: async (advance) => {
          advance(1, "Waiting for wallet signature…");
          const hash = await setupAsset(manifest, asset, wallet.address, null, false);
          advance(2, "Confirming trustline on Stellar Testnet…");
          const text = `Added the ${asset.symbol} trustline`;
          setMsg({ text, txHash: hash });
          await load();
          return {
            title: `${asset.symbol} trustline receipt`,
            serial: `STELLAR TESTNET · TRUSTLINE / ${asset.symbol}`,
            headline: `Enabled ${asset.symbol} trustline`,
            rows: [{ label: "Asset", value: asset.symbol }],
            txHash: hash,
            recordedAt: new Date().toLocaleString(),
            note: "Your wallet can now receive and deposit this asset on Stellar Testnet.",
            completedTitle: "Trustline enabled",
            completedSteps: ["Built Stellar trustline transaction", "Signed in wallet & settled on-chain"],
            toastText: text,
          };
        },
      });
    } finally {
      setBusy(false);
    }
  };

  const price = prices[asset.key] ?? null;
  const nav = state ? state.senior_cash + state.senior_receivable : null;
  const util = utilizationPct(state);
  const rate = (bps: bigint | null) => (yld === null ? "Loading…" : yld === "error" ? "Unavailable" : yld.openLoans === 0 ? "No open loans" : pct(bps));

  return (
    <>
      <PageHeader
        page="vaults"
        kicker={`Liquidity / ${asset.name}`}
        title={`${asset.symbol} vault`}
        desc={`${asset.name}: a project-issued test token on Stellar Testnet, not the real asset. Review the vault and choose a capital role.`}
        actions={
          <ArrowLink href="/vaults">
            All markets
          </ArrowLink>
        }
      />
      {err && <Notice tone="danger">{err}</Notice>}
      <TxNotice msg={msg} />
      <div className="bento">
        <div className="c7 z-stack">
          <section className="z-card z-solid c12">
            <BlockArt />
            <div className="row">
              <Coin symbol={asset.symbol} big />
              <small>Senior net asset value</small>
            </div>
            <div className="z-huge">
              {nav !== null ? formatUnits(nav) : "…"}
              <span> {asset.symbol}</span>
            </div>
            <div className="z-meter">
              <i className="m0" style={{ width: `${util ?? 0}%` }} />
            </div>
            <div className="row between z-meter-key">
              <span>{util === null ? "Reading the vault…" : `${util.toFixed(1)}% lent out`}</span>
              <span>
                {state ? `${formatUnits(state.senior_cash)} ${asset.symbol} free to lend` : ""}
                {nav !== null && price ? ` · ${usdWhole(unitsToUsd(nav, price, asset.decimals))} NAV at oracle price` : ""}
              </span>
            </div>
          </section>

          <Card span={12} title="Capital structure" side={<small>Conceptual · not actual allocation</small>}>
            <svg viewBox="0 0 520 155" className="capital-art" role="img" aria-label="First-loss ordering: junior cover absorbs losses before senior lending">
              <rect y="8" width="325" height="52" fill="var(--accent)" />
              <rect x="325" y="8" width="195" height="52" fill="var(--pop)" />
              <text x="18" y="39" fill="var(--on-accent)" fontSize="15">
                Senior lend
              </text>
              <text x="341" y="39" fill="var(--on-pop)" fontSize="15">
                Junior cover
              </text>
              <path d="M425 73v24H95m12 -8-12 8 12 8" stroke="var(--accent)" strokeWidth="2" fill="none" />
              <text y="127" fill="var(--muted)" fontSize="12">
                First losses: junior cover, then senior if exhausted.
              </text>
            </svg>
            <Notice tone="warning">Returns are not guaranteed. Withdrawals depend on unreserved cash.</Notice>
          </Card>

          <Card span={12} title="Liquidity context" side={<small>Live from the vault contract</small>}>
            {state ? (
              <>
                <Kv k="Senior free / lent" v={`${formatUnits(state.senior_cash)} / ${formatUnits(state.senior_receivable)}`} />
                <Kv k="Senior shares" v={formatUnits(state.senior_shares)} />
                <Kv k="Cover cash / reserved" v={`${formatUnits(state.junior_cash)} / ${formatUnits(state.junior_reserved)}`} />
                <Kv k="Cover shares" v={formatUnits(state.junior_shares)} />
                <Kv k="Interest / premiums earned" v={`${formatUnits(state.interest_received)} / ${formatUnits(state.premiums_received)}`} />
                <Kv k="Losses senior / cover" v={`${formatUnits(state.senior_loss)} / ${formatUnits(state.junior_loss)}`} />
                <Kv k="Lend, indicative gross APR" v={rate(yld && yld !== "error" ? yld.seniorGrossAprBps : null)} />
                <Kv k="Cover, premium run-rate" v={rate(yld && yld !== "error" ? yld.juniorPremiumRateBps : null)} />
                <Kv k="Realized net return, either tranche" v="Not enough data" />
                <Kv k="Open loans counted" v={yld && yld !== "error" ? `${yld.openLoans} (last ${yld.scanned} loan IDs read)` : "?"} />
                <small>
                  Indicative APR = fixed interest of the open loans, annualized over each loan&apos;s term, divided by senior NAV (cash plus
                  principal lent, at par). The cover run-rate does the same with the premiums of open reserves over cover cash; those premiums
                  were paid in when each loan opened. Neither is a promise: rates change with every loan, and losses come off first.
                </small>
              </>
            ) : (
              <p className="empty">Reading the vault…</p>
            )}
            {manifest && (
              <a className="v13-link" target="_blank" rel="noopener noreferrer" href={explorerContract(manifest.contracts[asset.vault].contractId)}>
                Vault contract on Stellar Expert <Icon name="external" />
              </a>
            )}
          </Card>
        </div>

        <aside className="z-card c5 z-quote">
          <div className="z-head">
            <h2>Manage liquidity</h2>
          </div>
          <small>Capital role</small>
          <div className="tabs">
            {(
              [
                [Tranche.Senior, "Senior lend"],
                [Tranche.Junior, "Junior cover"],
              ] as const
            ).map(([t, label]) => (
              <button key={label} type="button" className={tranche === t ? "selected" : ""} aria-pressed={tranche === t} onClick={() => setTranche(t)}>
                {label}
              </button>
            ))}
          </div>
          <p>
            {tranche === Tranche.Senior
              ? "Supply capital for borrower loans and earn their fixed interest after losses."
              : "Provide first-loss capital for the lower-collateral tiers and earn their cover premium."}
          </p>
          <div className="tabs">
            {(["deposit", "redeem"] as const).map((m) => (
              <button key={m} type="button" className={mode === m ? "selected" : ""} aria-pressed={mode === m} onClick={() => setMode(m)}>
                {m === "deposit" ? "Deposit" : "Withdraw"}
              </button>
            ))}
          </div>
          <div className="field">
            <label htmlFor="vaultAmount">
              {mode === "deposit"
                ? `Amount (${asset.symbol})`
                : `Shares to redeem (you hold ${formatUnits(myShares)}; withdrawable now ${maxNow !== null ? formatUnits(maxNow) : "?"})`}
            </label>
            <NumberControl id="vaultAmount" value={input} onChange={setInput} step={mode === "deposit" ? 10 : 1} label="liquidity amount" />
          </div>
          {mode === "redeem" && maxNow !== null && maxNow > 0n && (
            <button type="button" className="ghost small" onClick={() => setInput(formatUnits(maxNow, 7, 7).replace(/,/g, ""))}>
              Use the maximum withdrawable now
            </button>
          )}
          <Kv
            k="Preview"
            v={
              preview === null
                ? "Enter an amount"
                : mode === "deposit"
                  ? `≈ ${formatUnits(preview)} shares`
                  : `≈ ${formatUnits(preview)} ${asset.symbol}`
            }
          />
          {mode === "redeem" && <Kv k="Free cash in this tranche" v={free !== null ? formatUnits(free) : "?"} />}
          {wallet && (
            <>
              <Kv k="Your senior shares" v={`${formatUnits(shares.s)} ≈ ${value.s !== null ? formatUnits(value.s) : "?"} ${asset.symbol}`} />
              <Kv k="Your cover shares" v={`${formatUnits(shares.j)} ≈ ${value.j !== null ? formatUnits(value.j) : "?"} ${asset.symbol}`} />
              <Kv k="Wallet" v={held?.trustline ? `${formatUnits(held.balance)} ${asset.symbol}` : "No trustline"} />
            </>
          )}
          {illiquid && <Notice tone="warning">Not enough free cash right now: the rest is lent out or held as reserve. Try a smaller amount later.</Notice>}
          {needAck && (
            <label className="z-check">
              <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />
              <span>
                I understand the cover tranche pays first when a loan is sold below what it owes, and its reserved cash cannot be withdrawn while
                loans are open.
              </span>
            </label>
          )}
          {!wallet ? (
            <button type="button" className="primary block" onClick={connectWallet} disabled={walletBusy}>
              <Icon name="wallet" /> Connect wallet
            </button>
          ) : held && !held.trustline ? (
            <button type="button" className="block" onClick={trust} disabled={busy}>
              {busy ? "Waiting for signature…" : `Add the ${asset.symbol} trustline first`}
            </button>
          ) : (
            <button
              type="button"
              className="primary block"
              onClick={submit}
              disabled={busy || !amount || preview === null || illiquid || (needAck && !ack)}
            >
              {busy ? "Simulating, then waiting for signature…" : mode === "deposit" ? "Deposit" : "Withdraw"}
            </button>
          )}
          <small>The transaction refuses if the result is more than 0.5% worse than this preview. Nothing is final until it confirms.</small>
        </aside>
      </div>
    </>
  );
}
