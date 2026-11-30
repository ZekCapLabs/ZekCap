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
  walletKind: "freighter";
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

export async function connectFreighterTestnet(expectedPassphrase: string): Promise<WalletConnection> {
  const installed = await checkWalletInstalled();
  if (!installed) {
    throw new Error(
      "Freighter / Varial browser extension was not detected. Install Freighter and unlock it on Testnet."
    );
  }

  const net = await getNetworkDetails();
  if (net.error) {
    throw new Error(`Unable to read wallet network: ${net.error.message}`);
  }
  if (net.networkPassphrase !== expectedPassphrase) {
    throw new Error(
      `Wallet is on "${net.network || net.networkPassphrase}" instead of Stellar Testnet ("${expectedPassphrase}"). Switch network in Freighter.`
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
    walletKind: "freighter",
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
      walletKind: "freighter",
    };
  } catch {
    return null;
  }
}

export function makeGuardedWalletSigner(expectedAddress: string, expectedPassphrase: string) {
  return async (txXdr: string) => {
    const net = await getNetworkDetails();
    if (net.error) {
      throw new Error(`Wallet network check failed: ${net.error.message}`);
    }
    if (net.networkPassphrase !== expectedPassphrase) {
      throw new Error(
        `Blocked signing: Freighter is connected to "${net.networkPassphrase}", expected Testnet "${expectedPassphrase}".`
      );
    }

    const signed = await signTransaction(txXdr, {
      networkPassphrase: expectedPassphrase,
      address: expectedAddress,
    });
    if (signed.error) {
      throw new Error(`Wallet signing failed: ${signed.error.message}`);
    }
    if (!signed.signedTxXdr) {
      throw new Error("Wallet returned an empty signed XDR payload.");
    }
    if (signed.signerAddress && signed.signerAddress !== expectedAddress) {
      throw new Error(
        `Signer mismatch: wallet signed as ${signed.signerAddress}, expected ${expectedAddress}.`
      );
    }
    return {
      signedTxXdr: signed.signedTxXdr,
      signerAddress: signed.signerAddress || expectedAddress,
    };
  };
}
