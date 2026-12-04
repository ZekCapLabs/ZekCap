"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useAppContext } from "../components/WalletContext";
import { ZekCapPointCloudHero } from "../components/ZekCapPointCloudHero";
import { Faq } from "../components/Landing";
import { LiveQuoteV3, SolvencyCheckV3, TierLadderV3 } from "../components/v3/LandingV3";
import { DAY, V3_ASSETS, formatUsd, hasV3, marketClient, vaultClient, verifierClient } from "../lib/v3";
import { PrivacyBeam } from "../components/motion/PrivacyBeam";
import { Roadmap } from "../components/motion/Roadmap";
import { createProtocolClients } from "../lib/rpc";
import { shortenHash } from "../lib/amounts";
import { loadRejectionCases, type RejectionCase } from "../lib/manifest";


const STEPS = [
  {
    title: "Prove",
    text: "Connect a wallet and load a passport. Your browser proves you meet the pool rules in a few seconds, without sending your data anywhere.",
  },
  {
    title: "Lock and borrow",
    text: "Choose an asset, a tier, an amount and a term. The contract prices your XLM, locks it and sends the loan from that asset's vault in one transaction you sign once.",
  },
  {
    title: "Repay, get XLM back",
    text: "Pay the loan back with fixed interest before the due date. The same XLM returns in the same transaction.",
  },
];


export default function HomePage() {
  const { manifest } = useAppContext();
  const [activeRoot, setActiveRoot] = useState<{ version: number; rootHex: string } | null>(null);
  const [vkInfo, setVkInfo] = useState<{ nPublic: number; vkHash: string } | null>(null);
  const [capCase, setCapCase] = useState<RejectionCase | null>(null);
  const [refusedCount, setRefusedCount] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [vaultUsd, setVaultUsd] = useState<bigint | null>(null);

  useEffect(() => {
    if (!hasV3(manifest)) return;
    let cancelled = false;
    Promise.all(
      V3_ASSETS.map(async (a) => {
        const [state, q] = await Promise.all([
          vaultClient(manifest, a).get_state().then((r) => r.result),
          marketClient(manifest, a).quote({ tier_id: 0, principal: a.sample, duration: 30n * DAY }).then((r) => r.result.unwrap()),
        ]);
        const units = state.senior_cash + state.senior_receivable + state.junior_cash;
        return (units * q.debt_price) / 10n ** BigInt(a.decimals);
      })
    )
      .then((v) => !cancelled && setVaultUsd(v.reduce((x, y) => x + y, 0n)))
      .catch(() => !cancelled && setVaultUsd(null));
    return () => {
      cancelled = true;
    };
  }, [manifest]);

  useEffect(() => {
    loadRejectionCases().then((cases) => {
      setCapCase(cases?.sharedAllowanceExceeded ?? null);
      setRefusedCount(cases ? Object.keys(cases).length : null);
    });
  }, []);

  useEffect(() => {
    if (!manifest) return;
    let cancelled = false;
    (async () => {
      try {
        const clients = createProtocolClients(manifest);
        const [root, vk] = await Promise.all([
          clients.credentialRegistry.active_root(),
          hasV3(manifest) ? verifierClient(manifest).vk_metadata() : clients.zkVerifier.vk_metadata(),
        ]);
        if (cancelled) return;
        if (root.result.isOk()) {
          const r = root.result.unwrap();
          setActiveRoot({ version: r.version, rootHex: Buffer.from(r.root).toString("hex") });
        }
        const [, vkHash, nPublic] = vk.result;
        setVkInfo({ nPublic, vkHash: Buffer.from(vkHash).toString("hex") });
      } catch {
        // Every live figure below has an explicit empty state.
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [manifest]);

  const unavailable = loading ? "Loading..." : "Unavailable";

  return (
    <div>
      <ZekCapPointCloudHero
        metrics={{
          protocolVersion: manifest?.protocolVersion ?? 30,
          contractCount: manifest ? Object.keys(manifest.contracts).length : 6,
          totalTvlFormatted: vaultUsd !== null ? formatUsd(vaultUsd, 0) : unavailable,
          provingText: "Groth16, 18 signals",
          activeRootText: activeRoot ? `v${activeRoot.version}` : unavailable,
          vkShort: vkInfo ? shortenHash(vkInfo.vkHash, 6, 6) : unavailable,
          loadingOnChain: loading,
        }}
      />

      <div className="max-w-5xl mx-auto px-4 sm:px-6 py-16 sm:py-24 space-y-20 sm:space-y-28">
        <LiveQuoteV3 />

        <section id="how-it-works" aria-labelledby="how-title" className="scroll-mt-24">
          <h2 id="how-title" className="font-display text-3xl sm:text-4xl lg:text-[42px] font-bold tracking-[-0.03em] text-ink">
            How a loan works
          </h2>
          <ol className="mt-8 grid gap-6 sm:grid-cols-3">
            {STEPS.map((s, i) => (
              <li key={s.title} className="border-t border-line-strong pt-5">
                <div className="font-display text-3xl font-bold text-brand tabular-nums">
                  {String(i + 1).padStart(2, "0")}
                </div>
                <h3 className="mt-2 font-display text-xl font-semibold text-ink">{s.title}</h3>
                <p className="mt-2 text-sm sm:text-[15px] leading-relaxed text-ink-2">
                  {s.text}
                </p>
              </li>
            ))}
          </ol>
          <p className="mt-8 text-sm text-muted">
            Runs on Stellar Testnet with free test money using the Varial browser extension.{" "}
            <Link href="/dashboard" className="text-brand underline underline-offset-4 hover:text-brand-hover">
              Open dashboard &amp; guide
            </Link>
          </p>
        </section>

        <TierLadderV3 />

        <section aria-labelledby="limit-title" className="grid gap-8 lg:grid-cols-12 lg:items-center">
          <div className="lg:col-span-5">
            <h2 id="limit-title" className="font-display text-3xl sm:text-4xl lg:text-[42px] font-bold tracking-[-0.03em] text-ink leading-[1.06]">
              One credit limit across all assets
            </h2>
            <p className="mt-4 text-sm sm:text-[15px] leading-relaxed text-ink-2">
              Separate vaults do not see each other&apos;s borrowers, so a borrower could take the full limit
              from each of them. ZekCap counts every loan, in every asset, against one USD limit on-chain, at
              the higher of its booked value and the live oracle price. A valid proof is still refused when
              the limit would be exceeded.
            </p>
          </div>
          <div className="lg:col-span-7 rounded-xl border border-line-strong bg-card p-5 sm:p-6">
            <div className="flex items-baseline justify-between text-sm">
              <span className="font-medium text-ink">Example: limit of $10,000</span>
              <span className="font-mono tabular-nums text-brand">$5,500 used</span>
            </div>
            <div className="mt-3 flex h-3 overflow-hidden rounded-full bg-line-strong/40" aria-hidden="true">
              <div className="bg-brand" style={{ width: "30%" }} />
              <div className="bg-ink ml-0.5" style={{ width: "25%" }} />
            </div>
            <ul className="mt-5 space-y-2.5 text-sm">
              <li className="flex justify-between gap-4">
                <span className="text-ink-2">tUSDC loan, $3,000</span>
                <span className="font-mono text-xs uppercase tracking-wide text-brand">Approved</span>
              </li>
              <li className="flex justify-between gap-4">
                <span className="text-ink-2">tEURC loan, $2,500</span>
                <span className="font-mono text-xs uppercase tracking-wide text-ink">Approved</span>
              </li>
              <li className="flex justify-between items-center gap-4 pt-2 border-t border-line">
                <span className="text-ink">tETH loan, $5,000 more with a valid proof</span>
                <span className="rounded bg-danger-bg border border-danger-line px-2 py-0.5 font-mono text-xs uppercase tracking-wide text-danger">Refused</span>
              </li>
            </ul>
            {capCase && (
              <a
                href={`https://stellar.expert/explorer/testnet/tx/${capCase.onChain.txHash}`}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-5 inline-block text-sm text-brand underline underline-offset-4 hover:text-brand-hover"
              >
                See this refusal on the Stellar explorer
              </a>
            )}
          </div>
        </section>

        <PrivacyBeam
          note="Testnet beta with synthetic borrowers, not audited. Loans are paid in project-issued test tokens priced through live Reflector feeds, against test XLM."
        />

        <SolvencyCheckV3 />

        <Roadmap />

        <Faq />

        <section aria-labelledby="review-title">
          <h2 id="review-title" className="font-display text-3xl sm:text-4xl lg:text-[42px] font-bold tracking-[-0.03em] text-ink">
            Check it yourself
          </h2>
          <ul className="mt-6 divide-y divide-line border-y border-line">
            {[
              {
                href: "/security-lab",
                title: "Security Lab",
                text: "Corrupted, stolen and replayed proofs sent to the live contracts.",
                live: refusedCount !== null ? `${refusedCount} attacks refused on-chain` : unavailable,
              },
              {
                href: "/profile#proof",
                title: "Proof studio",
                text: "Make a proof in your browser and read its public signals.",
                live: vkInfo ? `${vkInfo.nPublic} public signals, key ${shortenHash(vkInfo.vkHash, 6, 6)}` : unavailable,
              },
              {
                href: "/protocol",
                title: "Contracts",
                text: "Addresses, code hashes and how Caatinga wires them.",
                live: manifest
                  ? `${Object.keys(manifest.contracts).length} contracts${activeRoot ? `, passport root v${activeRoot.version}` : ""}`
                  : unavailable,
              },
              {
                href: "/vaults",
                title: "Fund a vault",
                text: "Lend (senior) for the interest borrowers pay, or cover (junior) for the premium and the first loss. Returns are variable.",
                live: vaultUsd !== null ? `${formatUsd(vaultUsd, 0)} across 4 vaults` : unavailable,
              },
            ].map((r) => (
              <li key={r.href}>
                <Link href={r.href} className="py-4 px-2 -mx-2 rounded-lg group flex flex-col sm:flex-row sm:items-baseline sm:justify-between gap-1 sm:gap-6 hover:bg-card transition-colors">
                  <span>
                    <span className="font-display text-base font-medium text-ink group-hover:text-brand transition-colors">
                      {r.title}
                    </span>
                    <span className="mt-0.5 block text-sm text-ink-2">{r.text}</span>
                  </span>
                  <span className="text-xs font-mono text-brand/90 tabular-nums sm:text-right">{r.live}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>

        <section id="comparison" aria-labelledby="compare-title" className="scroll-mt-24">
          <h2 id="compare-title" className="font-display text-3xl sm:text-4xl font-bold tracking-[-0.03em] text-ink leading-[1.08]">
            How does ZekCap compare to traditional DeFi and per-pool ZK credit?
          </h2>
          <p className="mt-3 max-w-[65ch] text-sm sm:text-base text-ink-2 leading-relaxed">
            ZekCap combines client-side BN254 Groth16 solvency proofs (9,351 R1CS constraints, ~1.95s Web Worker proving) with a shared Stellar Soroban credit controller so global borrowers protect private data while pools stay immune to multi-market Sybil over-borrowing.
          </p>
          <div className="mt-6 overflow-x-auto rounded-xl border border-line-strong bg-card">
            <table className="w-full min-w-[540px] text-left text-xs sm:text-sm">
              <thead className="bg-brand/12 text-ink border-b border-line-strong">
                <tr>
                  <th className="py-3.5 px-4 font-display font-medium">Protocol Dimension</th>
                  <th className="py-3.5 px-4 font-display font-medium">Traditional On-Chain DeFi</th>
                  <th className="py-3.5 px-4 font-display font-medium">Naive Per-Pool ZK</th>
                  <th className="py-3.5 px-4 font-display font-semibold text-brand bg-brand/10">ZekCap Shared ZK Credit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line text-ink-2">
                <tr>
                  <td className="py-3.5 px-4 font-medium text-ink">Income, Debt &amp; Asset Privacy</td>
                  <td className="py-3.5 px-4">Public or wallet-linked</td>
                  <td className="py-3.5 px-4">Private in browser</td>
                  <td className="py-3.5 px-4 font-mono text-xs text-brand bg-brand/[0.04]">0 bytes leaked (12 Fr signals)</td>
                </tr>
                <tr>
                  <td className="py-3.5 px-4 font-medium text-ink">Cross-Market Sybil Protection</td>
                  <td className="py-3.5 px-4">Overcollateralized only</td>
                  <td className="py-3.5 px-4">Vulnerable to N× borrowing</td>
                  <td className="py-3.5 px-4 font-mono text-xs text-brand bg-brand/[0.04]">Single global credit_id cap</td>
                </tr>
                <tr>
                  <td className="py-3.5 px-4 font-medium text-ink">Liquidation Resilience</td>
                  <td className="py-3.5 px-4">Synchronous push or auction</td>
                  <td className="py-3.5 px-4">Pool-specific settlement</td>
                  <td className="py-3.5 px-4 font-mono text-xs text-brand bg-brand/[0.04]">ClaimableSurplus pull fallback</td>
                </tr>
                <tr>
                  <td className="py-3.5 px-4 font-medium text-ink">Global Access &amp; Availability</td>
                  <td className="py-3.5 px-4">Permissionless wallet</td>
                  <td className="py-3.5 px-4">Isolated deployment</td>
                  <td className="py-3.5 px-4 font-mono text-xs text-brand bg-brand/[0.04]">Worldwide on Stellar Protocol 30</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        <section id="faq" aria-labelledby="faq-title" className="scroll-mt-24">
          {(() => {
            const faqItems = [
              {
                q: "What is ZekCap and who is it built for worldwide?",
                a: "ZekCap is a global, non-custodial zero-knowledge credit protocol on Stellar Soroban (Protocol 30). Borrowers anywhere in the world prove income, debt-to-income ratio, and assets privately in the browser while liquidity providers supply capital to isolated overcollateralized SAC pools.",
              },
              {
                q: "Does borrower financial data leave the browser or touch a server?",
                a: "No. All CreditAuthorizationV1 witness inputs (income, debt, liquid assets, Merkle siblings, and subject_secret) run locally inside a single-thread Web Worker in ~1.95 seconds. Only the BN254 Groth16 proof and 12 public field elements are sent on-chain; localStorage is never written.",
              },
              {
                q: "How does ZekCap prevent Sybil borrowing across multiple lending pools?",
                a: "Although Pool A and Pool B operate independent APR, duration, and SAC liquidity reserves, both authorize credit through a shared CreditController ledger keyed by credit_id = Poseidon(credit_domain, subject_secret). Drawing on Pool A immediately reduces remaining allowance on Pool B.",
              },
              {
                q: "How are liquidity providers protected from borrower default or blocked trustlines?",
                a: "Every policy enforces collateral_bps >= 10,000 and full debt coverage at max_principal. During settle_default liquidation, LendingMarket attempts synchronous surplus return via try_transfer and defers failed transfers into ClaimableSurplus so blocked accounts never stall LP liquidity recovery.",
              },
            ];
            return (
              <>
                <script
                  type="application/ld+json"
                  dangerouslySetInnerHTML={{
                    __html: JSON.stringify({
                      "@context": "https://schema.org",
                      "@type": "FAQPage",
                      mainEntity: faqItems.map((item) => ({
                        "@type": "Question",
                        name: item.q,
                        acceptedAnswer: {
                          "@type": "Answer",
                          text: item.a,
                        },
                      })),
                    }),
                  }}
                />
                <h2 id="faq-title" className="font-display text-3xl sm:text-4xl font-bold tracking-[-0.03em] text-ink">
                  Frequently asked questions
                </h2>
                <div className="mt-6 grid gap-6 sm:grid-cols-2">
                  {faqItems.map((item) => (
                    <article key={item.q} className="border-t border-line pt-5">
                      <h3 className="font-display text-base font-medium text-ink">{item.q}</h3>
                      <p className="mt-2 text-sm text-ink-2 leading-relaxed">{item.a}</p>
                    </article>
                  ))}
                </div>
              </>
            );
          })()}
        </section>
      </div>
    </div>
  );
}
