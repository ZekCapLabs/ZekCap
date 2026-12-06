import { StrKey } from "@stellar/stellar-sdk";
import type { ModuleInterface } from "@creit.tech/stellar-wallets-kit/types";
import type { WalletAdapter, WalletCapabilities, WalletId } from "./types";

type KitStatic = (typeof import("@creit.tech/stellar-wallets-kit/sdk"))["StellarWalletsKit"];

interface LoadedKit {
  Kit: KitStatic;
  modules: Map<WalletId, ModuleInterface>;
  disconnectEvent: string;
}

let kitPromise: Promise<LoadedKit> | null = null;
let kitQueue: Promise<unknown> = Promise.resolve();
let activeConnectCancel: (() => void) | null = null;

function enqueueKit<T>(fn: () => Promise<T>): Promise<T> {
  const run = kitQueue.then(fn, fn);
  kitQueue = run.catch(() => undefined);
  return run;
}

/** Cancels any open WalletConnect QR modal / pending kit connect immediately. */
export function cancelKitPendingConnect(): void {
  const cancel = activeConnectCancel;
  activeConnectCancel = null;
  if (cancel) cancel();
}

function clearKitStorage(): void {
  if (typeof window === "undefined") return;
  try {
    const keys: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (k && k.startsWith("@StellarWalletsKit/")) keys.push(k);
    }
    for (const k of keys) window.localStorage.removeItem(k);
  } catch {
    /* ignore storage errors */
  }
}

/** WalletConnect registry ids the kit features for Stellar: Varial, LOBSTR, Scopuly. */
const STELLAR_WC_WALLET_IDS = [
  "997a355c8f682468706a76cff1b004a7115f505fb962dac54b6e9b442dd1c380",
  "76a3d548a08cf402f5c7d021f24fd2881d767084b387a5325df88bc3d4b6f21b",
  "9c78aee7d8a771255942334d06d2cbab89e2178ee49fee4ea3b6c78032fcac76",
];

export function walletConnectProjectId(): string | null {
  const id = process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID;
  return id && /^[0-9a-f]{32}$/i.test(id) ? id : null;
}

/** Loads the kit only in the browser and only when a non-Varial wallet is used. */
function loadKit(): Promise<LoadedKit> {
  if (typeof window === "undefined") return Promise.reject(new Error("Wallets are only available in the browser."));
  if (!kitPromise) {
    kitPromise = (async () => {
      const [sdk, types, lobstr, xbull, albedo, hana] = await Promise.all([
        import("@creit.tech/stellar-wallets-kit/sdk"),
        import("@creit.tech/stellar-wallets-kit/types"),
        import("@creit.tech/stellar-wallets-kit/modules/lobstr"),
        import("@creit.tech/stellar-wallets-kit/modules/xbull"),
        import("@creit.tech/stellar-wallets-kit/modules/albedo"),
        import("@creit.tech/stellar-wallets-kit/modules/hana"),
      ]);
      const modules = new Map<WalletId, ModuleInterface>([
        ["lobstr", new lobstr.LobstrModule()],
        ["xbull", new xbull.xBullModule()],
        ["albedo", new albedo.AlbedoModule()],
        ["hana", new hana.HanaModule()],
      ]);
      const projectId = walletConnectProjectId();
      if (projectId) {
        try {
          const wc = await import("@creit.tech/stellar-wallets-kit/modules/wallet-connect");
          const origin = window.location.origin;
          modules.set(
            "wallet_connect",
            new wc.WalletConnectModule({
              projectId,
              metadata: {
                name: "ZekCap",
                description: "Private credit passport on Stellar Testnet",
                url: origin,
                icons: [`${origin}/zekcap-logo.svg`],
              },
              allowedChains: [wc.WalletConnectTargetChain.TESTNET],
              // The kit's sign client and the Reown modal each start a WalletConnect core; separate
              // storage keeps them from restoring over each other.
              signClientOptions: { customStoragePrefix: "zekcap-wc" },
              // Only Stellar wallets can approve a stellar:testnet session; hide EVM-only wallets.
              // The kit types this as the full AppKit config, but merges it over its own defaults.
              appKitOptions: { includeWalletIds: STELLAR_WC_WALLET_IDS } as never,
            })
          );
        } catch {
          /* keep extension/web adapters usable even if WalletConnect module init fails */
        }
      }
      sdk.StellarWalletsKit.init({ modules: [...modules.values()], network: types.Networks.TESTNET });
      return { Kit: sdk.StellarWalletsKit, modules, disconnectEvent: types.KitEventType.DISCONNECT };
    })();
    kitPromise.catch(() => {
      kitPromise = null;
    });
  }
  return kitPromise;
}

/**
 * Cheap install check that never loads the kit or starts WalletConnect, so the picker can show
 * every wallet at once. Web and QR wallets need nothing installed.
 */
async function detectInstalled(id: WalletId): Promise<boolean> {
  if (typeof window === "undefined") return false;
  if (id === "xbull" || id === "albedo") return true;
  if (id === "wallet_connect") return walletConnectProjectId() !== null;
  if (id === "hana") return Boolean((window as { hanaWallet?: { stellar?: unknown } }).hanaWallet?.stellar);
  if (id === "lobstr") {
    try {
      const lobstr = await import("@lobstrco/signer-extension-api");
      return await Promise.race([lobstr.isConnected(), new Promise<boolean>((r) => setTimeout(() => r(false), 2500))]);
    } catch {
      return false;
    }
  }
  return false;
}

/** Downloads the kit code in the background without starting any wallet module. */
export function prefetchKitCode(): void {
  if (typeof window === "undefined") return;
  void import("@creit.tech/stellar-wallets-kit/sdk").catch(() => undefined);
}

/** Loads the kit and waits until the module can take requests (the WalletConnect client starts async). */
async function moduleReady(id: WalletId): Promise<boolean> {
  try {
    const { modules } = await loadKit();
    const mod = modules.get(id);
    if (!mod) return false;
    if (id === "wallet_connect") {
      // The sign client starts asynchronously after the module is constructed.
      for (let i = 0; i < 20; i++) {
        if (await mod.isAvailable()) return true;
        await new Promise((r) => setTimeout(r, 200));
      }
      return false;
    }
    return await Promise.race([mod.isAvailable(), new Promise<boolean>((r) => setTimeout(() => r(false), 1500))]);
  } catch {
    return false;
  }
}

interface KitWalletMeta {
  id: WalletId;
  name: string;
  icon: string;
  url: string;
  kind: WalletAdapter["kind"];
  capabilities: WalletCapabilities;
}

function kitAdapter(meta: KitWalletMeta): WalletAdapter {
  const select = async () => {
    const loaded = await loadKit();
    loaded.Kit.setWallet(meta.id);
    return loaded;
  };
  return {
    ...meta,
    isAvailable: () => detectInstalled(meta.id),
    async connect() {
      return enqueueKit(async () => {
        if (!(await moduleReady(meta.id))) {
          if (meta.id === "wallet_connect") kitPromise = null;
          throw new Error(`${meta.name} is not available right now. Reload the page and try again.`);
        }
        const { Kit, modules } = await select();
        const wcMod = meta.id === "wallet_connect"
          ? (modules.get("wallet_connect") as unknown as {
              modal?: { close?: () => void };
              getSessions(): Promise<Array<{ topic?: string; namespaces?: Record<string, { accounts?: string[] }> }>>;
              disconnect?: () => Promise<void>;
            })
          : undefined;
        let rejectCancelled: ((e: Error) => void) | null = null;
        const cancelPromise = new Promise<never>((_res, rej) => {
          rejectCancelled = rej;
        });
        activeConnectCancel = () => {
          try {
            wcMod?.modal?.close?.();
          } catch {
            /* ignore modal close error */
          }
          rejectCancelled?.(new Error("Connection cancelled by user."));
        };
        try {
          const { address } = await Promise.race([Kit.fetchAddress(), cancelPromise]);
          if (wcMod) {
            const sessions = await wcMod.getSessions();
            const expectedAccount = `stellar:testnet:${address}`;
            const hasTestnet = sessions.some((s) => (s.namespaces?.stellar?.accounts ?? []).includes(expectedAccount));
            if (!hasTestnet) {
              await wcMod.disconnect?.().catch(() => undefined);
              throw new Error("WalletConnect session did not approve Stellar Testnet. Switch your mobile wallet to Testnet.");
            }
          }
          return { address };
        } finally {
          activeConnectCancel = null;
        }
      });
    },
    async restore(storedAddress) {
      if (!storedAddress || !StrKey.isValidEd25519PublicKey(storedAddress) || !(await detectInstalled(meta.id))) {
        return null;
      }
      return enqueueKit(async () => {
        if (meta.id === "wallet_connect") {
          if (!(await moduleReady(meta.id))) return null;
          const { modules } = await select();
          const wc = modules.get("wallet_connect") as unknown as {
            getSessions(): Promise<Array<{ topic: string; namespaces?: Record<string, { accounts?: string[] }> }>>;
          };
          const sessions = await wc.getSessions();
          const expectedAccount = `stellar:testnet:${storedAddress}`;
          const matching = sessions.find((s) => (s.namespaces?.stellar?.accounts ?? []).includes(expectedAccount));
          if (!matching) return null;
          try {
            const state = await import("@creit.tech/stellar-wallets-kit/state");
            const existing = state.wcSessionPaths.value;
            if (!existing.some((p) => p.publicKey === storedAddress && p.topic === matching.topic)) {
              state.wcSessionPaths.value = [...existing, { publicKey: storedAddress, topic: matching.topic }];
            }
          } catch {
            /* best-effort sync */
          }
          return { address: storedAddress };
        }
        if (meta.id === "lobstr") {
          try {
            const hasConn = Boolean(window.sessionStorage?.getItem("LOBSTR_CONNECTION_KEY"));
            return hasConn ? { address: storedAddress } : null;
          } catch {
            return null;
          }
        }
        if (meta.id === "hana") {
          try {
            const hana = (window as { hanaWallet?: { stellar?: { getPublicKey?: () => Promise<string> } } }).hanaWallet?.stellar;
            if (!hana?.getPublicKey) return null;
            const pk = await Promise.race([
              hana.getPublicKey(),
              new Promise<null>((r) => setTimeout(() => r(null), 1500)),
            ]);
            return pk === storedAddress ? { address: pk } : null;
          } catch {
            return null;
          }
        }
        // Web popup wallets (xbull, albedo) hold no silent persistent session we can verify without prompting.
        return null;
      });
    },
    async getNetworkPassphrase() {
      return null;
    },
    async signTransaction(txXdr, opts) {
      return enqueueKit(async () => {
        const { Kit } = await select();
        return Kit.signTransaction(txXdr, { address: opts.address, networkPassphrase: opts.networkPassphrase });
      });
    },
    async disconnect() {
      return enqueueKit(async () => {
        try {
          const { Kit, modules } = await select();
          if (meta.id === "wallet_connect") {
            const wc = modules.get("wallet_connect") as unknown as { disconnect?: () => Promise<void> } | undefined;
            await wc?.disconnect?.().catch(() => undefined);
          }
          await Kit.disconnect();
        } catch {
          /* nothing to disconnect */
        } finally {
          clearKitStorage();
        }
      });
    },
    // Only WalletConnect reports session ends; watching the others would load the kit for nothing.
    watch: meta.id !== "wallet_connect" ? undefined : (onChange) => {
      let unsub: (() => void) | null = null;
      let stopped = false;
      void loadKit().then(({ Kit, disconnectEvent }) => {
        if (stopped) return;
        unsub = Kit.on(disconnectEvent as never, () => onChange({ disconnected: true }));
      });
      return () => {
        stopped = true;
        unsub?.();
      };
    },
  };
}

const NO_NET_QUERY = { networkQuery: false, changeEvents: false };

export const kitAdapters: WalletAdapter[] = [
  kitAdapter({
    id: "lobstr",
    name: "LOBSTR",
    icon: "https://stellar.creit.tech/wallet-icons/lobstr.png",
    url: "https://lobstr.co",
    kind: "extension",
    capabilities: { ...NO_NET_QUERY, signAuthEntry: false, mobile: false },
  }),
  kitAdapter({
    id: "xbull",
    name: "xBull",
    icon: "https://stellar.creit.tech/wallet-icons/xbull.png",
    url: "https://xbull.app",
    kind: "web",
    capabilities: { ...NO_NET_QUERY, signAuthEntry: false, mobile: false },
  }),
  kitAdapter({
    id: "albedo",
    name: "Albedo",
    icon: "https://stellar.creit.tech/wallet-icons/albedo.png",
    url: "https://albedo.link",
    kind: "web",
    capabilities: { ...NO_NET_QUERY, signAuthEntry: false, mobile: true },
  }),
  kitAdapter({
    id: "hana",
    name: "Hana Wallet",
    icon: "https://stellar.creit.tech/wallet-icons/hana.png",
    url: "https://hanawallet.io",
    kind: "extension",
    capabilities: { ...NO_NET_QUERY, signAuthEntry: true, mobile: false },
  }),
  kitAdapter({
    id: "wallet_connect",
    name: "WalletConnect",
    icon: "https://stellar.creit.tech/wallet-icons/walletconnect.png",
    url: "https://walletconnect.com",
    kind: "mobile",
    capabilities: { networkQuery: false, signAuthEntry: true, changeEvents: true, mobile: true },
  }),
];
