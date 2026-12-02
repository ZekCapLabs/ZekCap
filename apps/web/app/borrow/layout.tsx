import { buildPageMetadata } from "../../lib/site";

export const metadata = buildPageMetadata({
  title: "Borrow Privately with ZK Solvency Proofs",
  description:
    "Generate a single-thread BN254 Groth16 proof in your browser to borrow ZUSD against Stellar Soroban collateral without revealing income or debt on-chain.",
  path: "/borrow",
});

export default function BorrowLayout({ children }: { children: React.ReactNode }) {
  return children;
}
