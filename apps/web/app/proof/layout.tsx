import { buildPageMetadata } from "../../lib/site";

export const metadata = buildPageMetadata({
  title: "ZK Proof Workbench — BN254 Groth16",
  description:
    "Inspect CreditAuthorization V1 (12 signals, 9,387 R1CS) and V3 (18 signals, 12,058 R1CS) public signals, test browser Web Worker proving latency, and check live on-chain vk_metadata parity.",
  path: "/proof",
});

export default function ProofLayout({ children }: { children: React.ReactNode }) {
  return children;
}
