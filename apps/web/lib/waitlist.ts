import { appendFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { randomBytes } from "node:crypto";
import {
  LP_TIERS,
  WAITLIST_ROLES,
  cleanWaitlistText,
  normalizeRoleParam,
  validateWaitlistPayload,
  type LpTier,
  type RoleOption,
  type ValidatedWaitlistInput,
  type WaitlistRecord,
  type WaitlistRole,
} from "./waitlist-shared";

export {
  LP_TIERS,
  WAITLIST_ROLES,
  normalizeRoleParam,
  validateWaitlistPayload,
  type LpTier,
  type RoleOption,
  type ValidatedWaitlistInput,
  type WaitlistRecord,
  type WaitlistRole,
};

export function getWaitlistStoragePath(): string {
  const configured = process.env.WAITLIST_STORAGE_PATH?.trim();
  if (configured) return configured;
  if (process.platform === "win32") {
    return path.join(process.cwd(), ".data", "waitlist.jsonl");
  }
  return "/var/www/zekcap-data/waitlist.jsonl";
}

export async function recordWaitlistSubmission(
  input: ValidatedWaitlistInput,
  sourceHost: string,
  storagePath = getWaitlistStoragePath()
): Promise<WaitlistRecord> {
  const record: WaitlistRecord = {
    id: `WL-${randomBytes(4).toString("hex").toUpperCase()}`,
    createdAt: new Date().toISOString(),
    sourceHost: cleanWaitlistText(sourceHost, 120) || "unknown",
    ...input,
  };
  await mkdir(path.dirname(storagePath), { recursive: true });
  await appendFile(storagePath, `${JSON.stringify(record)}\n`, { encoding: "utf8" });
  return record;
}

export function formatTelegramNotification(record: WaitlistRecord): string {
  const roleLabel = WAITLIST_ROLES.find((r) => r.id === record.role)?.label ?? record.role;
  const tierLabel = record.tier ? LP_TIERS.find((t) => t.value === record.tier)?.label ?? record.tier : "";
  const lines = [
    `ZekCap Waitlist (${record.id})`,
    `Role: ${roleLabel}`,
    `Email: ${record.email}`,
  ];
  if (record.telegram) lines.push(`Telegram/X: ${record.telegram}`);
  if (tierLabel) lines.push(`LP / Allocation tier: ${tierLabel}`);
  if (record.stellarAddress) lines.push(`Stellar G-addr: ${record.stellarAddress}`);
  if (record.note) lines.push(`Note: ${record.note}`);
  lines.push(`Source: ${record.sourceHost}`);
  lines.push(`Time: ${record.createdAt}`);
  return lines.join("\n");
}

export async function sendTelegramWaitlistAlert(
  record: WaitlistRecord,
  fetchImpl: typeof fetch = fetch
): Promise<boolean> {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId = process.env.TELEGRAM_CHAT_ID?.trim();
  if (!token || !chatId) return false;

  try {
    const res = await fetchImpl(`https://api.telegram.org/bot${encodeURIComponent(token)}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text: formatTelegramNotification(record),
        disable_web_page_preview: true,
      }),
      signal: AbortSignal.timeout(4500),
    });
    return res.ok;
  } catch {
    return false;
  }
}
