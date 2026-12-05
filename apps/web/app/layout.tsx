import type { Metadata } from "next";
import { Geist, Geist_Mono, Space_Grotesk } from "next/font/google";
import "./globals.css";
import "./zekcap-ui.css";
import { WalletProvider } from "../components/WalletContext";
import { AppShell } from "../components/AppShell";
import { buildPageMetadata, getSiteUrl } from "../lib/site";

const geistSans = Geist({
  subsets: ["latin", "cyrillic"],
  display: "swap",
  variable: "--font-geist-sans",
});

const geistMono = Geist_Mono({
  subsets: ["latin", "cyrillic"],
  display: "swap",
  variable: "--font-geist-mono",
});

const spaceGrotesk = Space_Grotesk({
  weight: ["500", "600", "700"],
  subsets: ["latin"],
  display: "swap",
  variable: "--font-space-grotesk",
});

const siteUrl = getSiteUrl();
const defaultSeo = buildPageMetadata({
  title: "ZekCap — Private ZK Credit Passport & Global DeFi Lending",
  description:
    "Borrow globally on Stellar Soroban using browser Groth16 zero-knowledge proofs, unified cross-market credit limits, and overcollateralized SAC pools.",
  path: "/",
  keywords: [
    "ZekCap",
    "zero-knowledge credit",
    "ZK credit passport",
    "Stellar Soroban lending",
    "Groth16 DeFi",
    "private underwriting",
    "shared credit exposure",
  ],
});

export const metadata: Metadata = {
  ...defaultSeo,
  metadataBase: new URL(siteUrl),
  applicationName: "ZekCap",
  category: "Finance / Zero-Knowledge DeFi",
  title: {
    default: "ZekCap — Private ZK Credit Passport & Global DeFi Lending",
    template: "%s | ZekCap",
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-image-preview": "large",
      "max-snippet": -1,
      "max-video-preview": -1,
    },
  },
};

const GLOBAL_GRAPH_JSON_LD = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      "@id": `${siteUrl}/#organization`,
      name: "ZekCap",
      url: siteUrl,
      logo: {
        "@type": "ImageObject",
        url: `${siteUrl}/opengraph-image`,
        width: 1200,
        height: 630,
      },
      areaServed: "Worldwide",
      availableLanguage: ["en"],
      description:
        "Non-custodial zero-knowledge credit protocol enabling private solvency proofs and shared cross-market borrowing limits on Stellar Soroban.",
    },
    {
      "@type": "WebSite",
      "@id": `${siteUrl}/#website`,
      url: siteUrl,
      name: "ZekCap",
      inLanguage: "en",
      publisher: { "@id": `${siteUrl}/#organization` },
    },
    {
      "@type": "SoftwareApplication",
      "@id": `${siteUrl}/#app`,
      name: "ZekCap",
      applicationCategory: "FinanceApplication",
      operatingSystem: "Web",
      url: siteUrl,
      inLanguage: "en",
      areaServed: "Worldwide",
      featureList: [
        "Client-side BN254 Groth16 proof generation in Web Worker (~1.95s median)",
        "Shared cross-market credit_id exposure ledger preventing Sybil over-borrowing",
        "Immutable versioned lending policies with 2-layer Poseidon policy hashes",
        "Overcollateralized Stellar Asset Contract escrow with pull-surplus liquidation",
      ],
      offers: {
        "@type": "Offer",
        price: "0",
        priceCurrency: "USD",
      },
      publisher: { "@id": `${siteUrl}/#organization` },
    },
  ],
};

const THEME_INIT_SCRIPT = `(function(){try{var k=localStorage.getItem("zekcap_theme_v1");var sys=window.matchMedia("(prefers-color-scheme: light)").matches?"light":"dark";var t=(k==="light"||k==="dark")?k:sys;var r=document.documentElement;r.classList.remove("light","dark");r.classList.add(t);r.setAttribute("data-theme",t);r.setAttribute("data-palette",t==="dark"?"violet":"primary");}catch(e){}})();`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`dark ${geistSans.variable} ${geistMono.variable} ${spaceGrotesk.variable}`}
    >
      <body className="antialiased">
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(GLOBAL_GRAPH_JSON_LD) }}
        />
        <WalletProvider>
          <AppShell>{children}</AppShell>
        </WalletProvider>
      </body>
    </html>
  );
}
