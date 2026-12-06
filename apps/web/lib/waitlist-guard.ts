/** Request guards for the public waitlist endpoint. Pure, so they run in unit tests. */

type Headers = { get(name: string): string | null };

export const MAX_BODY_BYTES = 8 * 1024;

const IP_RE = /^[0-9a-f:.]{2,45}$/i;

export function isLoopbackIp(ip: string): boolean {
  const norm = ip.trim().toLowerCase();
  return norm === "127.0.0.1" || norm === "::1" || norm.startsWith("::ffff:127.") || norm.startsWith("127.");
}

/**
 * The client address for rate limiting. nginx appends the real peer to X-Forwarded-For, so the
 * rightmost entry is the one a client cannot choose; the left entries are whatever it sent.
 */
export function clientIp(headers: Headers): string {
  const xff = headers.get("x-forwarded-for");
  const last = xff?.split(",").pop()?.trim();
  if (last && IP_RE.test(last)) return last;
  const real = headers.get("x-real-ip")?.trim();
  if (real && IP_RE.test(real)) return real;
  return "unknown";
}

export interface RateLimiter {
  /** Records a request; null skips per-key throttling (e.g. loopback proxy) while keeping global cap. */
  hit(key: string | null, now?: number): boolean;
}

/**
 * Per-key and global sliding windows. When the key table is full, new keys are refused rather
 * than evicting old ones, so a flood of spoofed keys never clears an existing limit.
 */
export function createRateLimiter(o: { perKey: number; global: number; windowMs: number; maxKeys: number }): RateLimiter {
  const hits = new Map<string, number[]>();
  let all: number[] = [];
  const prune = (now: number) => {
    all = all.filter((t) => now - t < o.windowMs);
    for (const [k, v] of hits) {
      const live = v.filter((t) => now - t < o.windowMs);
      if (live.length) hits.set(k, live);
      else hits.delete(k);
    }
  };
  return {
    hit(key, now = Date.now()) {
      all = all.filter((t) => now - t < o.windowMs);
      if (all.length >= o.global) return true;
      if (key === null) {
        all.push(now);
        return false;
      }
      let mine = hits.get(key)?.filter((t) => now - t < o.windowMs);
      if (!mine) {
        if (hits.size >= o.maxKeys) prune(now);
        if (hits.size >= o.maxKeys) return true;
        mine = [];
      }
      if (mine.length >= o.perKey) {
        hits.set(key, mine);
        return true;
      }
      mine.push(now);
      hits.set(key, mine);
      all.push(now);
      return false;
    },
  };
}

/** Browsers send Sec-Fetch-Site and Origin on cross-site POSTs; enforce same-origin host match. */
export function isSameOrigin(headers: Headers): boolean {
  const secFetchSite = headers.get("sec-fetch-site")?.trim().toLowerCase();
  if (secFetchSite === "cross-site") return false;
  const origin = headers.get("origin");
  if (origin === null) return true;
  const host = (headers.get("host") ?? "").trim().toLowerCase();
  try {
    return host !== "" && new URL(origin).host.toLowerCase() === host;
  } catch {
    return false;
  }
}

/** Reads at most MAX_BODY_BYTES; null when the declared or actual size is larger. */
export async function readLimitedBody(body: ReadableStream<Uint8Array> | null, contentLength: string | null): Promise<string | null> {
  if (contentLength !== null && Number(contentLength) > MAX_BODY_BYTES) return null;
  if (!body) return "";
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const buf = new Uint8Array(size);
  let off = 0;
  for (const c of chunks) {
    buf.set(c, off);
    off += c.byteLength;
  }
  return new TextDecoder().decode(buf);
}
