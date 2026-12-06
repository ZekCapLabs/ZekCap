import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Account, Keypair, Networks, Operation, StrKey, TransactionBuilder } from "@stellar/stellar-sdk";
import {
  __setAdaptersForTests,
  applyWalletChange,
  connectWallet,
  disconnectWallet,
  getActiveSession,
  makeGuardedWalletSigner,
  restoreWallet,
  type WalletAdapter,
  type WalletId,
} from "../../apps/web/lib/wallet";
import { __resetSessionForTests } from "../../apps/web/lib/wallet/session";
import { verifySignedTransaction } from "../../apps/web/lib/wallet/guards";
import { __setSigningPolicyForTests } from "../../apps/web/lib/wallet/policy";
import { addressBinding } from "../../sdk/credentials/codec";

// All wallets below are deterministic mocks. None of these results count as a real-wallet check.
const PASS = Networks.TESTNET;
const PUBLIC = Networks.PUBLIC;

// A call to a contract the test signing policy allows; the policy itself is covered in tx-policy.test.ts.
const TEST_CONTRACT = StrKey.encodeContract(Buffer.alloc(32, 7));
const TEST_POLICY = {
  contracts: new Set([TEST_CONTRACT]),
  issuers: new Set<string>(),
  maxFeeStroops: 100_000_000n,
  maxValiditySec: 600,
};

function buildTx(source: string, memoSeq = "1"): string {
  return new TransactionBuilder(new Account(source, memoSeq), { fee: "100", networkPassphrase: PASS })
    .addOperation(Operation.invokeContractFunction({ contract: TEST_CONTRACT, function: "repay", args: [] }))
    .setTimeout(300)
    .build()
    .toXDR();
}

function signXdr(txXdr: string, kp: Keypair, passphrase: string = PASS): string {
  const tx = TransactionBuilder.fromXDR(txXdr, passphrase);
  tx.sign(kp);
  return tx.toXDR();
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (v: T) => void;
  reject: (e: unknown) => void;
}
function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

interface MockOptions {
  id?: WalletId;
  name?: string;
  keypair?: Keypair;
  available?: boolean;
  network?: string | null;
  connect?: () => Promise<{ address: string }>;
  sign?: (txXdr: string, opts: { address: string; networkPassphrase: string }) => Promise<{ signedTxXdr: string; signerAddress?: string }>;
  restore?: (stored: string | null) => Promise<{ address: string } | null>;
}

type MockAdapter = WalletAdapter & {
  disconnects: number;
  emit: (c: { address?: string; networkPassphrase?: string; disconnected?: boolean }) => void;
  setKeypair: (kp: Keypair) => void;
};

function mockAdapter(o: MockOptions = {}): MockAdapter {
  let kp = o.keypair ?? Keypair.random();
  let listener: ((c: { address?: string; networkPassphrase?: string; disconnected?: boolean }) => void) | null = null;
  const adapter: MockAdapter = {
    id: o.id ?? "lobstr",
    name: o.name ?? "MockWallet",
    icon: "",
    url: "https://example.test",
    kind: "extension",
    capabilities: { networkQuery: o.network !== null, signAuthEntry: false, changeEvents: true, mobile: false },
    disconnects: 0,
    isAvailable: async () => o.available ?? true,
    connect: o.connect ?? (async () => ({ address: kp.publicKey() })),
    restore: o.restore ?? (async (stored) => (stored ? { address: stored } : null)),
    getNetworkPassphrase: async () => (o.network === undefined ? PASS : o.network),
    signTransaction:
      o.sign ??
      (async (txXdr, opts) => ({ signedTxXdr: signXdr(txXdr, kp, opts.networkPassphrase), signerAddress: kp.publicKey() })),
    async disconnect() {
      adapter.disconnects += 1;
    },
    watch(fn) {
      listener = fn;
      return () => {
        listener = null;
      };
    },
    emit: (c) => listener?.(c),
    setKeypair: (next) => {
      kp = next;
    },
  };
  return adapter;
}

function stubStorage() {
  const store = new Map<string, string>();
  vi.stubGlobal("window", {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    },
  });
  return store;
}

beforeEach(() => {
  __resetSessionForTests();
  __setSigningPolicyForTests(TEST_POLICY);
});
afterEach(() => {
  __setAdaptersForTests(null);
  __setSigningPolicyForTests(null);
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("wallet provider: connect, select, disconnect", () => {
  it("connects through the chosen wallet and exposes account, network and wallet name", async () => {
    const lobstr = mockAdapter({ id: "lobstr", name: "LOBSTR" });
    __setAdaptersForTests([lobstr]);
    const conn = await connectWallet("lobstr", PASS);
    expect(conn.walletKind).toBe("lobstr");
    expect(conn.walletName).toBe("LOBSTR");
    expect(conn.networkPassphrase).toBe(PASS);
    expect(getActiveSession()?.address).toBe(conn.address);
  });

  it("disconnect clears the session, the stored choice and calls the wallet", async () => {
    const store = stubStorage();
    const a = mockAdapter();
    __setAdaptersForTests([a]);
    await connectWallet("lobstr", PASS);
    expect(store.get("zekcap_wallet_v1")).toContain("lobstr");
    await disconnectWallet();
    expect(getActiveSession()).toBeNull();
    expect(store.has("zekcap_wallet_v1")).toBe(false);
    expect(a.disconnects).toBe(1);
  });

  it("persists only the wallet id and public address", async () => {
    const store = stubStorage();
    const kp = Keypair.random();
    __setAdaptersForTests([mockAdapter({ keypair: kp })]);
    await connectWallet("lobstr", PASS);
    const saved = JSON.parse(store.get("zekcap_wallet_v1") ?? "{}");
    expect(Object.keys(saved).sort()).toEqual(["address", "id"]);
    expect(JSON.stringify([...store.values()])).not.toContain(kp.secret());
  });

  it("switching wallets replaces the session; same account keeps the same identity", async () => {
    const kp = Keypair.random();
    const lobstr = mockAdapter({ id: "lobstr", keypair: kp });
    const xbull = mockAdapter({ id: "xbull", keypair: kp });
    __setAdaptersForTests([lobstr, xbull]);
    const first = await connectWallet("lobstr", PASS);
    const second = await connectWallet("xbull", PASS);
    expect(getActiveSession()?.adapter.id).toBe("xbull");
    expect(second.address).toBe(first.address);
    expect(await addressBinding(second.address)).toBe(await addressBinding(first.address));
  });

  it("rejects an unknown wallet id", async () => {
    __setAdaptersForTests([mockAdapter()]);
    await expect(connectWallet("hana", PASS)).rejects.toMatchObject({ code: "unsupported" });
  });

  it("reports an unavailable wallet without creating a session", async () => {
    __setAdaptersForTests([mockAdapter({ available: false, name: "Hana Wallet", id: "hana" })]);
    await expect(connectWallet("hana", PASS)).rejects.toMatchObject({ code: "unavailable" });
    expect(getActiveSession()).toBeNull();
  });

  it("blocks connecting while the wallet reports another network", async () => {
    __setAdaptersForTests([mockAdapter({ network: PUBLIC })]);
    await expect(connectWallet("lobstr", PASS)).rejects.toMatchObject({ code: "wrong_network" });
    expect(getActiveSession()).toBeNull();
  });

  it("refuses non-Testnet deployments before touching the wallet", async () => {
    __setAdaptersForTests([mockAdapter()]);
    await expect(connectWallet("lobstr", PUBLIC)).rejects.toMatchObject({ code: "wrong_network" });
  });

  it("refuses contract and muxed accounts", async () => {
    const contract = StrKey.encodeContract(Buffer.alloc(32, 7));
    __setAdaptersForTests([mockAdapter({ connect: async () => ({ address: contract }) })]);
    await expect(connectWallet("lobstr", PASS)).rejects.toMatchObject({ code: "unsupported" });
    expect(getActiveSession()).toBeNull();
  });

  it("maps a user rejection to a typed error", async () => {
    __setAdaptersForTests([mockAdapter({ connect: async () => Promise.reject({ code: -4, message: "User rejected" }) })]);
    await expect(connectWallet("lobstr", PASS)).rejects.toMatchObject({ code: "rejected" });
  });

  it("times out a wallet that never answers", async () => {
    vi.useFakeTimers();
    __setAdaptersForTests([mockAdapter({ connect: () => new Promise(() => undefined) })]);
    const p = connectWallet("lobstr", PASS);
    const check = expect(p).rejects.toMatchObject({ code: "timeout" });
    await vi.advanceTimersByTimeAsync(181_000);
    await check;
    expect(getActiveSession()).toBeNull();
  });
});

describe("wallet provider: stale responses", () => {
  it("a slow connect that finishes after a newer one never replaces the session", async () => {
    const slow = deferred<{ address: string }>();
    const oldKp = Keypair.random();
    const a = mockAdapter({ id: "albedo", connect: () => slow.promise });
    const b = mockAdapter({ id: "xbull" });
    __setAdaptersForTests([a, b]);
    const first = connectWallet("albedo", PASS);
    const second = await connectWallet("xbull", PASS);
    slow.resolve({ address: oldKp.publicKey() });
    await expect(first).rejects.toMatchObject({ code: "stale" });
    expect(getActiveSession()?.address).toBe(second.address);
  });

  it("a connect that finishes after disconnect is dropped", async () => {
    const slow = deferred<{ address: string }>();
    __setAdaptersForTests([mockAdapter({ connect: () => slow.promise })]);
    const p = connectWallet("lobstr", PASS);
    await disconnectWallet();
    slow.resolve({ address: Keypair.random().publicKey() });
    await expect(p).rejects.toMatchObject({ code: "stale" });
    expect(getActiveSession()).toBeNull();
  });
});

describe("wallet provider: account and network changes", () => {
  it("account change moves the session to the new account and bumps the generation", async () => {
    const a = mockAdapter();
    __setAdaptersForTests([a]);
    await connectWallet("lobstr", PASS);
    const before = getActiveSession()!;
    const other = Keypair.random().publicKey();
    expect(applyWalletChange({ address: other }, PASS)).toBe("account");
    expect(getActiveSession()?.address).toBe(other);
    expect(getActiveSession()!.generation).toBeGreaterThan(before.generation);
  });

  it("same account reported again changes nothing", async () => {
    __setAdaptersForTests([mockAdapter()]);
    const conn = await connectWallet("lobstr", PASS);
    const gen = getActiveSession()!.generation;
    expect(applyWalletChange({ address: conn.address, networkPassphrase: PASS }, PASS)).toBe("none");
    expect(getActiveSession()!.generation).toBe(gen);
  });

  it("leaving Testnet disconnects the session", async () => {
    __setAdaptersForTests([mockAdapter()]);
    await connectWallet("lobstr", PASS);
    expect(applyWalletChange({ networkPassphrase: PUBLIC }, PASS)).toBe("network");
    expect(getActiveSession()).toBeNull();
  });

  it("wallet-side disconnect clears the session", async () => {
    __setAdaptersForTests([mockAdapter()]);
    await connectWallet("lobstr", PASS);
    expect(applyWalletChange({ disconnected: true }, PASS)).toBe("disconnected");
    expect(getActiveSession()).toBeNull();
  });
});

describe("guarded signer: transaction integrity", () => {
  it("accepts an unmodified transaction signed by the connected account", async () => {
    const kp = Keypair.random();
    __setAdaptersForTests([mockAdapter({ keypair: kp })]);
    await connectWallet("lobstr", PASS);
    const tx = buildTx(kp.publicKey());
    const res = await makeGuardedWalletSigner(kp.publicKey(), PASS)(tx);
    expect(res.signerAddress).toBe(kp.publicKey());
    expect(() => verifySignedTransaction(tx, res.signedTxXdr, PASS, kp.publicKey())).not.toThrow();
  });

  it("rejects a wallet that returns a modified payload", async () => {
    const kp = Keypair.random();
    __setAdaptersForTests([
      mockAdapter({
        keypair: kp,
        sign: async () => ({ signedTxXdr: signXdr(buildTx(kp.publicKey(), "41"), kp), signerAddress: kp.publicKey() }),
      }),
    ]);
    await connectWallet("lobstr", PASS);
    await expect(makeGuardedWalletSigner(kp.publicKey(), PASS)(buildTx(kp.publicKey()))).rejects.toMatchObject({
      code: "tampered",
    });
  });

  it("rejects garbage instead of a transaction", async () => {
    const kp = Keypair.random();
    __setAdaptersForTests([mockAdapter({ keypair: kp, sign: async () => ({ signedTxXdr: "AAAA_SIGNED" }) })]);
    await connectWallet("lobstr", PASS);
    await expect(makeGuardedWalletSigner(kp.publicKey(), PASS)(buildTx(kp.publicKey()))).rejects.toMatchObject({
      code: "tampered",
    });
  });

  it("rejects a signature from another key even when the wallet claims the right signer", async () => {
    const kp = Keypair.random();
    const intruder = Keypair.random();
    __setAdaptersForTests([
      mockAdapter({
        keypair: kp,
        sign: async (txXdr) => ({ signedTxXdr: signXdr(txXdr, intruder), signerAddress: kp.publicKey() }),
      }),
    ]);
    await connectWallet("lobstr", PASS);
    await expect(makeGuardedWalletSigner(kp.publicKey(), PASS)(buildTx(kp.publicKey()))).rejects.toMatchObject({
      code: "account_mismatch",
    });
  });

  it("rejects a mainnet signature from a wallet that cannot report its network", async () => {
    const kp = Keypair.random();
    __setAdaptersForTests([
      mockAdapter({
        keypair: kp,
        network: null,
        sign: async (txXdr) => {
          const tx = TransactionBuilder.fromXDR(txXdr, PASS);
          const mainnetCopy = TransactionBuilder.fromXDR(tx.toXDR(), PUBLIC);
          mainnetCopy.sign(kp);
          return { signedTxXdr: mainnetCopy.toXDR() };
        },
      }),
    ]);
    await connectWallet("lobstr", PASS);
    await expect(makeGuardedWalletSigner(kp.publicKey(), PASS)(buildTx(kp.publicKey()))).rejects.toMatchObject({
      code: "account_mismatch",
    });
  });

  it("blocks signing when the wallet reports another network right before signing", async () => {
    const kp = Keypair.random();
    let net = PASS;
    const a = mockAdapter({ keypair: kp });
    a.getNetworkPassphrase = async () => net;
    __setAdaptersForTests([a]);
    await connectWallet("lobstr", PASS);
    net = PUBLIC;
    await expect(makeGuardedWalletSigner(kp.publicKey(), PASS)(buildTx(kp.publicKey()))).rejects.toMatchObject({
      code: "wrong_network",
    });
  });

  it("rejects an explicit signer mismatch from the wallet", async () => {
    const kp = Keypair.random();
    const other = Keypair.random().publicKey();
    __setAdaptersForTests([
      mockAdapter({ keypair: kp, sign: async (txXdr) => ({ signedTxXdr: signXdr(txXdr, kp), signerAddress: other }) }),
    ]);
    await connectWallet("lobstr", PASS);
    await expect(makeGuardedWalletSigner(kp.publicKey(), PASS)(buildTx(kp.publicKey()))).rejects.toThrow(
      `Signer mismatch: wallet signed as ${other}`
    );
  });

  it("refuses to sign without a connected wallet", async () => {
    const kp = Keypair.random();
    await expect(makeGuardedWalletSigner(kp.publicKey(), PASS)(buildTx(kp.publicKey()))).rejects.toMatchObject({
      code: "not_connected",
    });
  });

  it("maps a rejected signature prompt", async () => {
    const kp = Keypair.random();
    __setAdaptersForTests([mockAdapter({ keypair: kp, sign: async () => Promise.reject(new Error("User declined")) })]);
    await connectWallet("lobstr", PASS);
    await expect(makeGuardedWalletSigner(kp.publicKey(), PASS)(buildTx(kp.publicKey()))).rejects.toMatchObject({
      code: "rejected",
    });
  });

  it("maps an unsupported signing capability", async () => {
    const kp = Keypair.random();
    __setAdaptersForTests([
      mockAdapter({ keypair: kp, sign: async () => Promise.reject({ code: -3, message: 'X does not support the "signTransaction" function' }) }),
    ]);
    await connectWallet("lobstr", PASS);
    await expect(makeGuardedWalletSigner(kp.publicKey(), PASS)(buildTx(kp.publicKey()))).rejects.toMatchObject({
      code: "unsupported",
    });
  });
});

describe("integration: account switching against proofs and pending signatures", () => {
  it("a different account cannot reuse the previous account's proof or transaction", async () => {
    const alice = Keypair.random();
    const bob = Keypair.random();
    const a = mockAdapter({ keypair: alice });
    __setAdaptersForTests([a]);
    await connectWallet("lobstr", PASS);
    // The proof's borrower binding is tied to Alice; Bob has a different binding.
    expect(await addressBinding(bob.publicKey())).not.toBe(await addressBinding(alice.publicKey()));
    a.setKeypair(bob);
    applyWalletChange({ address: bob.publicKey() }, PASS);
    // The borrow transaction (and its proof) were built for Alice.
    await expect(makeGuardedWalletSigner(alice.publicKey(), PASS)(buildTx(alice.publicKey()))).rejects.toMatchObject({
      code: "account_mismatch",
    });
  });

  it("switching account while proving: the signer built for the old account is refused", async () => {
    const alice = Keypair.random();
    const bob = Keypair.random();
    const a = mockAdapter({ keypair: alice });
    __setAdaptersForTests([a]);
    await connectWallet("lobstr", PASS);
    const signer = makeGuardedWalletSigner(alice.publicKey(), PASS);
    // Proof generation runs here; the user switches to Bob before signing.
    a.setKeypair(bob);
    applyWalletChange({ address: bob.publicKey() }, PASS);
    await expect(signer(buildTx(alice.publicKey()))).rejects.toMatchObject({ code: "account_mismatch" });
  });

  it("switching account while the signing prompt is open discards the signature", async () => {
    const alice = Keypair.random();
    const bob = Keypair.random();
    const gate = deferred<void>();
    const a = mockAdapter({
      keypair: alice,
      sign: async (txXdr) => {
        await gate.promise;
        return { signedTxXdr: signXdr(txXdr, alice), signerAddress: alice.publicKey() };
      },
    });
    __setAdaptersForTests([a]);
    await connectWallet("lobstr", PASS);
    const pending = makeGuardedWalletSigner(alice.publicKey(), PASS)(buildTx(alice.publicKey()));
    await Promise.resolve();
    applyWalletChange({ address: bob.publicKey() }, PASS);
    gate.resolve();
    await expect(pending).rejects.toMatchObject({ code: "stale" });
  });

  it("disconnect while signing discards the signature", async () => {
    const kp = Keypair.random();
    const gate = deferred<void>();
    __setAdaptersForTests([
      mockAdapter({
        keypair: kp,
        sign: async (txXdr) => {
          await gate.promise;
          return { signedTxXdr: signXdr(txXdr, kp) };
        },
      }),
    ]);
    await connectWallet("lobstr", PASS);
    const pending = makeGuardedWalletSigner(kp.publicKey(), PASS)(buildTx(kp.publicKey()));
    await Promise.resolve();
    await disconnectWallet();
    gate.resolve();
    await expect(pending).rejects.toMatchObject({ code: "stale" });
  });

  it("same account through another wallet keeps signing without a new proof", async () => {
    const kp = Keypair.random();
    __setAdaptersForTests([mockAdapter({ id: "lobstr", keypair: kp }), mockAdapter({ id: "albedo", keypair: kp, network: null })]);
    await connectWallet("lobstr", PASS);
    const tx = buildTx(kp.publicKey());
    await connectWallet("albedo", PASS);
    await expect(makeGuardedWalletSigner(kp.publicKey(), PASS)(tx)).resolves.toMatchObject({ signerAddress: kp.publicKey() });
  });
});

describe("integration: WalletConnect expiry and reconnect", () => {
  it("expired session at signing asks for reconnect, then a fresh pairing works", async () => {
    const kp = Keypair.random();
    let expired = false;
    const wc = mockAdapter({
      id: "wallet_connect",
      name: "WalletConnect",
      keypair: kp,
      network: null,
      sign: async (txXdr) => {
        if (expired) throw new Error("Session expired: no matching key");
        return { signedTxXdr: signXdr(txXdr, kp) };
      },
    });
    __setAdaptersForTests([wc]);
    await connectWallet("wallet_connect", PASS);
    expired = true;
    await expect(makeGuardedWalletSigner(kp.publicKey(), PASS)(buildTx(kp.publicKey()))).rejects.toMatchObject({
      code: "not_connected",
    });
    // The relay reports the deleted session.
    expect(applyWalletChange({ disconnected: true }, PASS)).toBe("disconnected");
    expect(getActiveSession()).toBeNull();
    expired = false;
    await connectWallet("wallet_connect", PASS);
    await expect(makeGuardedWalletSigner(kp.publicKey(), PASS)(buildTx(kp.publicKey()))).resolves.toBeTruthy();
  });

  it("restore after reload drops a dead WalletConnect session instead of reusing it", async () => {
    const store = stubStorage();
    const kp = Keypair.random();
    store.set("zekcap_wallet_v1", JSON.stringify({ id: "wallet_connect", address: kp.publicKey() }));
    __setAdaptersForTests([mockAdapter({ id: "wallet_connect", keypair: kp, network: null, restore: async () => null })]);
    expect(await restoreWallet(PASS)).toBeNull();
    expect(getActiveSession()).toBeNull();
  });

  it("restore brings back a live session for the stored wallet", async () => {
    const store = stubStorage();
    const kp = Keypair.random();
    store.set("zekcap_wallet_v1", JSON.stringify({ id: "xbull", address: kp.publicKey() }));
    __setAdaptersForTests([mockAdapter({ id: "xbull", keypair: kp, network: null })]);
    const conn = await restoreWallet(PASS);
    expect(conn?.walletKind).toBe("xbull");
    expect(conn?.address).toBe(kp.publicKey());
  });

  it("restore without a stored choice falls back to Varial (sessions from the single-wallet build)", async () => {
    stubStorage();
    const kp = Keypair.random();
    __setAdaptersForTests([mockAdapter({ id: "varial", name: "Varial", keypair: kp, restore: async () => ({ address: kp.publicKey() }) })]);
    const conn = await restoreWallet(PASS);
    expect(conn?.walletKind).toBe("varial");
  });

  it("restore rejects a wallet that is now on another network", async () => {
    const store = stubStorage();
    const kp = Keypair.random();
    store.set("zekcap_wallet_v1", JSON.stringify({ id: "varial", address: kp.publicKey() }));
    __setAdaptersForTests([mockAdapter({ id: "varial", keypair: kp, network: PUBLIC })]);
    expect(await restoreWallet(PASS)).toBeNull();
  });
});
