export type WalletErrorCode =
  | "rejected"
  | "unavailable"
  | "unsupported"
  | "timeout"
  | "wrong_network"
  | "account_mismatch"
  | "tampered"
  | "stale"
  | "not_connected"
  | "blocked"
  | "unknown";

export class WalletError extends Error {
  readonly code: WalletErrorCode;
  constructor(code: WalletErrorCode, message: string) {
    super(message);
    this.name = "WalletError";
    this.code = code;
  }
}

function rawMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === "string") return err;
  if (err && typeof err === "object") {
    const msg = (err as { message?: unknown }).message;
    if (typeof msg === "string") return msg;
  }
  return String(err);
}

/** Maps wallet and kit error shapes to one typed error with a readable message. */
export function toWalletError(err: unknown, walletName: string): WalletError {
  if (err instanceof WalletError) return err;
  const raw = rawMessage(err);
  const msg = raw.length > 240 ? `${raw.slice(0, 240)}...` : raw;
  const code = err && typeof err === "object" ? (err as { code?: unknown }).code : undefined;
  const lower = msg.toLowerCase();
  if (code === -3 || lower.includes("does not support") || lower.includes("not supported")) {
    return new WalletError("unsupported", `${walletName} does not support this operation: ${msg}`);
  }
  if (
    code === -4 ||
    lower.includes("reject") ||
    lower.includes("declin") ||
    lower.includes("denied") ||
    lower.includes("cancel") ||
    lower.includes("no elements in sequence") ||
    lower.includes("closed by user") ||
    lower.includes("user closed") ||
    lower.includes("modal closed") ||
    lower.includes("popup closed")
  ) {
    return new WalletError("rejected", `${walletName}: request was rejected in the wallet.`);
  }
  if (lower.includes("not installed") || lower.includes("not detected") || lower.includes("not available")) {
    return new WalletError("unavailable", `${walletName} was not detected in this browser.`);
  }
  if (
    lower.includes("session expired") ||
    lower.includes("session ended") ||
    lower.includes("session deleted") ||
    lower.includes("no matching key") ||
    lower.includes("expired")
  ) {
    return new WalletError("not_connected", `${walletName} session ended (${msg}). Connect the wallet again.`);
  }
  return new WalletError("unknown", `${walletName}: ${msg}`);
}

export function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new WalletError("timeout", `${label} timed out after ${Math.round(ms / 1000)}s.`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}
