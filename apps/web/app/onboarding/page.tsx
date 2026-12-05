"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useAppContext } from "@/components/WalletContext";
import { usePassportStatus } from "@/components/v3/PassportImport";
import { usePassportV3 } from "@/lib/passport-v3";
import { fundWithFriendbot } from "@/lib/demo-access";
import { assetIssuer, fetchBalances, formatUnits, hasV3, type WalletBalances } from "@/lib/v3";
import { BlockArt, Bento, Card, Icon, Mark, Notice, PageHeader, Tag } from "@/components/zui/ui";
import { PassportLoader } from "@/components/zui/PassportLoader";
import { useTourAdvance } from "@/components/zui/tour";
import { zuiToast } from "@/components/zui/Dialog";

/** Only same-site paths, never `//host` or a scheme. */
function safeNext(raw: string | null): string {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//") || raw.includes("\\") || raw.includes(":")) return "/dashboard/borrow";
  return raw;
}

export default function OnboardingPage() {
  const router = useRouter();
  const { manifest, wallet, walletChecked, walletBusy, connectWallet } = useAppContext();
  const passport = usePassportV3();
  const status = usePassportStatus();
  const [next, setNext] = useState("/dashboard/borrow");
  const [balances, setBalances] = useState<WalletBalances | null>(null);
  const [funding, setFunding] = useState(false);
  const [fundErr, setFundErr] = useState<string | null>(null);

  useEffect(() => {
    setNext(safeNext(new URLSearchParams(window.location.search).get("next")));
  }, []);

  const readBalances = useCallback(async () => {
    if (!wallet || !hasV3(manifest)) {
      setBalances(null);
      return;
    }
    try {
      setBalances(await fetchBalances(wallet.address, assetIssuer(manifest)));
    } catch {
      setBalances(null);
    }
  }, [wallet, manifest]);

  useEffect(() => {
    void readBalances();
  }, [readBalances]);

  const fund = async () => {
    if (!wallet) return;
    setFunding(true);
    setFundErr(null);
    try {
      await fundWithFriendbot(wallet.address);
      await readBalances();
      zuiToast("Testnet account funded with test XLM");
    } catch (e) {
      setFundErr(e instanceof Error ? e.message : String(e));
    } finally {
      setFunding(false);
    }
  };

  const walletDone = Boolean(wallet);
  const funded = Boolean(balances?.exists && balances.xlm > 0n);
  const passportReady = Boolean(passport && status && status.rootActive !== false && !status.expired && status.ownerOk);
  useTourAdvance("wallet", walletDone, walletChecked);
  useTourAdvance("faucet", funded, walletChecked && (!wallet || balances !== null));
  useTourAdvance("passport", Boolean(passport), walletChecked);

  const steps = [walletDone, funded, passportReady];
  const done = steps.filter(Boolean).length;
  const ready = walletDone && passportReady;

  return (
    <>
      <PageHeader
        page="onboarding"
        kicker="Workspace / Setup"
        title="Getting started"
        desc="Set up borrowing in three steps: a wallet, test XLM and a credit passport. No account or password."
      />
      <Bento>
        <section className="z-card z-solid c12 z-row">
          <BlockArt />
          <div>
            <small>Setup progress</small>
            <div className="z-huge">
              0{done}
              <span> / 03</span>
            </div>
          </div>
          <div className="z-grow">
            <div className="v13-segments">
              {steps.map((d, i) => (
                <i key={i} className={d ? "done" : ""} />
              ))}
            </div>
            <p>{done === 3 ? "All set. Continue to borrowing." : "Complete each step in any order your wallet allows."}</p>
          </div>
        </section>

        <article className={`z-card z-step c4 ${walletDone ? "is-done" : ""}`} data-tour="ob-wallet">
          <div className="row between">
            <span className="z-no">01</span>
            {walletDone ? <Tag tone="green">Done</Tag> : <Tag>To do</Tag>}
          </div>
          <Mark kind="wallet" />
          <h2>Connect your wallet</h2>
          <p>{wallet ? <span className="z-mono-break">{wallet.address}</span> : "Use Varial set to Stellar Testnet. Signing is blocked on any other network."}</p>
          <button
            type="button"
            className={walletDone ? "small block" : "primary block"}
            onClick={() => void connectWallet()}
            disabled={walletDone || walletBusy || !manifest}
          >
            {walletDone ? "Completed" : walletBusy ? "Connecting…" : "Connect wallet"}
          </button>
        </article>

        <article className={`z-card z-step c4 ${funded ? "is-done" : ""}`} data-tour="ob-faucet">
          <div className="row between">
            <span className="z-no">02</span>
            {funded ? <Tag tone="green">Done</Tag> : <Tag>To do</Tag>}
          </div>
          <Mark kind="vault" />
          <h2>Get test XLM</h2>
          <p>
            {funded && balances
              ? `${formatUnits(balances.xlm)} test XLM in this account. You lock XLM as collateral.`
              : "Friendbot funds a new Testnet account with free test XLM. No real funds move."}
          </p>
          <button type="button" className={funded ? "small block" : "primary block"} onClick={fund} disabled={!wallet || funded || funding}>
            {funded ? "Completed" : funding ? "Funding…" : wallet ? "Fund with Friendbot" : "Connect a wallet first"}
          </button>
          {fundErr && <Notice tone="danger">{fundErr}</Notice>}
        </article>

        <article className={`z-card z-step c4 ${passportReady ? "is-done" : ""}`} data-tour="ob-passport">
          <div className="row between">
            <span className="z-no">03</span>
            {passportReady ? <Tag tone="green">Done</Tag> : passport ? <Tag tone="amber">Check</Tag> : <Tag>To do</Tag>}
          </div>
          <Mark kind="identity" />
          <h2>Load a credit passport</h2>
          <p>Never enter real financial data. The file holds your secret and stays in this browser.</p>
          <PassportLoader compact />
        </article>

        <Card span={8} title="Private by design">
          <p>
            Income, debt, assets and your secret stay in this browser while the proof is made. The chain sees the public signals: credit ID,
            allowance, amount, policy and binding hashes. Passing these steps is not a loan approval; each loan needs its own proof and the
            contracts decide.
          </p>
          {passport && status && !status.ownerOk && <Notice tone="warning">{status.ownerNote}</Notice>}
          {passport && status?.rootActive === false && (
            <Notice tone="warning">The issuer root of this passport is not active. Ask the issuer for a refreshed path.</Notice>
          )}
        </Card>

        <section className="z-card c4 z-center">
          <button type="button" className="primary block" onClick={() => router.push(next)} data-tour="ob-continue">
            Continue to borrowing <Icon name="arrow" />
          </button>
          <small>{ready ? "Your wallet and passport are ready." : "You can browse quotes before finishing setup."}</small>
        </section>
      </Bento>
    </>
  );
}
