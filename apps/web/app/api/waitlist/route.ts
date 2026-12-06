import { NextResponse, type NextRequest } from "next/server";
import { parseTrustedHost } from "@/lib/site";
import { recordWaitlistSubmission, sendResendWelcomeEmail, sendTelegramWaitlistAlert, validateWaitlistPayload } from "@/lib/waitlist";
import { clientIp, createRateLimiter, isLoopbackIp, isSameOrigin, readLimitedBody } from "@/lib/waitlist-guard";

const WINDOW_MS = 10 * 60 * 1000;
// Per address (skipping shared loopback proxies where real client IP is hidden), plus a global cap.
const limiter = createRateLimiter({ perKey: 6, global: 5000, windowMs: WINDOW_MS, maxKeys: 5000 });

export async function POST(req: NextRequest) {
  const contentType = (req.headers.get("content-type") ?? "").toLowerCase();
  if (!contentType.includes("application/json")) {
    return NextResponse.json({ ok: false, message: "Content-Type must be application/json." }, { status: 415 });
  }

  if (!isSameOrigin(req.headers)) {
    return NextResponse.json({ ok: false, message: "Cross-site submissions are not accepted." }, { status: 403 });
  }

  const ip = clientIp(req.headers);
  if (limiter.hit(isLoopbackIp(ip) ? null : ip)) {
    return NextResponse.json(
      { ok: false, message: "Too many submissions right now. Please wait a few minutes and try again." },
      { status: 429 }
    );
  }

  const raw = await readLimitedBody(req.body, req.headers.get("content-length"));
  if (raw === null) {
    return NextResponse.json({ ok: false, message: "Request body is too large." }, { status: 413 });
  }
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ ok: false, message: "Invalid JSON payload." }, { status: 400 });
  }

  const parsed = validateWaitlistPayload(body);
  if (parsed.kind === "honeypot") {
    return NextResponse.json({ ok: true, id: "WL-RECEIVED" }, { status: 200 });
  }
  if (parsed.kind === "error") {
    return NextResponse.json({ ok: false, message: parsed.message, field: parsed.field }, { status: 400 });
  }

  // Host only (validated against allowlist): X-Forwarded-Host reaches the app unchanged from the client.
  const host = parseTrustedHost(req.headers.get("host")) || "zekcap.tech";
  try {
    const record = await recordWaitlistSubmission(parsed.data, host);
    await Promise.allSettled([sendTelegramWaitlistAlert(record), sendResendWelcomeEmail(record)]);
    return NextResponse.json({ ok: true, id: record.id, role: record.role }, { status: 201 });
  } catch {
    return NextResponse.json(
      { ok: false, message: "Unable to record your submission right now. Please try again shortly." },
      { status: 500 }
    );
  }
}
