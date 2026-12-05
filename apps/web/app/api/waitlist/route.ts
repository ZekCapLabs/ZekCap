import { NextResponse, type NextRequest } from "next/server";
import { recordWaitlistSubmission, sendTelegramWaitlistAlert, validateWaitlistPayload } from "@/lib/waitlist";

const WINDOW_MS = 10 * 60 * 1000;
const MAX_REQUESTS_PER_WINDOW = 6;
const ipHits = new Map<string, number[]>();

function isRateLimited(ip: string, now = Date.now()): boolean {
  if (ipHits.size > 2000) ipHits.clear();
  const recent = (ipHits.get(ip) ?? []).filter((ts) => now - ts < WINDOW_MS);
  if (recent.length >= MAX_REQUESTS_PER_WINDOW) {
    ipHits.set(ip, recent);
    return true;
  }
  recent.push(now);
  ipHits.set(ip, recent);
  return false;
}

export async function POST(req: NextRequest) {
  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip")?.trim() ||
    "local";

  if (isRateLimited(ip)) {
    return NextResponse.json(
      { ok: false, message: "Too many submissions from this address. Please wait a few minutes and try again." },
      { status: 429 }
    );
  }

  let body: unknown;
  try {
    body = await req.json();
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

  const host = req.headers.get("x-forwarded-host") || req.headers.get("host") || "zekcap.tech";
  try {
    const record = await recordWaitlistSubmission(parsed.data, host);
    const telegramDelivered = await sendTelegramWaitlistAlert(record);
    return NextResponse.json({ ok: true, id: record.id, role: record.role, telegramDelivered }, { status: 201 });
  } catch {
    return NextResponse.json(
      { ok: false, message: "Unable to record your submission right now. Please try again shortly." },
      { status: 500 }
    );
  }
}
