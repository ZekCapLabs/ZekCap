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
  loadSessionCredential,
  purgeLegacyLocalStorageCredential,
  saveSessionCredential,
  type LocalBrowserCredential,
} from "../lib/passport";

export type AppMode = "demo" | "production";

const APP_MODE_STORAGE_KEY = "zekcap_app_mode_v1";
const ENV_DEFAULT_MODE: AppMode =
  process.env.NEXT_PUBLIC_APP_MODE === "production" ? "production" : "demo";
const ENV_LOCK_MODE = process.env.NEXT_PUBLIC_LOCK_APP_MODE === "true";

interface AppContextValue {
  appMode: AppMode;
  setAppMode: (mode: AppMode) => void;
  modeLocked: boolean;
  manifest: DeploymentManifest | null;
  manifestError: string | null;
  wallet: WalletConnection | null;
  walletBusy: boolean;
  walletError: string | null;
  zusdBalance: bigint | null;
  ledgerEpoch: bigint;
  ledgerTimestampSec: number;
  ledgerSeq: number | null;
  secondsToUtcMidnight: number;
  nearEpochBoundary: boolean;
  passport: LocalBrowserCredential | null;
  sessionPersistEnabled: boolean;
  activeLoanCount: number;
  setActiveLoanCount: (count: number) => void;
  setSessionPersistEnabled: (enabled: boolean) => void;
  connectWallet: () => Promise<void>;
  disconnectWallet: () => void;
  refreshWalletState: () => Promise<void>;
  setPassport: (cred: LocalBrowserCredential | null, persistSession?: boolean) => void;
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
  const [ledgerTimestampSec, setLedgerTimestampSec] = useState<number>(() =>
    Math.floor(Date.now() / 1000)
  );
  const [clock, setClock] = useState(() => getEpochClockStatus());
  const [passport, setPassportState] = useState<LocalBrowserCredential | null>(null);
  const [sessionPersistEnabled, setSessionPersistEnabledState] = useState(false);
  const [activeLoanCount, setActiveLoanCount] = useState(0);
  const [appMode, setAppModeState] = useState<AppMode>(ENV_DEFAULT_MODE);

  const setAppMode = useCallback((next: AppMode) => {
    if (ENV_LOCK_MODE) return;
    setAppModeState(next);
    if (typeof window !== "undefined") {
      try {
        window.sessionStorage.setItem(APP_MODE_STORAGE_KEY, next);
      } catch {
        // Ignore restricted storage contexts
      }
    }
  }, []);

  const setPassport = useCallback(
    (cred: LocalBrowserCredential | null, persistSession?: boolean) => {
      const keepSession = persistSession ?? sessionPersistEnabled;
      saveSessionCredential(cred, keepSession);
      setPassportState(cred);
    },
    [sessionPersistEnabled]
  );

  const setSessionPersistEnabled = useCallback(
    (enabled: boolean) => {
      setSessionPersistEnabledState(enabled);
      saveSessionCredential(passport, enabled);
    },
    [passport]
  );

  const refreshClockAndEpoch = useCallback(async () => {
    setClock(getEpochClockStatus());
    setLedgerTimestampSec(Math.floor(Date.now() / 1000));
    try {
      const info = await fetchAuthoritativeLedgerEpoch();
      setLedgerSeq(info.ledgerSeq);
      setLedgerTimestampSec(info.timestampSec);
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
    if (!ENV_LOCK_MODE && typeof window !== "undefined") {
      try {
        const param = new URLSearchParams(window.location.search).get("mode");
        if (param === "production" || param === "demo") {
          setAppModeState(param);
          window.sessionStorage.setItem(APP_MODE_STORAGE_KEY, param);
        } else {
          const saved = window.sessionStorage.getItem(APP_MODE_STORAGE_KEY);
          if (saved === "production" || saved === "demo") {
            setAppModeState(saved);
          }
        }
      } catch {
        // Ignore URL/storage read errors
      }
    }
    purgeLegacyLocalStorageCredential();
    const restored = loadSessionCredential();
    if (restored) {
      setPassportState(restored);
      setSessionPersistEnabledState(true);
    }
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
    setActiveLoanCount(0);
    setWalletError(null);
  }, []);

  const refreshWalletState = useCallback(async () => {
    if (!manifest || !wallet) return;
    await Promise.all([refreshBalance(manifest, wallet.address), refreshClockAndEpoch()]);
  }, [manifest, wallet, refreshBalance, refreshClockAndEpoch]);

  return (
    <AppContext.Provider
      value={{
        appMode,
        setAppMode,
        modeLocked: ENV_LOCK_MODE,
        manifest,
        manifestError,
        wallet,
        walletBusy,
        walletError,
        zusdBalance,
        ledgerEpoch: clock.epoch,
        ledgerTimestampSec,
        ledgerSeq,
        secondsToUtcMidnight: clock.secondsToUtcMidnight,
        nearEpochBoundary: clock.nearBoundary,
        passport,
        sessionPersistEnabled,
        setSessionPersistEnabled,
        activeLoanCount,
        setActiveLoanCount,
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
