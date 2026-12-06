import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { Account, Keypair, Networks, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { middleware } from "../../apps/web/middleware";
import { POST as waitlistPost } from "../../apps/web/app/api/waitlist/route";
import { buildBorrowProofKey, hostRedirect, safeDecodeParam, safeNext, sanitizeTxHash } from "../../apps/web/lib/site";
import { toWalletError, WalletError } from "../../apps/web/lib/wallet/errors";
import { assertSupportedAccount, verifySignedTransaction } from "../../apps/web/lib/wallet/guards";
import { kitAdapters } from "../../apps/web/lib/wallet/kit";
import { __setAdaptersForTests, applyWalletChange, cancelPendingConnect, connectWallet, disconnectWallet, getActiveSession } from "../../apps/web/lib/wallet";
import { __resetSessionForTests } from "../../apps/web/lib/wallet/session";
import { attributesV3, setPassportV3, usePassportV3, validatePassportV3, type PassportV3 } from "../../apps/web/lib/passport-v3";
import { clearRecordedLoanTxs, readRecordedLoanTxs, recordLoanTx } from "../../apps/web/lib/v3-tx";
import { signedTransferAmount } from "../../apps/web/lib/send-checked";
import { createBorrowerCommitmentPayload, issueOrRenewCredential } from "../../apps/issuer/src/roster";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const PASS = Networks.TESTNET;
const ISSUER_ADDR = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const tempDirs: string[] = [];

beforeEach(() => {
  __resetSessionForTests();
  __setAdaptersForTests(null);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
  delete process.env.ENABLE_APP_SUBDOMAIN_REDIRECT;
  delete process.env.TELEGRAM_BOT_TOKEN;
  delete process.env.TELEGRAM_CHAT_ID;
  delete process.env.WAITLIST_STORAGE_PATH;
  while (tempDirs.length) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("Security Hardening (Middleware & Host Redirects)", () => {
  it("ignores spoofed x-forwarded-host and authority-smuggling Host headers on root", () => {
    const req1 = new NextRequest("https://zekcap.tech/", {
      headers: {
        host: "zekcap.tech",
        "x-forwarded-host": "app.evil.com",
        "x-forwarded-proto": "http",
      },
    });
    const res1 = middleware(req1);
    expect(res1.headers.get("location")).toBeNull();

    const req2 = new NextRequest("https://zekcap.tech/", {
      headers: {
        host: "app.zekcap.tech@evil.com",
        "x-forwarded-proto": "javascript",
      },
    });
    const res2 = middleware(req2);
    expect(res2.headers.get("location")).toBeNull();
  });

  it("ignores spoofed host headers on subdomain redirect routes when ENABLE_APP_SUBDOMAIN_REDIRECT=true", () => {
    process.env.ENABLE_APP_SUBDOMAIN_REDIRECT = "true";
    const req = new NextRequest("https://zekcap.tech/dashboard", {
      headers: {
        host: "zekcap.tech",
        "x-forwarded-host": "evil.com",
      },
    });
    const res = middleware(req);
    const loc = res.headers.get("location");
    if (loc) {
      expect(new URL(loc).hostname).toBe("app.zekcap.tech");
    }
  });

  it("blocks x-forwarded-host on app host marketing redirects and rejects unallowlisted Host headers", () => {
    const waitlistReq = new NextRequest("https://app.zekcap.tech/waitlist", {
      headers: {
        host: "app.zekcap.tech",
        "x-forwarded-host": "app.evil.com",
      },
    });
    const waitlistRes = middleware(waitlistReq);
    expect(waitlistRes.headers.get("location")).toBe("https://zekcap.tech/waitlist");

    expect(
      hostRedirect({
        headers: { get: (k) => (k === "host" ? "evil.com" : null) },
        pathname: "/dashboard",
        search: "",
        appRedirectEnabled: true,
      })
    ).toBeNull();
  });

  it("safeNext, safeDecodeParam, sanitizeTxHash, and buildBorrowProofKey block injection and bind proofs", () => {
    expect(safeNext("/\tevil.com", "/fallback")).toBe("/fallback");
    expect(safeNext("//evil.com", "/fallback")).toBe("/fallback");
    expect(safeNext("https://evil.com", "/fallback")).toBe("/fallback");
    expect(safeNext("/dashboard/borrow?asset=xlm", "/fallback")).toBe("/dashboard/borrow?asset=xlm");

    expect(() => safeDecodeParam("%ZZ", "A")).not.toThrow();
    expect(safeDecodeParam("%ZZ", "A")).toBe("A");
    expect(safeDecodeParam("market%20A")).toBe("market A");

    expect(sanitizeTxHash("../../etc/passwd")).toBe("");
    const validHash = "A".repeat(64);
    expect(sanitizeTxHash(validHash)).toBe("a".repeat(64));

    const k1 = buildBorrowProofKey({ leafHex: "aa", ownerBindingHex: "bb", requestUsd: "100", priceTimestamp: "1000" });
    const k2 = buildBorrowProofKey({ leafHex: "aa", ownerBindingHex: "bb", requestUsd: "100", priceTimestamp: "1001" });
    const k3 = buildBorrowProofKey({ leafHex: "cc", ownerBindingHex: "bb", requestUsd: "100", priceTimestamp: "1000" });
    expect(k1).not.toBe(k2);
    expect(k1).not.toBe(k3);
  });
});

describe("Security Hardening (/api/waitlist)", () => {
  it("rejects non-JSON content-type (415), cross-site requests (403), oversized bodies (413), and spoofed sourceHost", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "zekcap-wl-api-"));
    tempDirs.push(dir);
    process.env.WAITLIST_STORAGE_PATH = path.join(dir, "wl.jsonl");

    const badCt = await waitlistPost(
      new NextRequest("https://zekcap.tech/api/waitlist", {
        method: "POST",
        headers: { "content-type": "text/plain", host: "zekcap.tech" },
        body: JSON.stringify({ role: "borrower", email: "a@b.com", consent: true }),
      })
    );
    expect(badCt.status).toBe(415);

    const crossSite = await waitlistPost(
      new NextRequest("https://zekcap.tech/api/waitlist", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "sec-fetch-site": "cross-site",
          host: "zekcap.tech",
        },
        body: JSON.stringify({ role: "borrower", email: "a@b.com", consent: true }),
      })
    );
    expect(crossSite.status).toBe(403);

    const tooBig = await waitlistPost(
      new NextRequest("https://zekcap.tech/api/waitlist", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "sec-fetch-site": "same-origin",
          host: "zekcap.tech",
        },
        body: JSON.stringify({ role: "borrower", email: "a@b.com", consent: true, note: "a".repeat(20_000) }),
      })
    );
    expect(tooBig.status).toBe(413);
  });

  it("does not leak telegramDelivered in 201 JSON and does not allow >2000-IP burst or X-Forwarded-For spoofing to wipe rate limit", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "zekcap-wl-rl-"));
    tempDirs.push(dir);
    process.env.WAITLIST_STORAGE_PATH = path.join(dir, "wl.jsonl");

    const makeReq = (xff: string, realIp = "203.0.113.55") =>
      waitlistPost(
        new NextRequest("https://zekcap.tech/api/waitlist", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "sec-fetch-site": "same-origin",
            host: "zekcap.tech",
            "x-forwarded-for": `${xff}, ${realIp}`,
            "x-real-ip": realIp,
          },
          body: JSON.stringify({ role: "borrower", email: "rl@example.com", consent: true }),
        })
      );

    const first = await makeReq("10.0.0.1");
    expect(first.status).toBe(201);
    const json = (await first.json()) as Record<string, unknown>;
    expect("telegramDelivered" in json).toBe(false);

    // 5 more from same real IP with rotating spoofed leftmost X-Forwarded-For should hit 429 on 7th
    for (let i = 2; i <= 6; i++) {
      expect((await makeReq(`10.0.0.${i}`)).status).toBe(201);
    }
    expect((await makeReq("10.0.0.99")).status).toBe(429);

    // Probing 2100 different real IPs must NOT wipe the existing block via ipHits.clear()
    for (let i = 0; i < 2100; i++) {
      await waitlistPost(
        new NextRequest("https://zekcap.tech/api/waitlist", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "sec-fetch-site": "same-origin",
            host: "zekcap.tech",
            "x-real-ip": `198.51.${Math.floor(i / 256)}.${i % 256}`,
          },
          body: JSON.stringify({ role: "borrower", email: "flood@example.com", consent: true }),
        })
      );
    }
    expect((await makeReq("10.0.0.100")).status).toBe(429);
  });
});

describe("Security Hardening (Wallet, Varial, Kit, Passport V3, Storage)", () => {
  it("assertSupportedAccount throws WalletError('unsupported') instead of TypeError on non-string address", () => {
    expect(() => assertSupportedAccount(undefined as unknown as string)).toThrow(WalletError);
    try {
      assertSupportedAccount(undefined as unknown as string);
    } catch (e) {
      expect((e as WalletError).code).toBe("unsupported");
    }
  });

  it("toWalletError classifies xBull EmptyError as rejected and does not misclassify generic 'session' text", () => {
    expect(toWalletError(new Error("no elements in sequence"), "xBull").code).toBe("rejected");
    expect(toWalletError(new Error("Invalid session parameter"), "Lobstr").code).toBe("unknown");
  });

  it("xbull capability flags match actual module signAuthEntry support (false)", () => {
    const xbull = kitAdapters.find((a) => a.id === "xbull");
    expect(xbull?.capabilities.signAuthEntry).toBe(false);
  });

  it("makeVarialSigner enforces Testnet passphrase directly", async () => {
    vi.resetModules();
    vi.stubGlobal("window", { location: { origin: "https://app.zekcap.tech" } });
    const { makeVarialSigner: dynamicSigner } = await import("../../apps/web/lib/wallet/varial");
    const kp = Keypair.random();
    await expect(dynamicSigner(kp.publicKey(), Networks.PUBLIC)("AAAA")).rejects.toThrow(/Testnet|wrong_network/i);
  });

  it("recordLoanTx blocks prototype pollution keys (__proto__)", () => {
    const sess = new Map<string, string>();
    vi.stubGlobal("window", {
      sessionStorage: {
        getItem: (k: string) => sess.get(k) ?? null,
        setItem: (k: string, v: string) => sess.set(k, v),
        removeItem: (k: string) => sess.delete(k),
      },
    });
    recordLoanTx("__proto__", "polluted_prop", "borrow", "abc123");
    expect(({} as Record<string, unknown>).polluted_prop).toBeUndefined();
    expect(readRecordedLoanTxs("__proto__")).toEqual({});
  });

  it("signedTransferAmount ignores non-XLM-SAC transfer calls when expectedXlmContract is passed", () => {
    const kp = Keypair.random();
    const attackerContract = Keypair.random().publicKey();
    const fakeTx = {
      built: {
        operations: [
          {
            auth: [
              {
                rootInvocation: {
                  function: {
                    value: {
                      contractAddress: attackerContract,
                      functionName: "transfer",
                      args: [],
                    },
                  },
                  subInvocations: [],
                },
              },
            ],
          },
        ],
      },
    };
    expect(signedTransferAmount(fakeTx as never, kp.publicKey(), kp.publicKey())).toBeNull();
  });

  it("validatePassportV3 strips unexpected properties and requires string subjectRef without prototype/type crashes", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "zekcap-p3-sec-"));
    tempDirs.push(dir);
    const rosterPath = path.join(dir, "roster.json");
    const kp = Keypair.random();
    const b = await createBorrowerCommitmentPayload("valid-sub");
    const { envelope } = await issueOrRenewCredential(rosterPath, ISSUER_ADDR, {
      subjectRef: "valid-sub",
      secretCommitmentHex: b.issuerRequest.secretCommitmentHex,
      income: "10000000000",
      monthlyDebt: "0",
      assets: "10000000000",
      allowance: "10000000000",
      expiryEpoch: "25000",
      ownerAddress: kp.publicKey(),
      v3: {
        totalAssets: "10000000000",
        liabilities: "0",
        relationshipStartEpoch: "20000",
        issuanceEpoch: "20100",
        riskFlags: "1",
      },
    });

    const malformed = {
      schema: "zekcap.local-credential.v1",
      subjectSecretHex: b.localSecret.subjectSecretHex,
      envelope: {
        ...envelope,
        subjectRef: 12345,
        extraInjectedProp: "evil",
      },
    };
    await expect(validatePassportV3(malformed)).rejects.toThrow();
  });

  it("clearWalletSession helpers or disconnect clears V3 passport from sessionStorage", async () => {
    const sess = new Map<string, string>();
    const loc = new Map<string, string>();
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (k: string) => loc.get(k) ?? null,
        setItem: (k: string, v: string) => loc.set(k, v),
        removeItem: (k: string) => loc.delete(k),
      },
      sessionStorage: {
        getItem: (k: string) => sess.get(k) ?? null,
        setItem: (k: string, v: string) => sess.set(k, v),
        removeItem: (k: string) => sess.delete(k),
      },
    });

    const dir = mkdtempSync(path.join(os.tmpdir(), "zekcap-disc-"));
    tempDirs.push(dir);
    const kp = Keypair.random();
    const b = await createBorrowerCommitmentPayload("disc-sub");
    const { envelope } = await issueOrRenewCredential(path.join(dir, "roster.json"), ISSUER_ADDR, {
      subjectRef: "disc-sub",
      secretCommitmentHex: b.issuerRequest.secretCommitmentHex,
      income: "10000000000",
      monthlyDebt: "0",
      assets: "10000000000",
      allowance: "10000000000",
      expiryEpoch: "25000",
      ownerAddress: kp.publicKey(),
      v3: {
        totalAssets: "10000000000",
        liabilities: "0",
        relationshipStartEpoch: "20000",
        issuanceEpoch: "20100",
        riskFlags: "1",
      },
    });
    const cred: PassportV3 = {
      schema: "zekcap.local-credential.v1",
      sensitiveWarning: "DO NOT UPLOAD OR COMMIT THIS FILE. Contains borrower subject_secret.",
      subjectSecretHex: b.localSecret.subjectSecretHex,
      envelope,
    };
    setPassportV3(cred, true);
    expect(sess.get("zekcap_session_passport_v3")).toBeDefined();

    __setAdaptersForTests([
      {
        id: "lobstr",
        name: "LOBSTR",
        icon: "",
        url: "",
        kind: "extension",
        capabilities: { networkQuery: false, signAuthEntry: false, changeEvents: false, mobile: false },
        isAvailable: async () => true,
        connect: async () => ({ address: kp.publicKey() }),
        restore: async () => ({ address: kp.publicKey() }),
        getNetworkPassphrase: async () => null,
        signTransaction: async () => ({ signedTxXdr: "" }),
        disconnect: async () => {},
      },
    ]);
    await connectWallet("lobstr", PASS);
    recordLoanTx(kp.publicKey(), "zusd-1", "borrow", "b".repeat(64));
    expect(Object.keys(readRecordedLoanTxs(kp.publicKey()))).toEqual(["zusd-1"]);
    await disconnectWallet();
    expect(sess.has("zekcap_session_passport_v3")).toBe(false);
    expect(sess.has("zekcap_v3_loan_txs_v1")).toBe(false);
    expect(getActiveSession()).toBeNull();
    // Ensure validate of corrupted attributesV3 doesn't crash on clean reset
    expect(() => attributesV3(cred)).not.toThrow();
    expect(typeof usePassportV3).toBe("function");
    expect(typeof verifySignedTransaction).toBe("function");
  });

  it("cancelPendingConnect drops stale wallet_connect approvals and disconnects zombie sessions", async () => {
    const kp = Keypair.random();
    let disconnects = 0;
    let resolveConnect!: (v: { address: string }) => void;
    const pendingConnect = new Promise<{ address: string }>((res) => {
      resolveConnect = res;
    });
    __setAdaptersForTests([
      {
        id: "wallet_connect",
        name: "WalletConnect",
        icon: "",
        url: "",
        kind: "mobile",
        capabilities: { networkQuery: false, signAuthEntry: true, changeEvents: true, mobile: true },
        isAvailable: async () => true,
        connect: () => pendingConnect,
        restore: async () => null,
        getNetworkPassphrase: async () => null,
        signTransaction: async () => ({ signedTxXdr: "" }),
        disconnect: async () => {
          disconnects += 1;
        },
      },
    ]);
    const p = connectWallet("wallet_connect", PASS);
    await Promise.resolve();
    cancelPendingConnect();
    resolveConnect({ address: kp.publicKey() });
    await expect(p).rejects.toMatchObject({ code: "stale" });
    await Promise.resolve();
    expect(getActiveSession()).toBeNull();
    expect(disconnects).toBe(1);
    expect(typeof applyWalletChange).toBe("function");
    expect(typeof clearRecordedLoanTxs).toBe("function");
  });

  it("waitlist POST invokes Resend API with template config when configured", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "zekcap-wl-resend-"));
    tempDirs.push(dir);
    process.env.WAITLIST_STORAGE_PATH = path.join(dir, "wl.jsonl");
    process.env.RESEND_API_KEY = "re_route_test_key";
    process.env.RESEND_TEMPLATE_WAITLIST_WELCOME = "waitlist-welcome";
    process.env.EMAIL_FROM = "ZekCap <welcome@zekcap.space>";
    process.env.EMAIL_REPLY_TO = "support@zekcap.space";
    process.env.APP_URL = "https://zekcap.space/";

    const calls: Array<{ url: string; body: string }> = [];
    vi.stubGlobal("fetch", async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), body: String(init?.body ?? "") });
      return new Response('{"id":"email_route_1"}', { status: 200 });
    });

    try {
      const res = await waitlistPost(
        new NextRequest("https://zekcap.space/api/waitlist", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "sec-fetch-site": "same-origin",
            host: "zekcap.space",
            "x-real-ip": "198.51.100.42",
          },
          body: JSON.stringify({ role: "explorer", email: "user@example.com", consent: true }),
        })
      );
      expect(res.status).toBe(201);
      const resendCall = calls.find((c) => c.url === "https://api.resend.com/emails");
      expect(resendCall).toBeDefined();
      expect(JSON.parse(resendCall!.body)).toMatchObject({
        from: "ZekCap <welcome@zekcap.space>",
        to: ["user@example.com"],
        reply_to: "support@zekcap.space",
        template: { id: "waitlist-welcome", variables: { APP_URL: "https://zekcap.space/", ROLE: "explorer" } },
      });
    } finally {
      delete process.env.RESEND_API_KEY;
      delete process.env.RESEND_TEMPLATE_WAITLIST_WELCOME;
      delete process.env.EMAIL_FROM;
      delete process.env.EMAIL_REPLY_TO;
      delete process.env.APP_URL;
      delete process.env.WAITLIST_STORAGE_PATH;
    }
  });
});
