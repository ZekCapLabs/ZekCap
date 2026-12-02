import type { Metadata } from "next";

const DEFAULT_PROD_URL = "https://zekcap.79-137-204-191.nip.io";

export function getSiteUrl(): string {
  const configured =
    process.env.NEXT_PUBLIC_SITE_URL?.trim() ||
    (process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL.trim()}`
      : "");
  const raw = configured || DEFAULT_PROD_URL;
  return raw.replace(/\/+$/, "");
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
