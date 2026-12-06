import { clearRecordedLoanTxs } from "../v3-tx";
import { setPassportV3 } from "../passport-v3";
import { WalletError, toWalletError, withTimeout } from "./errors";
import {
  assertReportedNetwork,
  assertSupportedAccount,
  assertTestnetPassphrase,
  assertValidUnsignedXdr,
  verifySignedTransaction,
} from "./guards";
import { cancelKitPendingConnect, kitAdapters, walletConnectProjectId } from "./kit";
import { assertTransactionPolicy, getSigningPolicy } from "./policy";
import {
  beginAttempt,
  clearSession,
  commitSession,
  currentGeneration,
  getActiveSession,
  isCurrent,
  persistWalletChoice,
  readWalletChoice,
  toConnection,
  updateSessionAddress,
} from "./session";
import type { WalletAdapter, WalletConnection, WalletId, WalletOption } from "./types";
import { varialAdapter } from "./varial";

export type { WalletAdapter, WalletCapabilities, WalletConnection, WalletId, WalletOption } from "./types";
export { WalletError, toWalletError } from "./errors";
export { getActiveSession, subscribeSession, toConnection } from "./session";

const CONNECT_TIMEOUT_MS = 180_000;
const SIGN_TIMEOUT_MS = 300_000;

let adapterOverride: WalletAdapter[] | null = null;

/** Test hook: replaces the adapter registry with mocks. */
export function __setAdaptersForTests(adapters: WalletAdapter[] | null): void {
  adapterOverride = adapters;
}

export function getAdapters(): WalletAdapter[] {
  if (adapterOverride) return adapterOverride;
  const wc = walletConnectProjectId() !== null;
  return [varialAdapter, ...kitAdapters.filter((a) => wc || a.id !== "wallet_connect")];
}

export function getAdapter(id: string): WalletAdapter | null {
  return getAdapters().find((a) => a.id === id) ?? null;
}

/** Static list for the picker: shown at once, no wallet is contacted. */
export function getWalletOptions(): Omit<WalletOption, "available">[] {
  return getAdapters().map((a) => ({
    id: a.id,
    name: a.name,
    icon: a.icon,
    url: a.url,
    kind: a.kind,
    capabilities: a.capabilities,
  }));
}

/** Cheap install check for one wallet. Never loads the kit or opens a connection. */
export async function detectWallet(id: WalletId): Promise<boolean> {
  const adapter = getAdapter(id);
  if (!adapter) return false;
  try {
    return await adapter.isAvailable();
  } catch {
    return false;
  }
}

export { prefetchKitCode } from "./kit";

/**
 * Connects through one wallet. A newer connect, switch or disconnect started meanwhile wins:
 * the older response is dropped and never replaces the active session.
 */
export async function connectWallet(id: WalletId, expectedPassphrase: string): Promise<WalletConnection> {
  assertTestnetPassphrase(expectedPassphrase);
  const adapter = getAdapter(id);
  if (!adapter) throw new WalletError("unsupported", `Wallet "${id}" is not supported here.`);
  const prevSession = getActiveSession();
  const attempt = beginAttempt();
  try {
    if (!(await adapter.isAvailable())) {
      throw new WalletError(
        "unavailable",
        adapter.id === "varial"
          ? "Varial browser extension was not detected. Install Varial and unlock it on Testnet."
          : `${adapter.name} is not available in this browser. Install it or pick another wallet.`
      );
    }
    assertReportedNetwork(await adapter.getNetworkPassphrase(), expectedPassphrase, adapter.name);
    const { address } = await withTimeout(adapter.connect(), CONNECT_TIMEOUT_MS, `${adapter.name} connection`);
    if (!isCurrent(attempt)) {
      if (adapter.id === "wallet_connect") void adapter.disconnect().catch(() => undefined);
      throw new WalletError("stale", "A newer wallet request replaced this one.");
    }
    assertSupportedAccount(address);
    assertReportedNetwork(await adapter.getNetworkPassphrase(), expectedPassphrase, adapter.name);
    const session = commitSession(attempt, adapter, address, expectedPassphrase);
    if (!session) {
      if (adapter.id === "wallet_connect") void adapter.disconnect().catch(() => undefined);
      throw new WalletError("stale", "A newer wallet request replaced this one.");
    }
    if (prevSession && prevSession.adapter.id !== adapter.id) {
      void prevSession.adapter.disconnect().catch(() => undefined);
    }
    persistWalletChoice(adapter.id, address);
    return toConnection(session);
  } catch (err) {
    throw toWalletError(err, adapter.name);
  }
}

/** Silent restore after reload. Never prompts. Returns null when nothing valid can be restored. */
export async function restoreWallet(expectedPassphrase: string): Promise<WalletConnection | null> {
  assertTestnetPassphrase(expectedPassphrase);
  const choice = readWalletChoice();
  // Sessions from before multi-wallet support were Varial only and left no stored choice.
  const adapter = getAdapter(choice?.id ?? "varial");
  if (!adapter) return null;
  const attempt = beginAttempt();
  try {
    const restored = await adapter.restore(choice?.address ?? null);
    if (!restored) return null;
    assertSupportedAccount(restored.address);
    const reported = await adapter.getNetworkPassphrase();
    if (reported !== null && reported !== expectedPassphrase) return null;
    const session = commitSession(attempt, adapter, restored.address, expectedPassphrase);
    if (!session) return null;
    persistWalletChoice(adapter.id, restored.address);
    return toConnection(session);
  } catch {
    return null;
  }
}

/** Abandons any connect still waiting on a wallet (closed QR modal or popup). Its late answer is dropped. */
export function cancelPendingConnect(): void {
  beginAttempt();
  cancelKitPendingConnect();
}

export async function disconnectWallet(): Promise<void> {
  const session = getActiveSession();
  clearSession();
  persistWalletChoice(null, null);
  setPassportV3(null, false);
  clearRecordedLoanTxs();
  if (session) await session.adapter.disconnect().catch(() => undefined);
}

export type WalletChangeResult = "none" | "account" | "network" | "disconnected";

/** Applies an account/network/disconnect event from the active wallet. */
export function applyWalletChange(
  change: { address?: string; networkPassphrase?: string; disconnected?: boolean },
  expectedPassphrase: string
): WalletChangeResult {
  const session = getActiveSession();
  if (!session) return "none";
  if (change.disconnected) {
    clearSession();
    persistWalletChoice(null, null);
    setPassportV3(null, false);
    clearRecordedLoanTxs();
    return "disconnected";
  }
  if (change.networkPassphrase && change.networkPassphrase !== expectedPassphrase) {
    clearSession();
    persistWalletChoice(null, null);
    setPassportV3(null, false);
    clearRecordedLoanTxs();
    return "network";
  }
  if (change.address && change.address !== session.address) {
    try {
      assertSupportedAccount(change.address);
    } catch {
      clearSession();
      persistWalletChoice(null, null);
      setPassportV3(null, false);
      clearRecordedLoanTxs();
      return "disconnected";
    }
    updateSessionAddress(change.address);
    persistWalletChoice(session.adapter.id, change.address);
    return "account";
  }
  return "none";
}

/**
 * The one signing path for every wallet. Checks account and network right before the
 * prompt, drops the result if the session changed while the wallet was open, and verifies
 * the signed envelope against the exact transaction that was built.
 */
export function makeGuardedWalletSigner(expectedAddress: string, expectedPassphrase: string) {
  return async (txXdr: string) => {
    assertTestnetPassphrase(expectedPassphrase);
    const session = getActiveSession();
    if (!session) throw new WalletError("not_connected", "No wallet is connected. Connect a wallet and try again.");
    const { adapter, generation } = session;
    if (session.address !== expectedAddress) {
      throw new WalletError(
        "account_mismatch",
        `Active wallet account is ${session.address}, but this transaction was built for ${expectedAddress}. Rebuild it after the account change.`
      );
    }
    if (session.networkPassphrase !== expectedPassphrase) {
      throw new WalletError("wrong_network", "Wallet session is not on Stellar Testnet. Signing blocked.");
    }
    let signed: { signedTxXdr: string; signerAddress?: string };
    try {
      // What the transaction does is checked before the wallet ever sees it.
      assertValidUnsignedXdr(txXdr, expectedPassphrase);
      assertTransactionPolicy(txXdr, expectedPassphrase, expectedAddress, await getSigningPolicy(expectedPassphrase));
      assertReportedNetwork(await adapter.getNetworkPassphrase(), expectedPassphrase, adapter.name, "Blocked signing: ");
      signed = await withTimeout(
        adapter.signTransaction(txXdr, { address: expectedAddress, networkPassphrase: expectedPassphrase }),
        SIGN_TIMEOUT_MS,
        `${adapter.name} signature`
      );
    } catch (err) {
      throw toWalletError(err, adapter.name);
    }
    const now = getActiveSession();
    if (currentGeneration() !== generation || !now || now.address !== expectedAddress) {
      throw new WalletError("stale", "Wallet account or session changed while signing. The signature was discarded.");
    }
    if (!signed.signedTxXdr) {
      throw new WalletError("unknown", `${adapter.name} returned an empty signed transaction.`);
    }
    if (signed.signerAddress && signed.signerAddress !== expectedAddress) {
      throw new WalletError(
        "account_mismatch",
        `Signer mismatch: wallet signed as ${signed.signerAddress}, expected ${expectedAddress}.`
      );
    }
    verifySignedTransaction(txXdr, signed.signedTxXdr, expectedPassphrase, expectedAddress);
    return { signedTxXdr: signed.signedTxXdr, signerAddress: expectedAddress };
  };
}
