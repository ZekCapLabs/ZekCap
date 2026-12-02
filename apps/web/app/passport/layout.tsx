import { buildPageMetadata } from "../../lib/site";

export const metadata = buildPageMetadata({
  title: "ZK Credit Passport & Blind Onboarding",
  description:
    "Import your issuer-verified ZekCap credit passport into volatile browser RAM or generate a blind Poseidon enrollment commitment with zero localStorage leaks.",
  path: "/passport",
});

export default function PassportLayout({ children }: { children: React.ReactNode }) {
  return children;
}
