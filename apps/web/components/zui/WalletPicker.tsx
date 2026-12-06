"use client";

import React, { useEffect, useState } from "react";
import { useAppContext } from "../WalletContext";
import { detectWallet, getWalletOptions, prefetchKitCode, type WalletId, type WalletOption } from "../../lib/wallet";
import { ZDialog } from "./Dialog";
import { Icon, Notice, Tag } from "./ui";

type Option = Omit<WalletOption, "available">;
/** undefined: still checking. Only extensions need a check; web and QR wallets are always usable. */
type Detected = Partial<Record<WalletId, boolean>>;

/** Phone apps that can pair over WalletConnect (the list shown inside the QR modal). */
const PHONE_APPS = [
  { name: "Varial", icon: "https://stellar.creit.tech/wallet-icons/varial.png" },
  { name: "LOBSTR", icon: "https://stellar.creit.tech/wallet-icons/lobstr.png" },
  { name: "Scopuly", icon: "https://scopuly.com/img/logo/icon.png" },
];

/** Row title: makes the extension vs phone app difference visible. */
function label(o: Option): string {
  if (o.id === "wallet_connect") return "Phone wallet (QR)";
  if (o.kind === "extension") return `${o.name} extension`;
  return o.name;
}

function hint(o: Option, installed: boolean | undefined): string {
  if (o.id === "wallet_connect") {
    return "Varial, LOBSTR or Scopuly app on your phone. Scan the QR code; on a phone the app opens directly.";
  }
  if (o.kind === "web") return o.capabilities.mobile ? "Web wallet, works on desktop and phone" : "Web wallet in a popup";
  return installed === undefined ? "Browser extension on this computer · checking…" : "Browser extension on this computer · installed";
}

/** Wallet selection modal. Opened by connectWallet() from anywhere in the app. */
export function WalletPicker() {
  const { walletPickerOpen, closeWalletPicker, selectWallet, walletError, wallet } = useAppContext();
  const [options] = useState<Option[]>(() => getWalletOptions());
  const [detected, setDetected] = useState<Detected>({});
  const [pending, setPending] = useState<WalletId | null>(null);

  // The list renders at once. Each extension is checked on its own in the background and only
  // changes its own row; nothing here loads the kit or contacts WalletConnect.
  useEffect(() => {
    if (!walletPickerOpen) {
      setPending(null);
      return;
    }
    let live = true;
    prefetchKitCode();
    for (const o of options) {
      if (o.kind !== "extension") continue;
      void detectWallet(o.id).then((ok) => {
        if (live) setDetected((d) => ({ ...d, [o.id]: ok }));
      });
    }
    return () => {
      live = false;
    };
  }, [walletPickerOpen, options]);

  const pick = async (id: WalletId) => {
    setPending(id);
    try {
      await selectWallet(id);
    } finally {
      setPending((p) => (p === id ? null : p));
    }
  };

  return (
    <ZDialog open={walletPickerOpen} title={wallet ? "Switch wallet" : "Connect a wallet"} onClose={closeWalletPicker}>
      <div className="stack z-wallet-picker">
        {wallet && (
          <small>
            Connected: {wallet.walletName} · <span style={{ wordBreak: "break-all" }}>{wallet.address}</span>. Your credit identity
            follows the Stellar account, not the wallet app.
          </small>
        )}
        {walletError && <Notice tone="warning">{walletError}</Notice>}
        {options.map((o) => {
          const installed = o.kind === "extension" ? detected[o.id] : true;
          if (installed === false) {
            return (
              <a
                key={o.id}
                className="wallet-choice"
                href={o.url}
                target="_blank"
                rel="noopener noreferrer"
                data-wallet={o.id}
                style={{ opacity: 0.7 }}
              >
                <span className="wallet-icon">
                  <img src={o.icon} alt="" width={26} height={26} style={{ borderRadius: 6, filter: "grayscale(1)" }} />
                </span>
                <span>
                  <strong>{label(o)}</strong>
                  <small>Not installed in this browser. Get {o.name}, then reload this page</small>
                </span>
                <Icon name="external" />
              </a>
            );
          }
          return (
            <button
              key={o.id}
              type="button"
              className="wallet-choice"
              onClick={() => void pick(o.id)}
              aria-busy={pending === o.id}
              data-wallet={o.id}
            >
              <span className="wallet-icon">
                <img src={o.icon} alt="" width={26} height={26} style={{ borderRadius: 6 }} />
              </span>
              <span>
                <strong>
                  {label(o)} {wallet?.walletKind === o.id && <Tag tone="green">connected</Tag>}
                </strong>
                <small>
                  {pending === o.id ? "Opening the wallet… approve it there, or pick another wallet." : hint(o, installed)}
                </small>
                {o.id === "wallet_connect" && (
                  <span style={{ display: "flex", gap: 6, marginTop: 6 }} aria-label="Supported phone apps">
                    {PHONE_APPS.map((app) => (
                      <img key={app.name} src={app.icon} alt={app.name} title={app.name} width={18} height={18} style={{ borderRadius: 5 }} />
                    ))}
                  </span>
                )}
              </span>
              <Icon name="arrow" />
            </button>
          );
        })}
        <small>
          Stellar Testnet only. ZekCap never asks for a seed phrase or secret key, and every signature is checked against
          the transaction it built before anything is sent.
        </small>
      </div>
    </ZDialog>
  );
}
