import Link from "next/link";
import { buildPageMetadata } from "@/lib/site";
import { StoryPage } from "@/components/zui/StoryPage";
import { ROADMAP_HTML } from "@/components/zui/story-html";

export const metadata = buildPageMetadata({
  title: "Roadmap — From V3 Testnet to V4 Production & Mainnet",
  description:
    "ZekCap technical delivery roadmap: live Stellar Testnet V3 scope, independent security audits, trusted setup ceremony, and V4 institutional pools for mainnet launch.",
  path: "/roadmap",
  keywords: ["ZekCap roadmap", "ZekCap V4", "Stellar Soroban DeFi roadmap", "ZK credit mainnet"],
});

const PHASES = [
  {
    phase: "Phase 01 · Live",
    live: true,
    title: "V3 on Stellar Testnet",
    summary: "End-to-end zero-knowledge credit protocol running publicly on Soroban Testnet across four synthetic asset markets.",
    items: [
      "Client-side BN254 Groth16 proving in Web Worker with on-chain verifier parity",
      "Shared cross-market credit controller preventing Sybil over-borrowing",
      "Senior Lend & Junior Cover vault accounting with Reflector oracle bounds",
      "Transparent Security Lab and Proof Workbench for public verification",
    ],
  },
  {
    phase: "Phase 02 · Next",
    live: false,
    title: "Security Audits & Ceremony",
    summary: "Independent third-party security review and production cryptographic ceremonies prior to holding real value.",
    items: [
      "Full audit of Circom Groth16 circuits and Soroban Rust smart contracts",
      "Multi-party trusted setup (MPC) ceremony for production proving & verifier keys",
      "Formal oracle failure-mode stress tests and automated liquidator keepers",
      "Continuous mainnet monitoring and circuit artifact hash attestation",
    ],
  },
  {
    phase: "Phase 03 · V4",
    live: false,
    title: "V4 Architecture & Institutional Pools",
    summary: "Next-generation protocol upgrades built to attract long-term liquidity providers, funds, and ecosystem partners.",
    items: [
      "Dynamic utilization-based interest rate curves per risk tranche",
      "Permissioned & governed Issuer Registry for bank, fintech, and RWA credit scores",
      "Isolated & institutional Senior/Junior vaults with programmable coverage caps",
      "Cross-wallet delegation and sponsorable gasless borrower transactions",
    ],
  },
  {
    phase: "Phase 04 · Mainnet",
    live: false,
    title: "Staged Mainnet Launch & Expansion",
    summary: "Disciplined cap-gated deployment onto Stellar Mainnet after passing all security, oracle, and liquidity gates.",
    items: [
      "Cap-gated launch pools backed by regulated Stellar Asset Contract stablecoins",
      "Onboarding initial liquidity commitments and borrower cohorts from the waitlist",
      "Progressive governance transition and public insurance fund transparency",
      "Ecosystem SDK for external Stellar dApps consuming ZekCap credit proofs",
    ],
  },
];

export default function RoadmapPage() {
  return (
    <StoryPage storyHtml={ROADMAP_HTML}>
      <section className="landingsec v4-roadmap" aria-labelledby="v4-funding-heading">
        <div className="v7-section-heading">
          <div>
            <div className="eyebrow">02 / V4 & Production Vision</div>
            <h2 id="v4-funding-heading">Built to scale safely toward V4 mainnet.</h2>
          </div>
          <p>
            V3 validates the core cryptography and shared-limit mechanics live on Stellar Testnet. V4 focuses on independent
            audits, institutional capital efficiency, and real issuer integrations.
          </p>
        </div>

        <div className="v4-phases">
          {PHASES.map((p) => (
            <article key={p.title} className="v4-phase-card">
              <div className="v4-phase-head">
                <span className={`v4-phase-tag ${p.live ? "is-live" : ""}`}>{p.phase}</span>
              </div>
              <h3>{p.title}</h3>
              <p>{p.summary}</p>
              <ul className="v4-phase-list">
                {p.items.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </article>
          ))}
        </div>

        <div className="v4-cta-band">
          <div>
            <div className="eyebrow">Capital, Grants & Ecosystem</div>
            <h3>Partner or allocate into upcoming V4 pools</h3>
            <p>
              Whether you are a liquidity provider, credit issuer, fund, auditor, or early borrower, join the segmented waitlist
              so we can share audit milestones and V4 rollout schedules directly.
            </p>
          </div>
          <div className="v4-cta-actions">
            <Link href="/waitlist?role=lp" className="v11-cta">
              Back V4 / Join waitlist →
            </Link>
            <Link href="/protocol" className="v11-secondary">
              Inspect contracts
            </Link>
          </div>
        </div>
      </section>
    </StoryPage>
  );
}
