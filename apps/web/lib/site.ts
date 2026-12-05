import type { Metadata } from "next";

const DEFAULT_PROD_URL = "https://zekcap.tech";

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
  return clean.startsWith("app.");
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
