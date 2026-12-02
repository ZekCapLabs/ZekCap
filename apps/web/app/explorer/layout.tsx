import { buildPageMetadata } from "../../lib/site";

export const metadata = buildPageMetadata({
  title: "Protocol Contracts & Caatinga Topology",
  description:
    "Inspect live Stellar Soroban contract IDs, WASM hashes, Poseidon domains, and deployment verification state.",
  path: "/explorer",
  canonicalPath: "/protocol",
});

export default function ExplorerLayout({ children }: { children: React.ReactNode }) {
  return children;
}
