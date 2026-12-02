import { buildPageMetadata } from "../../lib/site";

export const metadata = buildPageMetadata({
  title: "Lending Pools & Liquidity Yields",
  description:
    "Supply ZUSD liquidity globally to overcollateralized Stellar Soroban pools or compare APR, collateral ratios, DTI limits, and available borrow capacity.",
  path: "/markets",
});

export default function MarketsLayout({ children }: { children: React.ReactNode }) {
  return children;
}
