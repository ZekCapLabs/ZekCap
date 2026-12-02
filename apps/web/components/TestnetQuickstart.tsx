"use client";

import React, { useCallback, useEffect, useState } from "react";
import { ArrowRight, CheckCircle2, Circle } from "lucide-react";
import { useAppContext } from "./WalletContext";
import {
  TEST_ZUSD_AMOUNT,
  buyTestZusd,
  fetchAccountStatus,
  fundWithFriendbot,
  type AccountStatus,
} from "../lib/demo-access";
import { formatZusd, parseZusdInput, shortenHash } from "../lib/amounts";
import { MIN_READY_ZUSD } from "../lib/funnel";

type Busy = "fund" | "zusd" | null;

function Step({
  stepNum,
  done,
  waitingLabel,
  title,
  detail,
  children,
}: {
  stepNum: number;
  done: boolean;
  waitingLabel?: string;
  title: string;
  detail: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <li className="flex flex-col sm:flex-row sm:items-center gap-3 py-3">
      <div className="flex items-start gap-3 flex-1 min-w-0">
        {done ? (
          <CheckCircle2 aria-label="Done" className="h-4 w-4 mt-0.5 shrink-0 text-[#86E8B7]" />
        ) : (
          <Circle aria-label="Not done" className="h-4 w-4 mt-0.5 shrink-0 text-[#8a8569]/60" />
        )}
        <div className="min-w-0">
          <div className="text-sm text-[#DCD8B1]">
            <span className="font-mono text-xs text-[#8a8569] mr-1.5">{stepNum}.</span>
            {title}
          </div>
          <div className="text-xs text-[#b5b08f] break-words">{detail}</div>
        </div>
      </div>
      {children ? (
        children
      ) : !done && waitingLabel ? (
        <span className="shrink-0 rounded-md border border-[#321a1c] bg-[#0b0809] px-2.5 py-1 text-[11px] font-mono text-[#8a8569]">
          {waitingLabel}
        </span>
      ) : null}
    </li>
  );
}

const BUTTON =
  "shrink-0 rounded-lg bg-[#86E8B7] hover:bg-[#9ef0c6] disabled:opacity-40 px-3.5 py-2 text-xs font-semibold text-[#140708] transition-colors";

const BUTTON_SECONDARY =
  "shrink-0 rounded-lg border border-[#4D1212] bg-[#130c0d] hover:border-[#86E8B7]/60 disabled:opacity-40 px-3.5 py-2 text-xs font-medium text-[#DCD8B1] transition-colors";

export function TestnetQuickstart() {
  const {
    manifest,
    wallet,
    walletBusy,
    connectWallet,
    zusdBalance,
    refreshWalletState,
  } = useAppContext();
  const [account, setAccount] = useState<AccountStatus | null>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);
  const [txHash, setTxHash] = useState<string | null>(null);

  const address = wallet?.address;
  const refreshAccount = useCallback(async () => {
    if (!manifest || !address) {
      setAccount(null);
      return;
    }
    try {
      setAccount(await fetchAccountStatus(manifest, address));
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [manifest, address]);

  useEffect(() => {
    setTxHash(null);
    setError(null);
    void refreshAccount();
  }, [refreshAccount]);

  const run = async (kind: Exclude<Busy, null>, action: () => Promise<void>) => {
    if (busy) return;
    setBusy(kind);
    setError(null);
    try {
      await action();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const handleFund = () =>
    run("fund", async () => {
      if (!address) return;
      await fundWithFriendbot(address);
      await refreshAccount();
    });

  const handleBuy = () =>
    run("zusd", async () => {
      if (!manifest || !address) return;
      const res = await buyTestZusd(manifest, address);
      setTxHash(res.txHash);
      await Promise.all([refreshAccount(), refreshWalletState()]);
    });

  const funded = Boolean(account?.exists);
  const hasZusd = zusdBalance !== null && zusdBalance >= MIN_READY_ZUSD;
  const ready = Boolean(wallet) && funded && hasZusd;
  const current = !wallet ? "wallet" : !funded ? "fund" : !hasZusd ? "zusd" : "ready";

  if (ready && wallet) {
    return (
      <section
        aria-labelledby="quickstart-title"
        className="rounded-xl border border-[#86E8B7]/30 bg-[#130c0d]/85 px-4 py-3 sm:px-5 flex flex-wrap items-center justify-between gap-3"
      >
        <div className="flex items-center gap-2.5 text-xs">
          <CheckCircle2 aria-label="Done" className="h-4 w-4 shrink-0 text-[#86E8B7]" />
          <span id="quickstart-title" className="text-[#DCD8B1]">
            Wallet <span className="font-mono">{shortenHash(wallet.address, 6, 4)}</span> funded · Balance{" "}
            <span className="font-mono text-[#86E8B7]">
              {zusdBalance !== null ? formatZusd(zusdBalance) : "..."}
            </span>
          </span>
        </div>
        <button onClick={handleBuy} disabled={busy !== null} className={BUTTON_SECONDARY}>
          {busy === "zusd"
            ? "Buying..."
            : `Get ${formatZusd(parseZusdInput(TEST_ZUSD_AMOUNT), { maxFractionDigits: 0 })}`}
        </button>
      </section>
    );
  }

  const nextActionText =
    current === "wallet"
      ? "Connect your Varial Testnet wallet first."
      : current === "fund"
        ? "Click Get test XLM so your wallet can pay Stellar fees."
        : "Click Get 10,000 ZUSD to receive test collateral.";

  return (
    <section
      aria-labelledby="quickstart-title"
      className="rounded-xl border border-[#4D1212] bg-[#4D1212]/20 p-4 sm:p-6"
    >
      <h2 id="quickstart-title" className="font-display text-lg font-semibold text-[#DCD8B1]">
        Wallet &amp; test collateral
      </h2>
      <p className="text-xs text-[#b5b08f] mt-1">
        Free test money on Stellar Testnet for signing and collateralizing your loan (requires Varial set to Testnet).
      </p>

      <div className="mt-3 rounded-lg border border-[#86E8B7]/35 bg-[#0b0809] px-3 py-2 text-xs text-[#DCD8B1] flex items-center gap-2">
        <ArrowRight className="h-3.5 w-3.5 text-[#86E8B7] shrink-0" />
        <span>
          <strong className="text-[#86E8B7] font-semibold">Next action: </strong>
          {nextActionText}
        </span>
      </div>

      <ol className="mt-3 divide-y divide-[#321a1c]">
        <Step
          stepNum={1}
          done={Boolean(wallet)}
          title="Connect wallet"
          detail={wallet ? shortenHash(wallet.address, 6, 6) : "Varial, network Testnet"}
        >
          {current === "wallet" && (
            <button onClick={connectWallet} disabled={walletBusy || !manifest} className={BUTTON}>
              {walletBusy ? "Connecting..." : "Connect wallet"}
            </button>
          )}
        </Step>
        <Step
          stepNum={2}
          done={funded}
          waitingLabel="Connect wallet first"
          title="Get test XLM"
          detail={funded ? "Account exists on Testnet" : "Friendbot sends 10,000 test XLM for fees"}
        >
          {current === "fund" && account && (
            <button onClick={handleFund} disabled={busy !== null} className={BUTTON}>
              {busy === "fund" ? "Requesting..." : "Get test XLM"}
            </button>
          )}
        </Step>
        <Step
          stepNum={3}
          done={hasZusd}
          waitingLabel={!wallet ? "Connect wallet first" : "Get test XLM first"}
          title="Get test ZUSD for collateral"
          detail={
            txHash ? (
              <a
                href={`https://stellar.expert/explorer/testnet/tx/${txHash}`}
                target="_blank"
                rel="noopener noreferrer"
                className="text-[#86E8B7] underline"
              >
                Bought in {shortenHash(txHash, 8, 6)}
              </a>
            ) : zusdBalance !== null && wallet ? (
              `Balance ${formatZusd(zusdBalance)}`
            ) : (
              "One signature: adds the ZUSD trustline and buys 10,000 ZUSD for 2 test XLM"
            )
          }
        >
          {(current === "zusd" || hasZusd) && wallet && (
            <button
              onClick={handleBuy}
              disabled={busy !== null}
              className={hasZusd ? BUTTON_SECONDARY : BUTTON}
            >
              {busy === "zusd"
                ? "Buying..."
                : `Get ${formatZusd(parseZusdInput(TEST_ZUSD_AMOUNT), { maxFractionDigits: 0 })}`}
            </button>
          )}
        </Step>
      </ol>

      {error && (
        <p role="alert" className="mt-2 text-xs text-[#f5d0cc] break-words">
          {error}
        </p>
      )}
    </section>
  );
}
