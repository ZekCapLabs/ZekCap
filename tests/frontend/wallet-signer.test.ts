import { afterEach, describe, expect, it, vi } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";

const PASS = "Test SDF Network ; September 2015";

type NetReply = { network: string; networkUrl: string; networkPassphrase: string };
type TxReply = Record<string, unknown>;

async function loadSignerWithFakeWindow(netReply: NetReply, txReply: TxReply) {
  vi.resetModules();
  const listeners = new Set<(event: MessageEvent) => void>();
  const dispatch = (data: Record<string, unknown>) => {
    const event = { source: fakeWindow, data } as unknown as MessageEvent;
    for (const fn of [...listeners]) fn(event);
  };

  const fakeWindow = {
    location: { origin: "https://zekcap.test" },
    addEventListener: (type: string, fn: (event: MessageEvent) => void) => {
      if (type === "message") listeners.add(fn);
    },
    removeEventListener: (type: string, fn: (event: MessageEvent) => void) => {
      listeners.delete(fn);
    },
    postMessage: (msg: Record<string, unknown>) => {
      queueMicrotask(() => {
        // Mirror browser window.postMessage delivery of the request, followed by the extension reply.
        dispatch(msg);
        queueMicrotask(() => {
          if (msg.type === "REQUEST_NETWORK_DETAILS") {
            dispatch({
              source: "FREIGHTER_EXTERNAL_MSG_RESPONSE",
              messagedId: msg.messageId,
              networkDetails: netReply,
            });
          } else if (msg.type === "SUBMIT_TRANSACTION") {
            dispatch({
              source: "FREIGHTER_EXTERNAL_MSG_RESPONSE",
              messagedId: msg.messageId,
              ...txReply,
            });
          }
        });
      });
    },
    listenerCount: () => listeners.size,
  };

  vi.stubGlobal("window", fakeWindow);
  const { makeGuardedWalletSigner } = await import("../../apps/web/lib/wallet");
  return { makeGuardedWalletSigner, fakeWindow };
}

describe("makeGuardedWalletSigner", () => {
  const expectedAddress = Keypair.random().publicKey();
  const testnet = {
    network: "TESTNET",
    networkUrl: "https://horizon-testnet.stellar.org",
    networkPassphrase: PASS,
  };

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("returns signed payload for matching network and signer", async () => {
    const { makeGuardedWalletSigner, fakeWindow } = await loadSignerWithFakeWindow(testnet, {
      signedTransaction: "AAAA_SIGNED",
      signerAddress: expectedAddress,
    });

    const sign = makeGuardedWalletSigner(expectedAddress, PASS);
    await expect(sign("AAAA_UNSIGNED")).resolves.toEqual({
      signedTxXdr: "AAAA_SIGNED",
      signerAddress: expectedAddress,
    });
    expect(fakeWindow.listenerCount()).toBe(0);
  });

  it("blocks signing when wallet network does not match Testnet", async () => {
    const { makeGuardedWalletSigner } = await loadSignerWithFakeWindow(
      {
        network: "PUBLIC",
        networkUrl: "https://horizon.stellar.org",
        networkPassphrase: "Public Global Stellar Network ; September 2015",
      },
      {}
    );

    const sign = makeGuardedWalletSigner(expectedAddress, PASS);
    await expect(sign("AAAA_UNSIGNED")).rejects.toThrow("Blocked signing:");
  });

  it("blocks signer mismatch from wallet response", async () => {
    const otherAddress = Keypair.random().publicKey();
    const { makeGuardedWalletSigner } = await loadSignerWithFakeWindow(testnet, {
      signedTransaction: "AAAA_SIGNED",
      signerAddress: otherAddress,
    });

    const sign = makeGuardedWalletSigner(expectedAddress, PASS);
    await expect(sign("AAAA_UNSIGNED")).rejects.toThrow(`Signer mismatch: wallet signed as ${otherAddress}`);
  });

  it("recovers signedTxXdr from raw extension response when freighter-api misses it", async () => {
    const { makeGuardedWalletSigner, fakeWindow } = await loadSignerWithFakeWindow(testnet, {
      signedTxXdr: "AAAA_FALLBACK",
      signerAddress: expectedAddress,
    });

    const sign = makeGuardedWalletSigner(expectedAddress, PASS);
    await expect(sign("AAAA_UNSIGNED")).resolves.toEqual({
      signedTxXdr: "AAAA_FALLBACK",
      signerAddress: expectedAddress,
    });
    expect(fakeWindow.listenerCount()).toBe(0);
  });

  it("surfaces plain error strings dropped by freighter-api", async () => {
    const { makeGuardedWalletSigner, fakeWindow } = await loadSignerWithFakeWindow(testnet, {
      error: "User rejected signing in Varial",
    });

    const sign = makeGuardedWalletSigner(expectedAddress, PASS);
    await expect(sign("AAAA_UNSIGNED")).rejects.toThrow("Wallet signing failed: User rejected signing in Varial");
    expect(fakeWindow.listenerCount()).toBe(0);
  });

  it("includes diagnostic response keys when payload and error are both empty", async () => {
    const { makeGuardedWalletSigner, fakeWindow } = await loadSignerWithFakeWindow(testnet, {
      signedTransaction: "",
      signerAddress: "",
    });

    const sign = makeGuardedWalletSigner(expectedAddress, PASS);
    await expect(sign("AAAA_UNSIGNED")).rejects.toThrow("response keys: signedTransaction, signerAddress");
    expect(fakeWindow.listenerCount()).toBe(0);
  });
});
