import {
  getAddress,
  getNetworkDetails,
  isConnected,
  requestAccess,
  signTransaction,
} from "@stellar/freighter-api";

export interface WalletConnection {
  address: string;
  network: string;
  networkPassphrase: string;
  walletKind: "varial";
}

export async function checkWalletInstalled(): Promise<boolean> {
  if (typeof window === "undefined") return false;
  try {
    const res = await isConnected();
    return Boolean(res?.isConnected);
  } catch {
    return false;
  }
}

export async function connectVarialTestnet(expectedPassphrase: string): Promise<WalletConnection> {
  const installed = await checkWalletInstalled();
  if (!installed) {
    throw new Error(
      "Varial browser extension was not detected. Install Varial and unlock it on Testnet."
    );
  }

  const net = await getNetworkDetails();
  if (net.error) {
    throw new Error(`Unable to read wallet network: ${net.error.message}`);
  }
  if (net.networkPassphrase !== expectedPassphrase) {
    throw new Error(
      `Wallet is on "${net.network || net.networkPassphrase}" instead of Stellar Testnet ("${expectedPassphrase}"). Switch network in Varial.`
    );
  }

  const access = await requestAccess();
  if (access.error || !access.address) {
    throw new Error(access.error?.message || "Wallet connection access was declined.");
  }

  return {
    address: access.address,
    network: net.network || "TESTNET",
    networkPassphrase: net.networkPassphrase,
    walletKind: "varial",
  };
}

export async function readActiveWalletIfAuthorized(
  expectedPassphrase: string
): Promise<WalletConnection | null> {
  if (typeof window === "undefined") return null;
  try {
    const conn = await isConnected();
    if (!conn.isConnected) return null;
    const addr = await getAddress();
    if (addr.error || !addr.address) return null;
    const net = await getNetworkDetails();
    if (net.error || net.networkPassphrase !== expectedPassphrase) return null;
    return {
      address: addr.address,
      network: net.network || "TESTNET",
      networkPassphrase: net.networkPassphrase,
      walletKind: "varial",
    };
  } catch {
    return null;
  }
}

interface RawWalletSignFallback {
  signedTxXdr: string;
  signerAddress: string;
  error: string | null;
  keys: string[];
}

function readStringField(obj: Record<string, unknown>, key: string): string {
  const val = obj[key];
  return typeof val === "string" && val.length > 0 ? val : "";
}

function parseRawWalletResponse(raw: Record<string, unknown> | null): RawWalletSignFallback {
  if (!raw) return { signedTxXdr: "", signerAddress: "", error: null, keys: [] };
  const signedTxXdr =
    readStringField(raw, "signedTxXdr") ||
    readStringField(raw, "signedTransaction") ||
    readStringField(raw, "signedXdr");
  const signerAddress = readStringField(raw, "signerAddress");

  let error: string | null = null;
  const apiErr = raw.apiError as { message?: unknown } | undefined;
  if (typeof apiErr?.message === "string" && apiErr.message) {
    error = apiErr.message;
  } else if (typeof raw.error === "string" && raw.error) {
    error = raw.error;
  } else if (raw.error && typeof (raw.error as { message?: unknown }).message === "string") {
    error = String((raw.error as { message: unknown }).message);
  }

  const keys = Object.keys(raw).filter((k) => k !== "source" && k !== "messagedId" && k !== "messageId");
  return { signedTxXdr, signerAddress, error, keys };
}

export function makeGuardedWalletSigner(expectedAddress: string, expectedPassphrase: string) {
  return async (txXdr: string) => {
    const net = await getNetworkDetails();
    if (net.error) {
      throw new Error(`Wallet network check failed: ${net.error.message}`);
    }
    if (net.networkPassphrase !== expectedPassphrase) {
      throw new Error(
        `Blocked signing: Varial is connected to "${net.networkPassphrase}", expected Testnet "${expectedPassphrase}".`
      );
    }

    let requestId: unknown = null;
    let rawResponse: Record<string, unknown> | null = null;
    const canListen = typeof window !== "undefined" && typeof window.addEventListener === "function";
    const onMessage = (event: MessageEvent) => {
      if (event.source !== window || !event.data || typeof event.data !== "object") return;
      const data = event.data as Record<string, unknown>;
      if (
        data.source === "FREIGHTER_EXTERNAL_MSG_REQUEST" &&
        data.type === "SUBMIT_TRANSACTION" &&
        data.transactionXdr === txXdr
      ) {
        requestId = data.messageId ?? null;
      } else if (
        data.source === "FREIGHTER_EXTERNAL_MSG_RESPONSE" &&
        requestId !== null &&
        (data.messagedId === requestId || data.messageId === requestId)
      ) {
        rawResponse = data;
      }
    };

    if (canListen) window.addEventListener("message", onMessage);
    let signed: Awaited<ReturnType<typeof signTransaction>>;
    try {
      signed = await signTransaction(txXdr, {
        networkPassphrase: expectedPassphrase,
        address: expectedAddress,
      });
    } finally {
      if (canListen) window.removeEventListener("message", onMessage);
    }

    if (signed.error) {
      throw new Error(`Wallet signing failed: ${signed.error.message}`);
    }

    const fallback = parseRawWalletResponse(rawResponse);
    const signedTxXdr = signed.signedTxXdr || fallback.signedTxXdr;
    const signerAddress = signed.signerAddress || fallback.signerAddress;

    if (!signedTxXdr) {
      if (fallback.error) {
        throw new Error(`Wallet signing failed: ${fallback.error}`);
      }
      if (rawResponse) {
        throw new Error(
          `Wallet returned an empty signed XDR payload (response keys: ${fallback.keys.join(", ") || "none"}). Unlock Varial on Stellar Testnet and approve the signing prompt.`
        );
      }
      throw new Error(
        "Wallet returned an empty signed XDR payload. Unlock Varial on Stellar Testnet and approve the signing prompt."
      );
    }
    if (signerAddress && signerAddress !== expectedAddress) {
      throw new Error(
        `Signer mismatch: wallet signed as ${signerAddress}, expected ${expectedAddress}.`
      );
    }
    return {
      signedTxXdr,
      signerAddress: signerAddress || expectedAddress,
    };
  };
}
