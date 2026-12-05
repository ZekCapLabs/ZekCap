import Link from "next/link";
import { buildPageMetadata } from "@/lib/site";
import { StoryPage } from "@/components/zui/StoryPage";
import { HOW_IT_WORKS_HTML } from "@/components/zui/story-html";
import { SmartAppLink } from "@/components/zui/SiteChrome";

export const metadata = buildPageMetadata({
  title: "How It Works — Private ZK Borrowing Flow on Stellar",
  description:
    "Step-by-step walkthrough of how ZekCap proves credit eligibility locally in your browser with Groth16, locks XLM collateral, and releases collateral upon repayment.",
  path: "/how-it-works",
  keywords: ["how ZekCap works", "ZK proof lending flow", "Stellar Soroban credit", "Groth16 borrowing"],
});

export default function HowItWorksPage() {
  return (
    <StoryPage storyHtml={HOW_IT_WORKS_HTML}>
      <section className="landingsec v4-roadmap" aria-labelledby="how-next-title">
        <div className="v7-section-heading">
          <div>
            <div className="eyebrow">02 / Try on Stellar Testnet</div>
            <h2 id="how-next-title">Private in the browser. Verifiable on-chain.</h2>
          </div>
          <p>
            Every borrowing transaction generates a BN254 Groth16 proof in your browser worker (~1.95s median). Your raw income,
            debt and assets never leave your device.
          </p>
        </div>
        <div className="v4-cta-band">
          <div>
            <div className="eyebrow">Ready to test</div>
            <h3>Open a test loan or inspect the V4 roadmap</h3>
            <p>
              Use a public demo passport in seconds or bring your own credential on Stellar Testnet. Interested in mainnet pools
              and future V4 capacity? Reserve a spot on the waitlist.
            </p>
          </div>
          <div className="v4-cta-actions">
            <SmartAppLink href="/dashboard/borrow" className="v11-cta">
              Open borrow flow →
            </SmartAppLink>
            <Link href="/roadmap" className="v11-secondary">
              View roadmap
            </Link>
            <Link href="/waitlist" className="v11-secondary">
              Join waitlist
            </Link>
          </div>
        </div>
      </section>
    </StoryPage>
  );
}
