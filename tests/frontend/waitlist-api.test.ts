import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  formatTelegramNotification,
  recordWaitlistSubmission,
  sendResendWelcomeEmail,
  sendTelegramWaitlistAlert,
  validateWaitlistPayload,
} from "../../apps/web/lib/waitlist";

const tempDirs: string[] = [];

afterEach(() => {
  delete process.env.TELEGRAM_BOT_TOKEN;
  delete process.env.TELEGRAM_CHAT_ID;
  delete process.env.RESEND_API_KEY;
  delete process.env.RESEND_TEMPLATE_WAITLIST_WELCOME;
  delete process.env.EMAIL_FROM;
  delete process.env.EMAIL_REPLY_TO;
  delete process.env.APP_URL;
  while (tempDirs.length) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("waitlist backend helper", () => {
  it("validates role, email, optional Stellar address, and privacy consent", () => {
    const badEmail = validateWaitlistPayload({ role: "lp", email: "not-an-email", consent: true });
    expect(badEmail).toMatchObject({ kind: "error", field: "email" });

    const noConsent = validateWaitlistPayload({ role: "borrower", email: "alice@example.com", consent: false });
    expect(noConsent).toMatchObject({ kind: "error", field: "consent" });

    const badAddr = validateWaitlistPayload({
      role: "borrower",
      email: "alice@example.com",
      stellarAddress: "GINVALID",
      consent: true,
    });
    expect(badAddr).toMatchObject({ kind: "error", field: "stellarAddress" });

    const valid = validateWaitlistPayload({
      role: "lp",
      email: "  Fund@Example.COM ",
      telegram: "@fund_lead",
      tier: "250k_plus",
      note: "Senior liquidity exploration",
      consent: true,
    });
    expect(valid).toEqual({
      kind: "valid",
      data: {
        role: "lp",
        email: "fund@example.com",
        telegram: "@fund_lead",
        tier: "250k_plus",
        stellarAddress: "",
        note: "Senior liquidity exploration",
      },
    });
  });

  it("flags honeypot bot payloads silently without erroring", () => {
    const bot = validateWaitlistPayload({
      role: "borrower",
      email: "bot@spam.example",
      website: "https://spam.example",
      consent: true,
    });
    expect(bot).toEqual({ kind: "honeypot" });
  });

  it("persists submissions as JSONL and formats Telegram notifications cleanly", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "zekcap-wl-"));
    tempDirs.push(dir);
    const file = path.join(dir, "waitlist.jsonl");

    const saved = await recordWaitlistSubmission(
      {
        role: "partner",
        email: "issuer@partner.org",
        telegram: "@stellar_issuer",
        tier: "",
        stellarAddress: "",
        note: "Issuer integration inquiry",
      },
      "zekcap.tech",
      file
    );

    expect(saved.id).toMatch(/^WL-[A-F0-9]{8}$/);
    const lines = readFileSync(file, "utf8").trim().split("\n");
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0])).toMatchObject({
      id: saved.id,
      role: "partner",
      email: "issuer@partner.org",
      sourceHost: "zekcap.tech",
    });

    const msg = formatTelegramNotification(saved);
    expect(msg).toContain("Issuer / Partner");
    expect(msg).toContain("issuer@partner.org");
    expect(msg).toContain("@stellar_issuer");

    process.env.TELEGRAM_BOT_TOKEN = "123:test-token";
    process.env.TELEGRAM_CHAT_ID = "999999";
    const mockFetch = vi.fn(async (_url: string, _init: RequestInit) => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    const sent = await sendTelegramWaitlistAlert(saved, mockFetch as unknown as typeof fetch);
    expect(sent).toBe(true);
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [url, init] = mockFetch.mock.calls[0];
    expect(url).toContain("123%3Atest-token/sendMessage");
    expect(JSON.parse(String(init.body))).toMatchObject({
      chat_id: "999999",
      disable_web_page_preview: true,
    });
  });

  it("sends Resend welcome email via template when configured and skips safely when unset", async () => {
    const saved = {
      id: "WL-DEADBEEF",
      createdAt: "2026-12-06T12:00:00.000Z",
      sourceHost: "zekcap.space",
      role: "borrower" as const,
      email: "borrower@example.com",
      telegram: "",
      tier: "",
      stellarAddress: "",
      note: "",
    };

    const skippedFetch = vi.fn(async () => new Response("{}", { status: 200 }));
    expect(await sendResendWelcomeEmail(saved, skippedFetch as unknown as typeof fetch)).toBe(false);
    expect(skippedFetch).not.toHaveBeenCalled();

    process.env.RESEND_API_KEY = "re_test_key_123";
    process.env.RESEND_TEMPLATE_WAITLIST_WELCOME = "waitlist-welcome";
    process.env.EMAIL_FROM = "ZekCap <welcome@zekcap.space>";
    process.env.EMAIL_REPLY_TO = "support@zekcap.space";
    process.env.APP_URL = "https://zekcap.space/";

    const okFetch = vi.fn(async (_url: string, _init: RequestInit) => new Response('{"id":"email_1"}', { status: 200 }));
    expect(await sendResendWelcomeEmail(saved, okFetch as unknown as typeof fetch)).toBe(true);
    expect(okFetch).toHaveBeenCalledTimes(1);
    const [url, init] = okFetch.mock.calls[0];
    expect(url).toBe("https://api.resend.com/emails");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer re_test_key_123");
    const parsed = JSON.parse(String(init.body));
    expect(parsed).toEqual({
      from: "ZekCap <welcome@zekcap.space>",
      to: ["borrower@example.com"],
      reply_to: "support@zekcap.space",
      template: {
        id: "waitlist-welcome",
        variables: { APP_URL: "https://zekcap.space/", ROLE: "borrower" },
      },
    });
    expect(parsed).not.toHaveProperty("html");
    expect(parsed).not.toHaveProperty("text");

    const errFetch = vi.fn(async () => new Response('{"statusCode":429}', { status: 429 }));
    expect(await sendResendWelcomeEmail(saved, errFetch as unknown as typeof fetch)).toBe(false);
  });
});
