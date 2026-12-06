export type WalletId = "varial" | "lobstr" | "xbull" | "albedo" | "hana" | "wallet_connect";

export interface WalletCapabilities {
  /** Wallet can report its active network without prompting. Others are checked through the signature. */
  networkQuery: boolean;
  /** Soroban auth entry signing. No ZekCap browser flow needs it today (single invoker). */
  signAuthEntry: boolean;
  /** Wallet emits account or network change events. */
  changeEvents: boolean;
  /** Works on phones (deep link or QR pairing). */
  mobile: boolean;
}

export interface WalletAdapter {
  id: WalletId;
  name: string;
  icon: string;
  url: string;
  kind: "extension" | "web" | "mobile";
  capabilities: WalletCapabilities;
  isAvailable(): Promise<boolean>;
  /** Prompts the user if needed and returns the account the wallet chose. */
  connect(): Promise<{ address: string }>;
  /** Silent: returns the authorized account without any prompt, or null. */
  restore(storedAddress: string | null): Promise<{ address: string } | null>;
  /** Network passphrase the wallet reports, or null when the wallet cannot tell without a prompt. */
  getNetworkPassphrase(): Promise<string | null>;
  signTransaction(
    txXdr: string,
    opts: { address: string; networkPassphrase: string }
  ): Promise<{ signedTxXdr: string; signerAddress?: string }>;
  disconnect(): Promise<void>;
  /** Subscribes to account or network changes. Returns an unsubscribe function. */
  watch?(onChange: (change: { address?: string; networkPassphrase?: string; disconnected?: boolean }) => void): () => void;
}

export interface WalletConnection {
  address: string;
  network: string;
  networkPassphrase: string;
  walletKind: WalletId;
  walletName: string;
}

export interface WalletOption {
  id: WalletId;
  name: string;
  icon: string;
  url: string;
  kind: WalletAdapter["kind"];
  available: boolean;
  capabilities: WalletCapabilities;
}
