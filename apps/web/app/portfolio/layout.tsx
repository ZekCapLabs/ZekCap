import { buildPageMetadata } from "../../lib/site";

export const metadata = buildPageMetadata({
  title: "My Loans, Collateral & Shared Credit Limit",
  description:
    "Track active Stellar Soroban loans across all markets, repay principal plus exact interest in one atomic transaction, and monitor global ZK credit capacity.",
  path: "/portfolio",
});

export default function PortfolioLayout({ children }: { children: React.ReactNode }) {
  return children;
}
