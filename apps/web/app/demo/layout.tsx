import { buildPageMetadata } from "../../lib/site";

export const metadata = buildPageMetadata({
  title: "Security Lab & Attack Rejection Proofs",
  description:
    "Test malformed Groth16 pairings, BN254 scalar malleability, and shared allowance enforcement on Stellar Testnet.",
  path: "/demo",
  canonicalPath: "/security-lab",
});

export default function DemoLayout({ children }: { children: React.ReactNode }) {
  return children;
}
