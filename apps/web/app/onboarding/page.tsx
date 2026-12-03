"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, Circle, Wallet } from "lucide-react";
import { useAppContext } from "@/components/WalletContext";
import { PassportImport, usePassportStatus } from "@/components/v3/PassportImport";
import { usePassportV3 } from "@/lib/passport-v3";

/** Only same-site paths, never `//host` or a scheme. */
function safeNext(raw: string | null): string {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//") || raw.includes("\\") || raw.includes(":")) return "/dashboard";
  return raw;
}

export default function OnboardingPage() {
  const router = useRouter();
  const { manifest, wallet, walletBusy, walletError, connectWallet } = useAppContext();
  const passport = usePassportV3();
  const status = usePassportStatus();
  const [next, setNext] = useState("/dashboard");

  useEffect(() => {
    setNext(safeNext(new URLSearchParams(window.location.search).get("next")));
  }, []);

  const steps = [
    { done: Boolean(wallet), label: "Wallet connected on Stellar Testnet" },
    { done: Boolean(passport), label: "Passport imported and checked locally" },
    { done: Boolean(status && status.rootActive && !status.expired), label: "Issuer root active on-chain, passport not expired" },
    { done: Boolean(status && status.ownerOk), label: "Passport usable from this wallet" },
  ];
  const ready = steps.every((s) => s.done);

  return (
    <div className="max-w-2xl mx-auto space-y-8">
      <header>
        <p className="font-mono text-xs uppercase tracking-[0.12em] text-[#86E8B7]">Get started</p>
        <h1 className="mt-2 font-display text-3xl font-semibold text-[#DCD8B1]">Set up borrowing</h1>
        <p className="mt-2 text-sm text-[#b5b08f]">
          Two things: a wallet and a passport. No account or password. Each loan still needs its own proof and the
          contracts decide; passing these steps is not a loan approval.
        </p>
      </header>

      <ol className="space-y-2">
        {steps.map((s) => (
          <li key={s.label} className="flex items-center gap-2 text-sm">
            {s.done ? <CheckCircle2 aria-hidden="true" className="h-4 w-4 text-[#86E8B7]" /> : <Circle aria-hidden="true" className="h-4 w-4 text-[#4D1212]" />}
            <span className={s.done ? "text-[#DCD8B1]" : "text-[#8a8569]"}>{s.label}</span>
          </li>
        ))}
      </ol>

      <section className="rounded-2xl border border-[#4D1212] p-5 space-y-3">
        <h2 className="text-sm font-medium text-[#DCD8B1]">1. Wallet</h2>
        {wallet ? (
          <p className="font-mono text-xs text-[#b5b08f] break-all">{wallet.address}</p>
        ) : (
          <button onClick={connectWallet} disabled={walletBusy} className="rounded-lg bg-[#86E8B7] px-4 py-2.5 text-sm font-semibold text-[#140708] inline-flex items-center gap-2">
            <Wallet aria-hidden="true" className="h-4 w-4" /> {walletBusy ? "Connecting..." : "Connect wallet"}
          </button>
        )}
        {walletError && <p role="alert" className="text-sm text-rose-300">{walletError}</p>}
        <p className="text-xs text-[#8a8569]">
          ZekCap never asks for a seed phrase. Signing is blocked unless the wallet is on {manifest?.networkPassphrase ?? "Stellar Testnet"}.
        </p>
      </section>

      <section className="rounded-2xl border border-[#4D1212] p-5 space-y-3">
        <h2 className="text-sm font-medium text-[#DCD8B1]">2. Passport (schema 3)</h2>
        <PassportImport />
      </section>

      <button
        onClick={() => router.push(next)}
        disabled={!ready}
        className="w-full rounded-lg bg-[#86E8B7] hover:bg-[#9ef0c6] disabled:opacity-40 px-5 py-3 text-sm font-semibold text-[#140708]"
      >
        {ready ? "Continue" : "Finish the steps above"}
      </button>
      {!ready && wallet && (
        <button onClick={() => router.push("/dashboard")} className="w-full text-sm text-[#8a8569] underline underline-offset-4">
          Skip to the dashboard (repay and manage open loans without a passport)
        </button>
      )}
    </div>
  );
}
