import type { WalletAdapter, WalletConnection } from "./types";

export interface ActiveWalletSession {
  adapter: WalletAdapter;
  address: string;
  networkPassphrase: string;
  /** Changes on every connect, switch, account change and disconnect. */
  generation: number;
}

type Listener = (session: ActiveWalletSession | null) => void;

let generation = 0;
let active: ActiveWalletSession | null = null;
const listeners = new Set<Listener>();

function emit() {
  for (const fn of [...listeners]) fn(active);
}

/** Starts a connect/switch attempt. Any older in-flight attempt becomes stale. */
export function beginAttempt(): number {
  generation += 1;
  return generation;
}

export function currentGeneration(): number {
  return generation;
}

export function isCurrent(attempt: number): boolean {
  return attempt === generation;
}

/** Commits a session only if no newer attempt, switch or disconnect happened meanwhile. */
export function commitSession(
  attempt: number,
  adapter: WalletAdapter,
  address: string,
  networkPassphrase: string
): ActiveWalletSession | null {
  if (attempt !== generation) return null;
  generation += 1;
  active = { adapter, address, networkPassphrase, generation };
  emit();
  return active;
}

/** Account change reported by the wallet: new generation, so pending signatures for the old account go stale. */
export function updateSessionAddress(address: string): ActiveWalletSession | null {
  if (!active || active.address === address) return active;
  generation += 1;
  active = { ...active, address, generation };
  emit();
  return active;
}

export function clearSession(): void {
  generation += 1;
  if (active === null) return;
  active = null;
  emit();
}

export function getActiveSession(): ActiveWalletSession | null {
  return active;
}

export function subscribeSession(fn: Listener): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function toConnection(session: ActiveWalletSession): WalletConnection {
  return {
    address: session.address,
    network: "TESTNET",
    networkPassphrase: session.networkPassphrase,
    walletKind: session.adapter.id,
    walletName: session.adapter.name,
  };
}

const STORAGE_KEY = "zekcap_wallet_v1";

/** Persists only public data: wallet id and public address. Never keys, seeds or credentials. */
export function persistWalletChoice(id: string | null, address: string | null): void {
  if (typeof window === "undefined") return;
  try {
    if (!id) window.localStorage.removeItem(STORAGE_KEY);
    else window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ id, address }));
  } catch {
    /* storage blocked */
  }
}

export function readWalletChoice(): { id: string; address: string | null } | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { id?: unknown; address?: unknown };
    if (typeof parsed.id !== "string") return null;
    return { id: parsed.id, address: typeof parsed.address === "string" ? parsed.address : null };
  } catch {
    return null;
  }
}

/** Test helper: resets module state between tests. */
export function __resetSessionForTests(): void {
  generation = 0;
  active = null;
  listeners.clear();
}
