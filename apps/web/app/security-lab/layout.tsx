import { buildPageMetadata } from "../../lib/site";

export const metadata = buildPageMetadata({
  title: "Security Lab & Attack Rejection Proofs",
  description:
    "Test malformed Groth16 pairings, BN254 n + r scalar malleability, nullifier replays, and cross-market shared allowance limits directly against Soroban Testnet.",
  path: "/security-lab",
});

export default function SecurityLabLayout({ children }: { children: React.ReactNode }) {
  return children;
}
