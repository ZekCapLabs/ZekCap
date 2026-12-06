"use client";

import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import {
  loadDeploymentManifest,
  type DeploymentManifest,
} from "../lib/manifest";
import {
  applyWalletChange,
  cancelPendingConnect,
  connectWallet as connectWalletWith,
  disconnectWallet as disconnectActiveWallet,
  getActiveSession,
  restoreWallet,
  subscribeSession,
  toConnection,
  type WalletConnection,
  type WalletId,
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
export type ThemeMode = "light" | "dark";
export type ThemePref = "system" | ThemeMode;

const TOUR_SEEN_KEY = "zekcap_guide_seen_v1";
const THEME_STORAGE_KEY = "zekcap_theme_v1";

function resolveTheme(pref: ThemePref): ThemeMode {
  if (pref === "light" || pref === "dark") return pref;
  if (typeof window !== "undefined" && window.matchMedia("(prefers-color-scheme: light)").matches) {
    return "light";
  }
  return "dark";
}

interface AppContextValue {
  appMode: AppMode;
  setAppMode: (mode: AppMode) => void;
  modeLocked: boolean;
  theme: ThemeMode;
  themePref: ThemePref;
  setThemePref: (pref: ThemePref) => void;
  toggleTheme: () => void;
  tourOpen: boolean;
  tourStep: number;
  startTour: (fromStep?: number) => void;
  closeTour: (markSeen?: boolean) => void;
  setTourStep: (step: number) => void;
  manifest: DeploymentManifest | null;
  manifestError: string | null;
  wallet: WalletConnection | null;
  walletChecked: boolean;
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
  /** Opens the wallet picker; resolves once the user connected or closed it. */
  connectWallet: () => Promise<void>;
  /** Connects through one wallet from the picker. */
  selectWallet: (id: WalletId) => Promise<boolean>;
  walletPickerOpen: boolean;
  closeWalletPicker: () => void;
  disconnectWallet: () => void;
  refreshWalletState: () => Promise<void>;
  setPassport: (cred: LocalBrowserCredential | null, persistSession?: boolean) => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export function WalletProvider({ children }: { children: React.ReactNode }) {
  const [manifest, setManifest] = useState<DeploymentManifest | null>(null);
  const [manifestError, setManifestError] = useState<string | null>(null);
  const [wallet, setWallet] = useState<WalletConnection | null>(null);
  const [walletChecked, setWalletChecked] = useState(false);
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
  const appMode: AppMode = "demo";
  const [themePref, setThemePrefState] = useState<ThemePref>("system");
  const [theme, setTheme] = useState<ThemeMode>("dark");
  const [tourOpen, setTourOpen] = useState(false);
  const [tourStep, setTourStep] = useState(0);
  const [walletPickerOpen, setWalletPickerOpen] = useState(false);
  const pickerWaiters = useRef<Array<() => void>>([]);
  const pickSeq = useRef(0);
  const balanceSeqRef = useRef(0);

  const applyThemeDom = useCallback((resolved: ThemeMode) => {
    setTheme(resolved);
    if (typeof document !== "undefined") {
      const root = document.documentElement;
      root.classList.remove("light", "dark");
      root.classList.add(resolved);
      root.setAttribute("data-theme", resolved);
      // The design system pairs the violet palette with dark and the primary palette with light.
      root.setAttribute("data-palette", resolved === "dark" ? "violet" : "primary");
    }
  }, []);

  const setThemePref = useCallback(
    (pref: ThemePref) => {
      setThemePrefState(pref);
      if (typeof window !== "undefined") {
        try {
          if (pref === "system") {
            window.localStorage.removeItem(THEME_STORAGE_KEY);
          } else {
            window.localStorage.setItem(THEME_STORAGE_KEY, pref);
          }
        } catch {
          // Ignore storage restrictions
        }
      }
      applyThemeDom(resolveTheme(pref));
    },
    [applyThemeDom]
  );

  const toggleTheme = useCallback(() => {
    setThemePref(theme === "dark" ? "light" : "dark");
  }, [theme, setThemePref]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    let initialPref: ThemePref = "system";
    try {
      const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
      if (saved === "light" || saved === "dark") initialPref = saved;
    } catch {
      // Ignore storage restrictions
    }
    setThemePrefState(initialPref);
    applyThemeDom(resolveTheme(initialPref));

    const mq = window.matchMedia("(prefers-color-scheme: light)");
    const onSysChange = () => {
      try {
        const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
        if (saved !== "light" && saved !== "dark") {
          applyThemeDom(mq.matches ? "light" : "dark");
        }
      } catch {
        applyThemeDom(mq.matches ? "light" : "dark");
      }
    };
    mq.addEventListener("change", onSysChange);
    return () => mq.removeEventListener("change", onSysChange);
  }, [applyThemeDom]);

  const setAppMode = useCallback(() => {
    // Mode switcher removed; protocol stays anchored on Stellar Testnet until mainnet release.
  }, []);

  const startTour = useCallback((fromStep = 0) => {
    setTourStep(fromStep);
    setTourOpen(true);
  }, []);

  const closeTour = useCallback((markSeen = true) => {
    setTourOpen(false);
    if (markSeen && typeof window !== "undefined") {
      try {
        window.localStorage.setItem(TOUR_SEEN_KEY, "1");
      } catch {
        // Ignore storage restrictions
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
      const seq = ++balanceSeqRef.current;
      try {
        const bal = await fetchZusdBalance(man, addr);
        if (seq === balanceSeqRef.current) setZusdBalance(bal);
      } catch {
        if (seq === balanceSeqRef.current) setZusdBalance(null);
      }
    },
    []
  );

  useEffect(() => {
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
        const existingWallet = await restoreWallet(man.networkPassphrase);
        if (!active) return;
        if (existingWallet) {
          setWallet(existingWallet);
          await refreshBalance(man, existingWallet.address);
        }
      } catch (err: unknown) {
        if (!active) return;
        setManifestError(err instanceof Error ? err.message : String(err));
      } finally {
        if (active) setWalletChecked(true);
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

  // The wallet store is the source of truth; React state mirrors it.
  useEffect(
    () =>
      subscribeSession((session) => {
        setWallet(session ? toConnection(session) : null);
      }),
    []
  );

  const resolvePicker = useCallback(() => {
    const waiters = pickerWaiters.current;
    pickerWaiters.current = [];
    for (const fn of waiters) fn();
  }, []);

  const connectWallet = useCallback(() => {
    if (!manifest) return Promise.resolve();
    setWalletError(null);
    setWalletPickerOpen(true);
    return new Promise<void>((resolve) => {
      pickerWaiters.current.push(resolve);
    });
  }, [manifest]);

  const closeWalletPicker = useCallback(() => {
    pickSeq.current += 1;
    cancelPendingConnect();
    setWalletBusy(false);
    setWalletPickerOpen(false);
    resolvePicker();
  }, [resolvePicker]);

  const selectWallet = useCallback(
    async (id: WalletId) => {
      if (!manifest) return false;
      // A newer pick or closing the picker supersedes this one; its late result is ignored.
      const seq = ++pickSeq.current;
      setWalletBusy(true);
      setWalletError(null);
      try {
        const conn = await connectWalletWith(id, manifest.networkPassphrase);
        if (seq !== pickSeq.current) return false;
        setZusdBalance(null);
        setWalletPickerOpen(false);
        resolvePicker();
        await refreshBalance(manifest, conn.address);
        return true;
      } catch (err: unknown) {
        if (seq !== pickSeq.current) return false;
        const code = (err as { code?: string }).code;
        if (code !== "stale") setWalletError(err instanceof Error ? err.message : String(err));
        return false;
      } finally {
        if (seq === pickSeq.current) setWalletBusy(false);
      }
    },
    [manifest, refreshBalance, resolvePicker]
  );

  const disconnectWallet = useCallback(() => {
    balanceSeqRef.current += 1;
    void disconnectActiveWallet();
    setWallet(null);
    setZusdBalance(null);
    setActiveLoanCount(0);
    setWalletError(null);
    // Disconnect clears sensitive session data: the passport secret leaves memory and sessionStorage.
    saveSessionCredential(null, false);
    setPassportState(null);
    setSessionPersistEnabledState(false);
  }, []);

  // Account, network and disconnect events from the active wallet.
  const activeWalletId = wallet?.walletKind ?? null;
  useEffect(() => {
    if (!manifest || !activeWalletId) return;
    const session = getActiveSession();
    if (!session?.adapter.watch) return;
    const passphrase = manifest.networkPassphrase;
    return session.adapter.watch((change) => {
      const result = applyWalletChange(change, passphrase);
      if (result === "account") {
        balanceSeqRef.current += 1;
        const next = getActiveSession();
        setZusdBalance(null);
        setActiveLoanCount(0);
        setWalletError(
          "Wallet account changed. Pending proofs, quotes and unsigned transactions for the previous account were discarded."
        );
        if (next) void refreshBalance(manifest, next.address);
      } else if (result === "network") {
        balanceSeqRef.current += 1;
        setZusdBalance(null);
        setActiveLoanCount(0);
        saveSessionCredential(null, false);
        setPassportState(null);
        setSessionPersistEnabledState(false);
        setWalletError("Wallet left Stellar Testnet, so it was disconnected. Switch back to Testnet and connect again.");
      } else if (result === "disconnected") {
        balanceSeqRef.current += 1;
        setZusdBalance(null);
        setActiveLoanCount(0);
        saveSessionCredential(null, false);
        setPassportState(null);
        setSessionPersistEnabledState(false);
        setWalletError("Wallet session ended. Connect again to continue.");
      }
    });
  }, [manifest, activeWalletId, refreshBalance]);

  const refreshWalletState = useCallback(async () => {
    if (!manifest || !wallet) return;
    await Promise.all([refreshBalance(manifest, wallet.address), refreshClockAndEpoch()]);
  }, [manifest, wallet, refreshBalance, refreshClockAndEpoch]);

  return (
    <AppContext.Provider
      value={{
        appMode,
        setAppMode,
        modeLocked: true,
        theme,
        themePref,
        setThemePref,
        toggleTheme,
        tourOpen,
        tourStep,
        startTour,
        closeTour,
        setTourStep,
        manifest,
        manifestError,
        wallet,
        walletChecked,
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
        selectWallet,
        walletPickerOpen,
        closeWalletPicker,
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
