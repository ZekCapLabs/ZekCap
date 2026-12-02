import { buildPageMetadata } from "../../lib/site";

export const metadata = buildPageMetadata({
  title: "Protocol Contracts & Caatinga Topology",
  description:
    "Inspect live Stellar Soroban contract IDs, WASM SHA-256 digests, Poseidon credit/proof domain hashes, and Caatinga dependency wiring for ZekCap.",
  path: "/protocol",
});

export default function ProtocolLayout({ children }: { children: React.ReactNode }) {
  return children;
}
