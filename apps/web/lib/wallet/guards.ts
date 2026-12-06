import { FeeBumpTransaction, Keypair, StrKey, TransactionBuilder } from "@stellar/stellar-sdk";
import { WalletError } from "./errors";

export const STELLAR_TESTNET_PASSPHRASE = "Test SDF Network ; September 2015";

/** ZekCap runs on Stellar Testnet only. */
export function assertTestnetPassphrase(expected: string): void {
  if (expected !== STELLAR_TESTNET_PASSPHRASE) {
    throw new WalletError("wrong_network", `Blocked: this deployment only signs on Stellar Testnet, got "${expected}".`);
  }
}

/** Wallets that can report their network must match. Wallets that cannot are checked by the signature. */
export function assertReportedNetwork(reported: string | null, expected: string, walletName: string, prefix = ""): void {
  if (reported === null) return;
  if (reported !== expected) {
    throw new WalletError(
      "wrong_network",
      `${prefix}${walletName} is on "${reported}", expected Stellar Testnet ("${expected}"). Switch the network in ${walletName}.`
    );
  }
}

/** Only classic ed25519 accounts (G...) can sign here; muxed and contract accounts are refused. */
export function assertSupportedAccount(address: string): void {
  if (typeof address !== "string" || !StrKey.isValidEd25519PublicKey(address)) {
    const preview = typeof address === "string" ? address.slice(0, 6) : String(address);
    throw new WalletError("unsupported", `Unsupported account type: ${preview}... Use a Stellar G... account.`);
  }
}

/** Validates that an outgoing XDR string is a well-formed Stellar transaction before prompting any wallet. */
export function assertValidUnsignedXdr(unsignedXdr: string, networkPassphrase: string): void {
  if (typeof unsignedXdr !== "string" || unsignedXdr.trim().length === 0) {
    throw new WalletError("tampered", "Transaction XDR is empty or invalid.");
  }
  try {
    TransactionBuilder.fromXDR(unsignedXdr, networkPassphrase);
  } catch {
    throw new WalletError("tampered", "Could not parse the transaction that was sent for signing.");
  }
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/**
 * The signed envelope must hash to the exact transaction we built, and must carry a valid
 * signature from the expected account over the Testnet network id. This rejects any change
 * the wallet made to the payload, a signature from another account, and a signature made for
 * another network, even for wallets that cannot report their network.
 */
export function verifySignedTransaction(
  unsignedXdr: string,
  signedXdr: string,
  networkPassphrase: string,
  expectedAddress: string
): void {
  assertSupportedAccount(expectedAddress);
  let original;
  let signed;
  try {
    original = TransactionBuilder.fromXDR(unsignedXdr, networkPassphrase);
  } catch {
    throw new WalletError("tampered", "Could not parse the transaction that was sent for signing.");
  }
  try {
    signed = TransactionBuilder.fromXDR(signedXdr, networkPassphrase);
  } catch {
    throw new WalletError("tampered", "Wallet returned a payload that is not a valid Stellar transaction.");
  }
  if (original instanceof FeeBumpTransaction !== signed instanceof FeeBumpTransaction) {
    throw new WalletError("tampered", "Wallet changed the transaction envelope type. Submission blocked.");
  }
  const hash = original.hash();
  if (!sameBytes(hash, signed.hash())) {
    throw new WalletError("tampered", "Wallet returned a modified transaction. Submission blocked.");
  }
  const kp = Keypair.fromPublicKey(expectedAddress);
  const ok = signed.signatures.some((sig) => {
    try {
      return kp.verify(hash, sig.signature);
    } catch {
      return false;
    }
  });
  if (!ok) {
    throw new WalletError(
      "account_mismatch",
      `Wallet signature is not from ${expectedAddress} on Stellar Testnet. It was signed by another account or for another network.`
    );
  }
}
