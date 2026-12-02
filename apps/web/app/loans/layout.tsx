import { buildPageMetadata } from "../../lib/site";

export const metadata = buildPageMetadata({
  title: "My Loans, Collateral & Shared Credit Limit",
  description:
    "View active Stellar Soroban loans, repay principal plus interest in one transaction, and track global credit usage.",
  path: "/loans",
  canonicalPath: "/portfolio",
});

export default function LoansLayout({ children }: { children: React.ReactNode }) {
  return children;
}
