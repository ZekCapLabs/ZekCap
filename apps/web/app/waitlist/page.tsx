import React, { Suspense } from "react";
import { buildPageMetadata } from "@/lib/site";
import { SiteFooter, SiteHeader } from "@/components/zui/SiteChrome";
import { WaitlistForm } from "@/components/zui/WaitlistForm";

export const metadata = buildPageMetadata({
  title: "Join Waitlist — Borrowers, LPs, Issuers & V4 Partners",
  description:
    "Request early access to ZekCap Mainnet & V4 pools as a borrower, Senior/Junior liquidity provider, fund, or Stellar ecosystem issuer.",
  path: "/waitlist",
  keywords: ["ZekCap waitlist", "Stellar DeFi early access", "ZK credit liquidity providers", "V4 pools"],
});

export default function WaitlistPage() {
  return (
    <>
      <div id="reading-progress" aria-hidden="true" />
      <div id="app">
        <SiteHeader />
        <main id="main" className="wl-page">
          <div className="wl-shell">
            <div className="wl-intro">
              <div className="wl-shapes" aria-hidden="true">
                <i />
                <i />
                <i />
                <i />
              </div>
              <div className="eyebrow">Mainnet & V4 Access</div>
              <h1>Join the ZekCap waitlist.</h1>
              <p className="lead">
                Reserve priority onboarding for audited mainnet pools, institutional Senior/Junior tranches, and issuer
                integrations on Stellar Soroban.
              </p>

              <div className="wl-tracks">
                <div className="wl-track-item">
                  <span className="wl-track-num">01</span>
                  <div>
                    <b>Liquidity Providers & Funds</b>
                    <small>Early notice on audit completion, Senior Lend / Junior Cover pool caps, and V4 deployment gates.</small>
                  </div>
                </div>
                <div className="wl-track-item">
                  <span className="wl-track-num">02</span>
                  <div>
                    <b>Borrowers</b>
                    <small>First cohort access to lower-collateral credit tiers without exposing private financial statements.</small>
                  </div>
                </div>
                <div className="wl-track-item">
                  <span className="wl-track-num">03</span>
                  <div>
                    <b>Credential Issuers & Stellar Builders</b>
                    <small>API specs, Merkle registry onboarding, wallet adapter collaborations, and security review coordination.</small>
                  </div>
                </div>
                <div className="wl-track-item">
                  <span className="wl-track-num">04</span>
                  <div>
                    <b>Privacy First by Default</b>
                    <small>No mandatory wallet connection. Any email or handle is kept off-chain and unlinked from ZK passports.</small>
                  </div>
                </div>
              </div>
            </div>

            <Suspense fallback={<div className="wl-panel">Loading waitlist form…</div>}>
              <WaitlistForm />
            </Suspense>
          </div>
        </main>
        <SiteFooter />
      </div>
    </>
  );
}
