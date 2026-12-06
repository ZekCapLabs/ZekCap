import { describe, expect, it } from "vitest";
import {
  MAX_BODY_BYTES,
  clientIp,
  createRateLimiter,
  isLoopbackIp,
  isSameOrigin,
  readLimitedBody,
} from "../../apps/web/lib/waitlist-guard";

const h = (o: Record<string, string>) => ({ get: (k: string) => o[k.toLowerCase()] ?? null });

describe("clientIp", () => {
  it("takes the address nginx appended (rightmost X-Forwarded-For), not the client's own entries", () => {
    expect(clientIp(h({ "x-forwarded-for": "1.1.1.1, 2.2.2.2, 203.0.113.9" }))).toBe("203.0.113.9");
  });
  it("falls back to X-Real-IP, then a fixed bucket", () => {
    expect(clientIp(h({ "x-real-ip": "198.51.100.4" }))).toBe("198.51.100.4");
    expect(clientIp(h({}))).toBe("unknown");
  });
  it("ignores garbage values", () => {
    expect(clientIp(h({ "x-forwarded-for": "not an ip<script>" }))).toBe("unknown");
  });
});

describe("createRateLimiter", () => {
  it("limits one address per window", () => {
    const rl = createRateLimiter({ perKey: 2, global: 100, windowMs: 1000, maxKeys: 10 });
    expect(rl.hit("a", 0)).toBe(false);
    expect(rl.hit("a", 1)).toBe(false);
    expect(rl.hit("a", 2)).toBe(true);
    expect(rl.hit("a", 1001)).toBe(false);
  });

  it("caps the total across all addresses, so rotating spoofed IPs cannot flood", () => {
    const rl = createRateLimiter({ perKey: 5, global: 3, windowMs: 1000, maxKeys: 1000 });
    expect(rl.hit("ip1", 0)).toBe(false);
    expect(rl.hit("ip2", 0)).toBe(false);
    expect(rl.hit("ip3", 0)).toBe(false);
    expect(rl.hit("ip4", 0)).toBe(true);
    expect(rl.hit("ip5", 1001)).toBe(false);
  });

  it("does not reset existing limits when many new keys arrive", () => {
    const rl = createRateLimiter({ perKey: 1, global: 1_000_000, windowMs: 10_000, maxKeys: 3 });
    expect(rl.hit("victim", 0)).toBe(false);
    for (let i = 0; i < 10; i++) rl.hit(`spoof${i}`, 1);
    expect(rl.hit("victim", 2)).toBe(true);
  });

  it("identifies loopback addresses and applies global cap only when key is null", () => {
    expect(isLoopbackIp("127.0.0.1")).toBe(true);
    expect(isLoopbackIp("::1")).toBe(true);
    expect(isLoopbackIp("::ffff:127.0.0.1")).toBe(true);
    expect(isLoopbackIp("203.0.113.5")).toBe(false);

    const rl = createRateLimiter({ perKey: 2, global: 4, windowMs: 1000, maxKeys: 10 });
    expect(rl.hit(null, 0)).toBe(false);
    expect(rl.hit(null, 1)).toBe(false);
    expect(rl.hit(null, 2)).toBe(false);
    expect(rl.hit(null, 3)).toBe(false);
    expect(rl.hit(null, 4)).toBe(true);
  });
});

describe("isSameOrigin", () => {
  it("accepts a browser POST from the same host and requests without Origin", () => {
    expect(isSameOrigin(h({ origin: "https://zekcap.tech", host: "zekcap.tech" }))).toBe(true);
    expect(isSameOrigin(h({ host: "zekcap.tech" }))).toBe(true);
  });
  it("refuses a cross-site browser POST", () => {
    expect(isSameOrigin(h({ origin: "https://evil.example", host: "zekcap.tech" }))).toBe(false);
    expect(isSameOrigin(h({ origin: "null", host: "zekcap.tech" }))).toBe(false);
    expect(isSameOrigin(h({ origin: "https://zekcap.tech.evil.example", host: "zekcap.tech" }))).toBe(false);
  });
});

describe("readLimitedBody", () => {
  const stream = (s: string) => new Response(s).body;
  it("returns small bodies", async () => {
    expect(await readLimitedBody(stream('{"a":1}'), null)).toBe('{"a":1}');
  });
  it("refuses a declared length over the cap without reading", async () => {
    expect(await readLimitedBody(stream("x"), String(MAX_BODY_BYTES + 1))).toBeNull();
  });
  it("refuses an oversized body even when the length header lies", async () => {
    expect(await readLimitedBody(stream("x".repeat(MAX_BODY_BYTES + 1)), "10")).toBeNull();
  });
});
