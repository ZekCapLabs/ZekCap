export type WaitlistRole = "borrower" | "lp" | "partner" | "explorer";

export interface RoleOption {
  id: WaitlistRole;
  label: string;
  hint: string;
}

export const WAITLIST_ROLES: RoleOption[] = [
  { id: "borrower", label: "Borrower", hint: "Lower-collateral borrowing without exposing finances" },
  { id: "lp", label: "LP / Fund", hint: "Senior Lend, Junior Cover pools & V4 funding" },
  { id: "partner", label: "Issuer / Partner", hint: "Credit attestations, wallets, integrations & audits" },
  { id: "explorer", label: "V4 Explorer", hint: "Early mainnet rollout & testnet updates" },
];

export const LP_TIERS = [
  { value: "explore", label: "Exploring mechanics first" },
  { value: "under_25k", label: "Under $25k" },
  { value: "25k_250k", label: "$25k - $250k" },
  { value: "250k_plus", label: "$250k+" },
] as const;

export type LpTier = (typeof LP_TIERS)[number]["value"];

export interface ValidatedWaitlistInput {
  role: WaitlistRole;
  email: string;
  telegram: string;
  tier: string;
  stellarAddress: string;
  note: string;
}

export interface WaitlistRecord extends ValidatedWaitlistInput {
  id: string;
  createdAt: string;
  sourceHost: string;
}

const VALID_ROLE_SET = new Set<string>(WAITLIST_ROLES.map((r) => r.id));
const VALID_TIER_SET = new Set<string>(LP_TIERS.map((t) => t.value));
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const STELLAR_ADDR_RE = /^G[A-Z2-7]{55}$/;

export function cleanWaitlistText(val: unknown, maxLen: number): string {
  if (typeof val !== "string") return "";
  return val.replace(/[\r\n\t]+/g, " ").trim().slice(0, maxLen);
}

export function normalizeRoleParam(raw: string | null | undefined): WaitlistRole {
  const v = (raw ?? "").trim().toLowerCase();
  return VALID_ROLE_SET.has(v) ? (v as WaitlistRole) : "borrower";
}

export function validateWaitlistPayload(body: unknown):
  | { kind: "honeypot" }
  | { kind: "error"; message: string; field?: string }
  | { kind: "valid"; data: ValidatedWaitlistInput } {
  if (!body || typeof body !== "object") {
    return { kind: "error", message: "Invalid JSON request body." };
  }
  const obj = body as Record<string, unknown>;

  if (typeof obj.website === "string" && obj.website.trim().length > 0) {
    return { kind: "honeypot" };
  }

  const rawRole = typeof obj.role === "string" ? obj.role.trim().toLowerCase() : "";
  if (!VALID_ROLE_SET.has(rawRole)) {
    return { kind: "error", message: "Select how you plan to participate.", field: "role" };
  }
  const role = rawRole as WaitlistRole;

  const email = cleanWaitlistText(obj.email, 160).toLowerCase();
  if (!email || !EMAIL_RE.test(email)) {
    return { kind: "error", message: "Enter a valid email address, like you@example.com.", field: "email" };
  }

  if (obj.consent !== true) {
    return { kind: "error", message: "Confirm the privacy consent checkbox before submitting.", field: "consent" };
  }

  const telegram = cleanWaitlistText(obj.telegram, 64);
  const stellarAddress = cleanWaitlistText(obj.stellarAddress, 60).toUpperCase();
  if (stellarAddress && !STELLAR_ADDR_RE.test(stellarAddress)) {
    return {
      kind: "error",
      message: "Stellar address must start with G and contain 56 base32 characters (or leave empty).",
      field: "stellarAddress",
    };
  }

  const rawTier = typeof obj.tier === "string" ? obj.tier.trim() : "";
  const tier = role === "lp" && VALID_TIER_SET.has(rawTier) ? rawTier : "";
  const note = cleanWaitlistText(obj.note, 400);

  return {
    kind: "valid",
    data: { role, email, telegram, tier, stellarAddress, note },
  };
}
