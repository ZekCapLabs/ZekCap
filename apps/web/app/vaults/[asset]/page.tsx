"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Wallet } from "lucide-react";
import { useAppContext } from "@/components/WalletContext";
import { TxNotice } from "@/components/v3/LoanActions";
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

  if (!asset) return <p className="text-sm text-[#b5b08f]">Unknown vault. Try /vaults/tusdc.</p>;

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
    try {
      const v = vaultClient(manifest, asset, wallet.address);
      const min = (preview * SLIPPAGE_BPS) / 10_000n;
      const tx =
        mode === "deposit"
          ? await v.deposit({ owner: wallet.address, tranche, amount, min_shares: min })
          : await v.redeem({ owner: wallet.address, tranche, shares: amount, min_assets: min });
      if (tx.simulation && "error" in tx.simulation) throw new Error(String(tx.simulation.error));
      const sent = await tx.signAndSend();
      const out = sent.result.unwrap();
      setMsg({
        text:
          mode === "deposit"
            ? `Deposited ${formatUnits(amount)} ${asset.symbol} for ${formatUnits(out)} shares`
            : `Redeemed ${formatUnits(amount)} shares for ${formatUnits(out)} ${asset.symbol}`,
        txHash: sent.sendTransactionResponse?.hash ?? "",
      });
      setInput("");
      await load();
    } catch (e) {
      setErr(explainV3Error(e));
    } finally {
      setBusy(false);
    }
  };

  const trust = async () => {
    if (!hasV3(manifest) || !wallet) return;
    setBusy(true);
    setErr(null);
    try {
      const hash = await setupAsset(manifest, asset, wallet.address, null, false);
      setMsg({ text: `Added the ${asset.symbol} trustline`, txHash: hash });
      await load();
    } catch (e) {
      setErr(explainV3Error(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <Link href="/vaults" className="text-sm text-[#86E8B7] underline underline-offset-4">All vaults</Link>
      <header>
        <h1 className="font-display text-3xl font-semibold text-[#DCD8B1]">{asset.symbol} vault</h1>
        <p className="mt-1 text-xs text-[#8a8569]">{asset.name}: a project-issued test token on Stellar Testnet, not the real asset.</p>
      </header>
      {err && <p role="alert" className="text-sm text-rose-300">{err}</p>}
      <TxNotice msg={msg} />

      {state && (
        <dl className="grid gap-3 rounded-2xl border border-[#4D1212] p-5 text-sm sm:grid-cols-2">
          <R k="Senior free / lent" v={`${formatUnits(state.senior_cash)} / ${formatUnits(state.senior_receivable)}`} />
          <R k="Senior shares" v={formatUnits(state.senior_shares)} />
          <R k="Cover cash / reserved" v={`${formatUnits(state.junior_cash)} / ${formatUnits(state.junior_reserved)}`} />
          <R k="Cover shares" v={formatUnits(state.junior_shares)} />
          <R k="Interest / premiums earned" v={`${formatUnits(state.interest_received)} / ${formatUnits(state.premiums_received)}`} />
          <R k="Losses senior / cover" v={`${formatUnits(state.senior_loss)} / ${formatUnits(state.junior_loss)}`} />
        </dl>
      )}

      {state && (
        <section className="rounded-2xl border border-[#4D1212] p-5 text-sm space-y-3">
          <h2 className="font-display text-base font-semibold text-[#DCD8B1]">Rates</h2>
          <dl className="grid gap-3 sm:grid-cols-2">
            <R k="Lend, indicative gross APR" v={yld === null ? "Loading..." : yld === "error" ? "Unavailable" : yld.openLoans === 0 ? "No open loans" : pct(yld.seniorGrossAprBps)} />
            <R k="Cover, premium run-rate" v={yld === null ? "Loading..." : yld === "error" ? "Unavailable" : yld.openLoans === 0 ? "No open loans" : pct(yld.juniorPremiumRateBps)} />
            <R k="Realized net return, either tranche" v="Not enough data" />
            <R k="Open loans counted" v={yld && yld !== "error" ? `${yld.openLoans} (last ${yld.scanned} loan IDs read)` : "?"} />
          </dl>
          <p className="text-xs text-[#8a8569]">
            Indicative APR = fixed interest of the open loans, annualized over each loan&apos;s term, divided by senior NAV (cash plus principal lent,
            at par). The cover run-rate does the same with the premiums of open reserves over cover cash; those premiums were already paid in when
            each loan opened. Neither is a promise: rates change with every loan, and losses come off first. A realized return needs a measured
            time series, which this vault does not have yet.
          </p>
        </section>
      )}

      {wallet && (
        <dl className="grid gap-3 rounded-2xl border border-[#4D1212] p-5 text-sm sm:grid-cols-2">
          <R k="Your senior shares" v={`${formatUnits(shares.s)} ≈ ${value.s !== null ? formatUnits(value.s) : "?"} ${asset.symbol}`} />
          <R k="Your cover shares" v={`${formatUnits(shares.j)} ≈ ${value.j !== null ? formatUnits(value.j) : "?"} ${asset.symbol}`} />
          <R k="Wallet" v={held?.trustline ? `${formatUnits(held.balance)} ${asset.symbol}` : "no trustline"} />
        </dl>
      )}

      <section className="rounded-2xl border border-[#4D1212] bg-[#4D1212]/20 p-5 space-y-4">
        <div className="flex flex-wrap gap-2">
          {([
            [Tranche.Senior, "Lend (senior)"],
            [Tranche.Junior, "Cover (junior, first loss)"],
          ] as const).map(([t, label]) => (
            <button key={label} onClick={() => setTranche(t)} aria-pressed={tranche === t} className={`rounded-lg border px-3 py-1.5 text-sm ${tranche === t ? "border-[#86E8B7] text-[#86E8B7]" : "border-[#4D1212] text-[#b5b08f]"}`}>
              {label}
            </button>
          ))}
          <span className="mx-2 w-px bg-[#4D1212]" />
          {(["deposit", "redeem"] as const).map((m) => (
            <button key={m} onClick={() => setMode(m)} aria-pressed={mode === m} className={`rounded-lg border px-3 py-1.5 text-sm ${mode === m ? "border-[#86E8B7] text-[#86E8B7]" : "border-[#4D1212] text-[#b5b08f]"}`}>
              {m === "deposit" ? "Deposit" : "Withdraw"}
            </button>
          ))}
        </div>
        <label className="block">
          <span className="text-sm text-[#DCD8B1]">
            {mode === "deposit"
              ? `Amount, ${asset.symbol}`
              : `Shares to redeem (you hold ${formatUnits(myShares)}; withdrawable now ${maxNow !== null ? formatUnits(maxNow) : "?"})`}
          </span>
          <input value={input} onChange={(e) => setInput(e.target.value)} inputMode="decimal" className="mt-2 w-full rounded-lg border border-[#4D1212] bg-[#140708] px-4 py-3 font-mono text-lg text-[#DCD8B1] focus:border-[#86E8B7] focus:outline-none" />
        </label>
        {mode === "redeem" && maxNow !== null && maxNow > 0n && (
          <button type="button" onClick={() => setInput(formatUnits(maxNow, 7, 7).replace(/,/g, ""))} className="text-xs text-[#86E8B7] underline underline-offset-4">
            Use the maximum withdrawable now
          </button>
        )}
        <p className="text-sm text-[#b5b08f]">
          {preview === null ? "Enter an amount for a preview." : mode === "deposit" ? `About ${formatUnits(preview)} shares at the current share price.` : `About ${formatUnits(preview)} ${asset.symbol}. Free cash in this tranche: ${free !== null ? formatUnits(free) : "?"}.`}
        </p>
        {illiquid && <p className="text-sm text-amber-200">Not enough free cash right now: the rest is lent out or held as reserve. Try a smaller amount later.</p>}
        {needAck && (
          <label className="flex gap-2 text-xs text-amber-100">
            <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />
            I understand the cover tranche pays first when a loan is sold below what it owes, and its reserved cash cannot be withdrawn while
            loans are open.
          </label>
        )}
        {!wallet ? (
          <button onClick={connectWallet} disabled={walletBusy} className="w-full rounded-lg bg-[#86E8B7] px-5 py-3 text-sm font-semibold text-[#140708] inline-flex items-center justify-center gap-2">
            <Wallet aria-hidden="true" className="h-4 w-4" /> Connect wallet
          </button>
        ) : held && !held.trustline ? (
          <button onClick={trust} disabled={busy} className="w-full rounded-lg border border-[#86E8B7]/60 px-5 py-3 text-sm text-[#86E8B7]">
            {busy ? "Waiting for signature..." : `Add the ${asset.symbol} trustline first`}
          </button>
        ) : (
          <button
            onClick={submit}
            disabled={busy || !amount || preview === null || illiquid || (needAck && !ack)}
            className="w-full rounded-lg bg-[#86E8B7] hover:bg-[#9ef0c6] disabled:opacity-40 px-5 py-3 text-sm font-semibold text-[#140708]"
          >
            {busy ? "Simulating, then waiting for signature..." : mode === "deposit" ? "Deposit" : "Withdraw"}
          </button>
        )}
        <p className="text-xs text-[#8a8569]">The transaction refuses if the result is more than 0.5% worse than this preview. Nothing is final until it confirms.</p>
      </section>
      {manifest && (
        <a className="text-xs text-[#86E8B7] underline underline-offset-4" target="_blank" rel="noopener noreferrer" href={explorerContract(manifest.contracts[asset.vault].contractId)}>
          Vault contract on Stellar Expert
        </a>
      )}
    </div>
  );
}

function R({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-[#8a8569]">{k}</dt>
      <dd className="font-mono text-right text-[#DCD8B1]">{v}</dd>
    </div>
  );
}
