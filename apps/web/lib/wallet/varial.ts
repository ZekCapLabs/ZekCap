import {
  getAddress,
  getNetworkDetails,
  isConnected,
  requestAccess,
  signTransaction,
  WatchWalletChanges,
} from "@stellar/freighter-api";
import type { WalletAdapter } from "./types";
import { assertSupportedAccount, assertTestnetPassphrase, assertValidUnsignedXdr, verifySignedTransaction } from "./guards";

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

/**
 * Varial signing path kept as it was before multi-wallet support, including the raw
 * extension-message fallback for builds where freighter-api drops the signed XDR.
 */
export function makeVarialSigner(expectedAddress: string, expectedPassphrase: string) {
  return async (txXdr: string) => {
    assertTestnetPassphrase(expectedPassphrase);
    assertSupportedAccount(expectedAddress);
    assertValidUnsignedXdr(txXdr, expectedPassphrase);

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
    const expectedOrigin = canListen ? window.location?.origin : undefined;
    const onMessage = (event: MessageEvent) => {
      if (event.source !== window || !event.data || typeof event.data !== "object") return;
      if (expectedOrigin && event.origin !== expectedOrigin) return;
      const data = event.data as Record<string, unknown>;
      if (
        data.source === "FREIGHTER_EXTERNAL_MSG_REQUEST" &&
        data.type === "SUBMIT_TRANSACTION" &&
        data.transactionXdr === txXdr
      ) {
        if (requestId === null) requestId = data.messageId ?? null;
      } else if (
        data.source === "FREIGHTER_EXTERNAL_MSG_RESPONSE" &&
        requestId !== null &&
        rawResponse === null &&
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
    verifySignedTransaction(txXdr, signedTxXdr, expectedPassphrase, expectedAddress);
    return {
      signedTxXdr,
      signerAddress: signerAddress || expectedAddress,
    };
  };
}

async function checkVarialInstalled(): Promise<boolean> {
  if (typeof window === "undefined") return false;
  try {
    const res = await isConnected();
    return Boolean(res?.isConnected);
  } catch {
    return false;
  }
}

export const varialAdapter: WalletAdapter = {
  id: "varial",
  name: "Varial",
  icon: "https://stellar.creit.tech/wallet-icons/varial.png",
  url: "https://varialwallet.com",
  kind: "extension",
  capabilities: { networkQuery: true, signAuthEntry: true, changeEvents: true, mobile: false },
  isAvailable: checkVarialInstalled,
  async connect() {
    if (!(await checkVarialInstalled())) {
      throw new Error("Varial browser extension was not detected. Install Varial and unlock it on Testnet.");
    }
    const access = await requestAccess();
    if (access.error || !access.address) {
      throw new Error(access.error?.message || "Wallet connection access was declined.");
    }
    return { address: access.address };
  },
  async restore() {
    if (typeof window === "undefined") return null;
    try {
      const conn = await isConnected();
      if (!conn.isConnected) return null;
      const addr = await getAddress();
      if (addr.error || !addr.address) return null;
      return { address: addr.address };
    } catch {
      return null;
    }
  },
  async getNetworkPassphrase() {
    const net = await getNetworkDetails();
    if (net.error) throw new Error(`Unable to read wallet network: ${net.error.message}`);
    return net.networkPassphrase;
  },
  signTransaction(txXdr, opts) {
    return makeVarialSigner(opts.address, opts.networkPassphrase)(txXdr);
  },
  async disconnect() {
    // Varial has no programmatic disconnect; access stays granted in the extension.
  },
  watch(onChange) {
    const watcher = new WatchWalletChanges(3000);
    let first = true;
    watcher.watch((info) => {
      if (info.error || !info.address) {
        first = false;
        onChange({ disconnected: true });
        return;
      }
      if (first) {
        first = false;
        onChange({
          address: info.address,
          networkPassphrase: info.networkPassphrase || undefined,
        });
        return;
      }
      onChange({
        address: info.address,
        networkPassphrase: info.networkPassphrase || undefined,
      });
    });
    return () => watcher.stop();
  },
};
