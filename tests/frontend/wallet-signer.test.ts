import { afterEach, describe, expect, it, vi } from "vitest";
import { Account, Keypair, Networks, Operation, TransactionBuilder } from "@stellar/stellar-sdk";

const PASS = Networks.TESTNET;

type NetReply = { network: string; networkUrl: string; networkPassphrase: string };
type TxReply = Record<string, unknown>;

function buildRawTx(source: string): string {
  return new TransactionBuilder(new Account(source, "1"), { fee: "100", networkPassphrase: PASS })
    .addOperation(Operation.bumpSequence({ bumpTo: "0" }))
    .setTimeout(300)
    .build()
    .toXDR();
}

function signRawTx(rawXdr: string, kp: Keypair): string {
  const tx = TransactionBuilder.fromXDR(rawXdr, PASS);
  tx.sign(kp);
  return tx.toXDR();
}

async function loadSignerWithFakeWindow(netReply: NetReply, txReply: TxReply) {
  vi.resetModules();
  const listeners = new Set<(event: MessageEvent) => void>();
  const dispatch = (data: Record<string, unknown>) => {
    const event = { source: fakeWindow, origin: "https://zekcap.test", data } as unknown as MessageEvent;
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
  // Varial adapter signing path, unchanged from the single-wallet build.
  const { makeVarialSigner: makeGuardedWalletSigner, varialAdapter } = await import("../../apps/web/lib/wallet/varial");
  return { makeGuardedWalletSigner, varialAdapter, fakeWindow };
}

describe("makeGuardedWalletSigner", () => {
  const signerKp = Keypair.random();
  const expectedAddress = signerKp.publicKey();
  const rawTx = buildRawTx(expectedAddress);
  const validSigned = signRawTx(rawTx, signerKp);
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
      signedTransaction: validSigned,
      signerAddress: expectedAddress,
    });

    const sign = makeGuardedWalletSigner(expectedAddress, PASS);
    await expect(sign(rawTx)).resolves.toEqual({
      signedTxXdr: validSigned,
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
    await expect(sign(rawTx)).rejects.toThrow("Blocked signing:");
  });

  it("blocks signer mismatch from wallet response", async () => {
    const otherKp = Keypair.random();
    const otherAddress = otherKp.publicKey();
    const { makeGuardedWalletSigner } = await loadSignerWithFakeWindow(testnet, {
      signedTransaction: signRawTx(rawTx, otherKp),
      signerAddress: otherAddress,
    });

    const sign = makeGuardedWalletSigner(expectedAddress, PASS);
    await expect(sign(rawTx)).rejects.toThrow(`Signer mismatch: wallet signed as ${otherAddress}`);
  });

  it("recovers signedTxXdr from raw extension response when freighter-api misses it", async () => {
    const { makeGuardedWalletSigner, fakeWindow } = await loadSignerWithFakeWindow(testnet, {
      signedTxXdr: validSigned,
      signerAddress: expectedAddress,
    });

    const sign = makeGuardedWalletSigner(expectedAddress, PASS);
    await expect(sign(rawTx)).resolves.toEqual({
      signedTxXdr: validSigned,
      signerAddress: expectedAddress,
    });
    expect(fakeWindow.listenerCount()).toBe(0);
  });

  it("surfaces plain error strings dropped by freighter-api", async () => {
    const { makeGuardedWalletSigner, fakeWindow } = await loadSignerWithFakeWindow(testnet, {
      error: "User rejected signing in Varial",
    });

    const sign = makeGuardedWalletSigner(expectedAddress, PASS);
    await expect(sign(rawTx)).rejects.toThrow("Wallet signing failed: User rejected signing in Varial");
    expect(fakeWindow.listenerCount()).toBe(0);
  });

  it("includes diagnostic response keys when payload and error are both empty", async () => {
    const { makeGuardedWalletSigner, fakeWindow } = await loadSignerWithFakeWindow(testnet, {
      signedTransaction: "",
      signerAddress: "",
    });

    const sign = makeGuardedWalletSigner(expectedAddress, PASS);
    await expect(sign(rawTx)).rejects.toThrow("response keys: signedTransaction, signerAddress");
    expect(fakeWindow.listenerCount()).toBe(0);
  });

  it("varial postMessage fallback ignores cross-origin messages", async () => {
    vi.resetModules();
    const listeners = new Set<(e: MessageEvent) => void>();
    const kp = Keypair.random();
    const txRaw = buildRawTx(kp.publicKey());
    const txSigned = signRawTx(txRaw, kp);
    const fakeWin = {
      location: { origin: "https://app.zekcap.tech" },
      addEventListener: (t: string, fn: (e: MessageEvent) => void) => t === "message" && listeners.add(fn),
      removeEventListener: (_t: string, fn: (e: MessageEvent) => void) => listeners.delete(fn),
      postMessage: (msg: Record<string, unknown>) => {
        queueMicrotask(() => {
          for (const fn of [...listeners]) {
            fn({ source: fakeWin, origin: "https://app.zekcap.tech", data: msg } as unknown as MessageEvent);
          }
          queueMicrotask(() => {
            if (msg.type === "SUBMIT_TRANSACTION") {
              for (const fn of [...listeners]) {
                fn({
                  source: fakeWin,
                  origin: "https://evil.attacker",
                  data: { source: "FREIGHTER_EXTERNAL_MSG_RESPONSE", messagedId: msg.messageId, error: "Spoofed reject" },
                } as unknown as MessageEvent);
              }
            }
            for (const fn of [...listeners]) {
              fn({
                source: fakeWin,
                origin: "https://app.zekcap.tech",
                data:
                  msg.type === "REQUEST_NETWORK_DETAILS"
                    ? {
                        source: "FREIGHTER_EXTERNAL_MSG_RESPONSE",
                        messagedId: msg.messageId,
                        networkDetails: { network: "TESTNET", networkPassphrase: PASS, networkUrl: "" },
                      }
                    : {
                        source: "FREIGHTER_EXTERNAL_MSG_RESPONSE",
                        messagedId: msg.messageId,
                        signedTransaction: txSigned,
                        signerAddress: kp.publicKey(),
                      },
              } as unknown as MessageEvent);
            }
          });
        });
      },
    };
    vi.stubGlobal("window", fakeWin);
    const { varialAdapter } = await import("../../apps/web/lib/wallet/varial");
    const signed = await varialAdapter.signTransaction(txRaw, { address: kp.publicKey(), networkPassphrase: PASS });
    expect(signed.signedTxXdr).toBe(txSigned);
  });

  it("varial.watch emits disconnected on error or empty address", async () => {
    vi.resetModules();
    const listeners = new Set<(e: MessageEvent) => void>();
    const fakeWin = {
      location: { origin: "https://app.zekcap.tech" },
      addEventListener: (t: string, fn: (e: MessageEvent) => void) => t === "message" && listeners.add(fn),
      removeEventListener: (_t: string, fn: (e: MessageEvent) => void) => listeners.delete(fn),
      postMessage: (msg: Record<string, unknown>) => {
        queueMicrotask(() => {
          for (const fn of [...listeners]) {
            fn({ source: fakeWin, origin: "https://app.zekcap.tech", data: msg } as unknown as MessageEvent);
          }
          queueMicrotask(() => {
            const payload =
              msg.type === "REQUEST_NETWORK_DETAILS"
                ? {
                    source: "FREIGHTER_EXTERNAL_MSG_RESPONSE",
                    messagedId: msg.messageId,
                    networkDetails: { network: "TESTNET", networkPassphrase: PASS, networkUrl: "" },
                  }
                : {
                    source: "FREIGHTER_EXTERNAL_MSG_RESPONSE",
                    messagedId: msg.messageId,
                    publicKey: "",
                    apiError: { message: "Locked" },
                  };
            for (const fn of [...listeners]) {
              fn({ source: fakeWin, origin: "https://app.zekcap.tech", data: payload } as unknown as MessageEvent);
            }
          });
        });
      },
    };
    vi.stubGlobal("window", fakeWin);
    const { varialAdapter } = await import("../../apps/web/lib/wallet/varial");
    const events: Array<{ address?: string; networkPassphrase?: string; disconnected?: boolean }> = [];
    const stop = varialAdapter.watch?.((ev) => events.push(ev));
    for (let i = 0; i < 6 && events.length === 0; i++) {
      await new Promise((r) => setTimeout(r, 15));
    }
    expect(events[0]).toEqual({ disconnected: true });
    stop?.();
  });
});
