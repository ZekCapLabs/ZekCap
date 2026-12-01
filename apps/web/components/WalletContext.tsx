"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import {
  loadDeploymentManifest,
  type DeploymentManifest,
} from "../lib/manifest";
import {
  connectFreighterTestnet,
  readActiveWalletIfAuthorized,
  type WalletConnection,
} from "../lib/wallet";
import { fetchAuthoritativeLedgerEpoch, fetchZusdBalance } from "../lib/rpc";
import { getEpochClockStatus } from "../lib/amounts";
import {
  loadLocalCredential,
  saveLocalCredential,
  type LocalBrowserCredential,
} from "../lib/passport";

interface AppContextValue {
  manifest: DeploymentManifest | null;
  manifestError: string | null;
  wallet: WalletConnection | null;
  walletBusy: boolean;
  walletError: string | null;
  zusdBalance: bigint | null;
  ledgerEpoch: bigint;
  ledgerSeq: number | null;
  secondsToUtcMidnight: number;
  nearEpochBoundary: boolean;
  passport: LocalBrowserCredential | null;
  connectWallet: () => Promise<void>;
  disconnectWallet: () => void;
  refreshWalletState: () => Promise<void>;
  setPassport: (cred: LocalBrowserCredential | null) => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export function WalletProvider({ children }: { children: React.ReactNode }) {
  const [manifest, setManifest] = useState<DeploymentManifest | null>(null);
  const [manifestError, setManifestError] = useState<string | null>(null);
  const [wallet, setWallet] = useState<WalletConnection | null>(null);
  const [walletBusy, setWalletBusy] = useState(false);
  const [walletError, setWalletError] = useState<string | null>(null);
  const [zusdBalance, setZusdBalance] = useState<bigint | null>(null);
  const [ledgerSeq, setLedgerSeq] = useState<number | null>(null);
  const [clock, setClock] = useState(() => getEpochClockStatus());
  const [passport, setPassportState] = useState<LocalBrowserCredential | null>(null);

  const setPassport = useCallback((cred: LocalBrowserCredential | null) => {
    saveLocalCredential(cred);
    setPassportState(cred);
  }, []);

  const refreshClockAndEpoch = useCallback(async () => {
    setClock(getEpochClockStatus());
    try {
      const info = await fetchAuthoritativeLedgerEpoch();
      setLedgerSeq(info.ledgerSeq);
      setClock((prev) => ({ ...prev, epoch: info.epoch }));
    } catch {
      // Fallback gracefully to local UTC clock if Horizon rate-limits
    }
  }, []);

  const refreshBalance = useCallback(
    async (man: DeploymentManifest, addr: string) => {
      try {
        const bal = await fetchZusdBalance(man, addr);
        setZusdBalance(bal);
      } catch {
        setZusdBalance(null);
      }
    },
    []
  );

  useEffect(() => {
    setPassportState(loadLocalCredential());
    let active = true;
    (async () => {
      try {
        const man = await loadDeploymentManifest();
        if (!active) return;
        setManifest(man);
        const existingWallet = await readActiveWalletIfAuthorized(man.networkPassphrase);
        if (!active) return;
        if (existingWallet) {
          setWallet(existingWallet);
          await refreshBalance(man, existingWallet.address);
        }
      } catch (err: unknown) {
        if (!active) return;
        setManifestError(err instanceof Error ? err.message : String(err));
      }
    })();

    refreshClockAndEpoch();
    const id = setInterval(() => {
      setClock(getEpochClockStatus());
    }, 15_000);
    return () => {
      active = false;
      clearInterval(id);
    };
  }, [refreshBalance, refreshClockAndEpoch]);

  const connectWallet = useCallback(async () => {
    if (!manifest) return;
    setWalletBusy(true);
    setWalletError(null);
    try {
      const conn = await connectFreighterTestnet(manifest.networkPassphrase);
      setWallet(conn);
      await refreshBalance(manifest, conn.address);
    } catch (err: unknown) {
      setWalletError(err instanceof Error ? err.message : String(err));
    } finally {
      setWalletBusy(false);
    }
  }, [manifest, refreshBalance]);

  const disconnectWallet = useCallback(() => {
    setWallet(null);
    setZusdBalance(null);
    setWalletError(null);
  }, []);

  const refreshWalletState = useCallback(async () => {
    if (!manifest || !wallet) return;
    await Promise.all([refreshBalance(manifest, wallet.address), refreshClockAndEpoch()]);
  }, [manifest, wallet, refreshBalance, refreshClockAndEpoch]);

  return (
    <AppContext.Provider
      value={{
        manifest,
        manifestError,
        wallet,
        walletBusy,
        walletError,
        zusdBalance,
        ledgerEpoch: clock.epoch,
        ledgerSeq,
        secondsToUtcMidnight: clock.secondsToUtcMidnight,
        nearEpochBoundary: clock.nearBoundary,
        passport,
        connectWallet,
        disconnectWallet,
        refreshWalletState,
        setPassport,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useAppContext() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error("useAppContext must be used inside WalletProvider");
  return ctx;
}
