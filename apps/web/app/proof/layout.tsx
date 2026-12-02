import { buildPageMetadata } from "../../lib/site";

export const metadata = buildPageMetadata({
  title: "ZK Proof Workbench — BN254 Groth16",
  description:
    "Inspect CreditAuthorizationV1 public signals (9,351 R1CS constraints), test browser Web Worker proving latency, and check live on-chain vk_metadata parity.",
  path: "/proof",
});

export default function ProofLayout({ children }: { children: React.ReactNode }) {
  return children;
}
