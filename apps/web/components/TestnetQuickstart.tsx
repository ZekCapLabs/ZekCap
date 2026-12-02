"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { CheckCircle2, Circle } from "lucide-react";
import { useAppContext } from "./WalletContext";
import {
  TEST_ZUSD_AMOUNT,
  buyTestZusd,
  fetchAccountStatus,
  fundWithFriendbot,
  isPublicDemoPassport,
  pickDemoPassport,
  type AccountStatus,
} from "../lib/demo-access";
import { formatZusd, parseZusdInput, shortenHash } from "../lib/amounts";
import { MIN_READY_ZUSD } from "../lib/funnel";

type Busy = "fund" | "zusd" | "passport" | null;

function Step({
  done,
  title,
  detail,
  children,
}: {
  done: boolean;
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
          <div className="text-sm text-[#DCD8B1]">{title}</div>
          <div className="text-xs text-[#b5b08f] break-words">{detail}</div>
        </div>
      </div>
      {children}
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
    passport,
    setPassport,
    ledgerEpoch,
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

  const handlePassport = () =>
    run("passport", async () => {
      if (!manifest) return;
      const choice = await pickDemoPassport(manifest, ledgerEpoch);
      setPassport(choice.credential);
    });

  const funded = Boolean(account?.exists);
  const hasZusd = zusdBalance !== null && zusdBalance >= MIN_READY_ZUSD;
  const hasPassport = passport?.mode === "issuer_imported";
  const ready = Boolean(wallet) && hasZusd && hasPassport;
  // Only the first unfinished step offers an action, so there is always one thing to do.
  const current = !wallet ? "wallet" : !funded ? "fund" : !hasZusd ? "zusd" : !hasPassport ? "passport" : "ready";

  return (
    <section
      aria-labelledby="quickstart-title"
      className="rounded-xl border border-[#4D1212] bg-[#4D1212]/20 p-4 sm:p-6"
    >
      <h2 id="quickstart-title" className="font-display text-lg font-semibold text-[#DCD8B1]">
        Four things to have
      </h2>
      <p className="text-xs text-[#b5b08f] mt-1">
        Everything here is free test money. You need the Freighter browser extension set to Testnet.
      </p>

      <ol className="mt-3 divide-y divide-[#321a1c]">
        <Step
          done={Boolean(wallet)}
          title="Connect wallet"
          detail={wallet ? shortenHash(wallet.address, 6, 6) : "Freighter, network Testnet"}
        >
          {current === "wallet" && (
            <button onClick={connectWallet} disabled={walletBusy || !manifest} className={BUTTON}>
              {walletBusy ? "Connecting..." : "Connect wallet"}
            </button>
          )}
        </Step>
        <Step
          done={funded}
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
          done={hasZusd}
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
        <Step
          done={hasPassport}
          title="Load a demo passport"
          detail={
            isPublicDemoPassport(passport)
              ? `${passport?.envelope.subjectRef}, synthetic data, public secret`
              : hasPassport
                ? "Your own issuer passport is loaded"
                : "A made-up borrower with income of 8,000 and a limit of 10,000"
          }
        >
          {current === "passport" && (
            <button onClick={handlePassport} disabled={busy !== null || !manifest} className={BUTTON}>
              {busy === "passport" ? "Loading..." : "Use demo passport"}
            </button>
          )}
        </Step>
      </ol>

      {isPublicDemoPassport(passport) && (
        <p className="mt-2 text-xs text-[#DCD8B1]/85">
          Demo passports are public: anyone can read their data and secret, and all visitors share
          their credit limits. A real passport stays only in your browser.
        </p>
      )}
      {error && (
        <p role="alert" className="mt-2 text-xs text-[#f5d0cc] break-words">
          {error}
        </p>
      )}
      {ready && (
        <Link
          href="/borrow"
          className="mt-4 block rounded-lg bg-[#86E8B7] hover:bg-[#9ef0c6] px-5 py-3.5 text-center font-display text-base font-semibold text-[#140708] transition-colors"
        >
          Continue to borrow
        </Link>
      )}
    </section>
  );
}
