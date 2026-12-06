import type { Metadata } from "next";

const DEFAULT_PROD_URL = "https://zekcap.tech";

const DEFAULT_ALLOWED_HOSTNAMES = [
  "zekcap.tech",
  "www.zekcap.tech",
  "app.zekcap.tech",
  "zekcap.space",
  "www.zekcap.space",
  "app.zekcap.space",
  "localhost",
  "app.localhost",
  "127.0.0.1",
];

function extractHostname(urlOrHost: string | undefined): string | null {
  if (!urlOrHost) return null;
  const trimmed = urlOrHost.trim();
  if (!trimmed) return null;
  try {
    const parsed = trimmed.includes("://") ? new URL(trimmed) : new URL(`https://${trimmed}`);
    return parsed.hostname.toLowerCase() || null;
  } catch {
    return null;
  }
}

export function getAllowedHostnames(): ReadonlySet<string> {
  const out = new Set(DEFAULT_ALLOWED_HOSTNAMES);
  for (const candidate of [
    process.env.NEXT_PUBLIC_SITE_URL,
    process.env.NEXT_PUBLIC_APP_ORIGIN,
    process.env.VERCEL_PROJECT_PRODUCTION_URL,
  ]) {
    const h = extractHostname(candidate);
    if (h) out.add(h);
  }
  const extra = process.env.ALLOWED_HOSTS?.split(",") ?? [];
  for (const item of extra) {
    const h = extractHostname(item);
    if (h) out.add(h);
  }
  return out;
}

/**
 * Validates an incoming Host or X-Forwarded-Host header against the trusted hostname allowlist.
 * Rejects authority smuggling (`app.zekcap.tech@evil.com`), paths, schemes, and unallowlisted domains.
 */
export function parseTrustedHost(
  rawHost: string | null | undefined,
  allowedHostnames: ReadonlySet<string> = getAllowedHostnames()
): string | null {
  if (!rawHost) return null;
  const first = rawHost.split(",")[0]?.trim().toLowerCase() ?? "";
  if (!/^[a-z0-9.-]+(?::\d{1,5})?$/.test(first)) return null;
  const hostname = first.split(":")[0] ?? "";
  return allowedHostnames.has(hostname) ? first : null;
}

export function resolveTrustedProto(rawProto: string | null | undefined, fallback = "https"): "http" | "https" {
  const clean = (rawProto || fallback).split(",")[0]?.trim().toLowerCase() ?? "https";
  return clean === "http" ? "http" : "https";
}

/** Only same-origin relative paths without ASCII control chars or backslashes. */
export function safeNext(raw: string | null | undefined, fallback = "/dashboard/borrow"): string {
  if (!raw || /[\u0000-\u0020\\]/.test(raw) || !raw.startsWith("/")) return fallback;
  try {
    const parsed = new URL(raw, "https://zekcap.invalid");
    if (parsed.origin !== "https://zekcap.invalid") return fallback;
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return fallback;
  }
}

/** Decodes a dynamic route segment safely without throwing URIError on malformed escapes. */
export function safeDecodeParam(raw: string | undefined, fallback = ""): string {
  if (!raw) return fallback;
  try {
    return decodeURIComponent(raw);
  } catch {
    return fallback;
  }
}

/** Accepts strictly 64-char hex Stellar transaction hashes. */
export function sanitizeTxHash(raw: string | null | undefined): string {
  if (!raw) return "";
  const clean = raw.trim();
  return /^[0-9a-f]{64}$/i.test(clean) ? clean.toLowerCase() : "";
}

/** Binds a generated borrow ZK proof to the exact passport commitment, owner binding, loan amount, and oracle timestamp. */
export function buildBorrowProofKey(params: {
  leafHex: string;
  ownerBindingHex: string;
  requestUsd: string;
  priceTimestamp: string;
}): string {
  return [
    params.leafHex.toLowerCase(),
    params.ownerBindingHex.toLowerCase(),
    params.requestUsd.trim(),
    params.priceTimestamp.trim(),
  ].join(":");
}

const APP_ONLY_PREFIXES = [
  "/dashboard",
  "/borrow",
  "/vaults",
  "/profile",
  "/onboarding",
  "/loans",
  "/portfolio",
  "/markets",
  "/demo",
  "/explorer",
  "/proof",
];

const MARKETING_ONLY_PREFIXES = ["/how-it-works", "/roadmap", "/waitlist"];

export function getSiteUrl(): string {
  const configured =
    process.env.NEXT_PUBLIC_SITE_URL?.trim() ||
    (process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL.trim()}`
      : "");
  const raw = configured || DEFAULT_PROD_URL;
  return raw.replace(/\/+$/, "");
}

export function isAppHostname(hostname: string): boolean {
  const clean = hostname.toLowerCase().split(":")[0] ?? "";
  return clean.startsWith("app.") && getAllowedHostnames().has(clean);
}

export function isAppOnlyPath(pathname: string): boolean {
  return APP_ONLY_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

export function isMarketingOnlyPath(pathname: string): boolean {
  return MARKETING_ONLY_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

export function stripAppPrefix(hostHeader: string): string {
  return hostHeader.replace(/^app\./i, "");
}

export function addAppPrefix(hostHeader: string): string {
  return hostHeader.toLowerCase().startsWith("app.") ? hostHeader : `app.${hostHeader}`;
}

/**
 * Where the middleware should redirect, or null to serve the page. Uses only the `Host` header
 * validated against `getAllowedHostnames()`; `X-Forwarded-Host` passes through nginx unchanged
 * from the client, so it is never used to build a redirect.
 */
export function hostRedirect(req: {
  headers: { get(name: string): string | null };
  pathname: string;
  search: string;
  appRedirectEnabled: boolean;
}): string | null {
  const host = parseTrustedHost(req.headers.get("host"));
  if (!host) return null;
  const hostname = host.split(":")[0] ?? "";
  const proto = resolveTrustedProto(req.headers.get("x-forwarded-proto"), "https");
  const { pathname, search } = req;

  if (isAppHostname(hostname)) {
    if (pathname === "/") return `${proto}://${host}/dashboard${search}`;
    if (isMarketingOnlyPath(pathname)) return `${proto}://${stripAppPrefix(host)}${pathname}${search}`;
    return null;
  }
  if (req.appRedirectEnabled && isAppOnlyPath(pathname) && hostname !== "localhost" && hostname !== "127.0.0.1") {
    return `${proto}://${addAppPrefix(host)}${pathname}${search}`;
  }
  return null;
}

/**
 * Returns the app URL for client links. When NEXT_PUBLIC_APP_ORIGIN is configured
 * (once app.zekcap.tech DNS + SSL are active), links target the subdomain directly.
 * Otherwise keeps clean relative paths so local dev, nip.io and preview stay unbroken.
 */
export function getAppHref(path: string): string {
  const normalized = path.startsWith("/") ? path : `/${path}`;
  const configured = process.env.NEXT_PUBLIC_APP_ORIGIN?.trim().replace(/\/+$/, "");
  if (configured) return `${configured}${normalized}`;
  return normalized;
}

interface PageSeoOptions {
  title: string;
  description: string;
  path: string;
  canonicalPath?: string;
  keywords?: string[];
}

export function buildPageMetadata({
  title,
  description,
  path,
  canonicalPath,
  keywords,
}: PageSeoOptions): Metadata {
  const canonical = canonicalPath ?? path;
  return {
    title,
    description,
    keywords,
    alternates: {
      canonical,
      languages: {
        en: canonical,
        "x-default": canonical,
      },
    },
    openGraph: {
      title,
      description,
      url: canonical,
      type: "website",
      locale: "en_US",
      siteName: "ZekCap",
      images: [
        {
          url: "/opengraph-image",
          width: 1200,
          height: 630,
          alt: "ZekCap — Private Zero-Knowledge Credit Protocol on Stellar Soroban",
        },
      ],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: ["/opengraph-image"],
    },
  };
}
