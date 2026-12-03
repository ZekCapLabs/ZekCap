"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useAppContext } from "../components/WalletContext";
import { ZekCapPointCloudHero } from "../components/ZekCapPointCloudHero";
import { Faq, LiveQuote, SolvencyCheck, TierLadder } from "../components/Landing";
import { createProtocolClients } from "../lib/rpc";
import { formatZusd, shortenHash } from "../lib/amounts";
import { loadRejectionCases, type RejectionCase } from "../lib/manifest";

interface MarketSnapshot {
  key: "A" | "B";
  availableLiquidity: bigint;
  outstandingPrincipal: bigint;
  aprBps: number;
  collateralBps: number;
  durationSec: bigint;
}

const STEPS = [
  {
    title: "Prove",
    text: "Connect a wallet and load a passport. Your browser proves you meet the pool rules in a few seconds, without sending your data anywhere.",
  },
  {
    title: "Lock and borrow",
    text: "Choose a tier and an amount. The contract prices your XLM, locks it and sends tUSDC in one transaction you sign once.",
  },
  {
    title: "Repay, get XLM back",
    text: "Pay the loan back with fixed interest before the due date. The same XLM returns in the same transaction.",
  },
];

const PRIVATE_DATA = ["Income", "Monthly debt", "Savings and assets", "Your passport secret"];
const PUBLIC_DATA = [
  "That you meet the lender's rules",
  "Loan amount and total credit limit",
  "Your wallet address",
  "A credit ID that links your loans to each other",
];

export default function HomePage() {
  const { manifest, appMode } = useAppContext();
  const isProd = appMode === "production";
  const [markets, setMarkets] = useState<MarketSnapshot[]>([]);
  const [activeRoot, setActiveRoot] = useState<{ version: number; rootHex: string } | null>(null);
  const [vkInfo, setVkInfo] = useState<{ nPublic: number; vkHash: string } | null>(null);
  const [capCase, setCapCase] = useState<RejectionCase | null>(null);
  const [refusedCount, setRefusedCount] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);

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
        const { marketA, marketB } = manifest.contracts;
        const [poolA, poolB, polA, polB, root, vk] = await Promise.all([
          clients.marketA.get_pool(),
          clients.marketB.get_pool(),
          clients.policyRegistry.get_active_policy({ market: marketA.contractId }),
          clients.policyRegistry.get_active_policy({ market: marketB.contractId }),
          clients.credentialRegistry.active_root(),
          clients.zkVerifier.vk_metadata(),
        ]);
        if (cancelled) return;
        setMarkets(
          (
            [
              ["A", poolA, polA],
              ["B", poolB, polB],
            ] as const
          ).map(([key, pool, policy]) => {
            const p = pool.result.unwrap();
            const t = policy.result.unwrap();
            return {
              key,
              availableLiquidity: p.available_liquidity,
              outstandingPrincipal: p.outstanding_principal,
              aprBps: t.apr_bps,
              collateralBps: t.collateral_bps,
              durationSec: t.duration_seconds,
            };
          })
        );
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

  const totalTvl = markets.reduce((acc, m) => acc + m.availableLiquidity + m.outstandingPrincipal, 0n);
  const unavailable = loading ? "Loading..." : "Unavailable";

  return (
    <div>
      <ZekCapPointCloudHero
        metrics={{
          protocolVersion: manifest?.protocolVersion ?? 30,
          contractCount: manifest ? Object.keys(manifest.contracts).length : 6,
          totalTvlFormatted: markets.length > 0 ? formatZusd(totalTvl, { maxFractionDigits: 0 }) : unavailable,
          activeRootText: activeRoot ? `v${activeRoot.version}` : unavailable,
          vkShort: vkInfo ? shortenHash(vkInfo.vkHash, 6, 6) : unavailable,
          loadingOnChain: loading,
        }}
      />

      <div className="max-w-5xl mx-auto px-4 sm:px-6 py-16 sm:py-24 space-y-20 sm:space-y-28">
        <LiveQuote />

        <section id="how-it-works" aria-labelledby="how-title" className="scroll-mt-24">
          <h2 id="how-title" className="font-display text-3xl sm:text-4xl lg:text-[42px] font-bold tracking-[-0.03em] text-[#DCD8B1]">
            How a loan works
          </h2>
          <ol className="mt-8 grid gap-6 sm:grid-cols-3">
            {STEPS.map((s, i) => (
              <li key={s.title} className="border-t border-[#4D1212] pt-5">
                <div className="font-display text-3xl font-bold text-[#86E8B7] tabular-nums">
                  {String(i + 1).padStart(2, "0")}
                </div>
                <h3 className="mt-2 font-display text-xl font-semibold text-[#DCD8B1]">{s.title}</h3>
                <p className="mt-2 text-sm sm:text-[15px] leading-relaxed text-[#b5b08f]">
                  {i === 0 && isProd
                    ? "Connect a Stellar wallet and import an issuer-signed ZK credit passport directly into browser RAM."
                    : s.text}
                </p>
              </li>
            ))}
          </ol>
          <p className="mt-8 text-sm text-[#8a8569]">
            {isProd
              ? "Runs natively on Stellar Soroban with Varial Wallet or hardware signer support. "
              : "Runs on Stellar Testnet with free test money. You need the Varial browser extension. "}
            <Link href="/passport" className="text-[#86E8B7] underline underline-offset-4 hover:text-[#a8f3cd]">
              {isProd ? "Open borrower onboarding" : "Start with step 1"}
            </Link>
          </p>
        </section>

        <TierLadder />

        <section aria-labelledby="limit-title" className="grid gap-8 lg:grid-cols-12 lg:items-center">
          <div className="lg:col-span-5">
            <h2 id="limit-title" className="font-display text-3xl sm:text-4xl lg:text-[42px] font-bold tracking-[-0.03em] text-[#DCD8B1] leading-[1.06]">
              One credit limit across all lenders
            </h2>
            <p className="mt-4 text-sm sm:text-[15px] leading-relaxed text-[#b5b08f]">
              Lenders do not see each other&apos;s customers, so a borrower could take the full limit from
              each of them. ZekCap counts every loan against one limit on-chain. A perfectly valid proof
              is still refused when the limit would be exceeded.
            </p>
          </div>
          <div className="lg:col-span-7 rounded-xl border border-[#4D1212] bg-[#130c0d] p-5 sm:p-6">
            <div className="flex items-baseline justify-between text-sm">
              <span className="font-medium text-[#DCD8B1]">Example: limit of 10,000</span>
              <span className="font-mono tabular-nums text-[#86E8B7]">5,500 used</span>
            </div>
            <div className="mt-3 flex h-3 overflow-hidden rounded-full bg-[#4D1212]/40" aria-hidden="true">
              <div className="bg-[#86E8B7]" style={{ width: "30%" }} />
              <div className="bg-[#DCD8B1] ml-0.5" style={{ width: "25%" }} />
            </div>
            <ul className="mt-5 space-y-2.5 text-sm">
              <li className="flex justify-between gap-4">
                <span className="text-[#b5b08f]">Lender A, 3,000</span>
                <span className="font-mono text-xs uppercase tracking-wide text-[#86E8B7]">Approved</span>
              </li>
              <li className="flex justify-between gap-4">
                <span className="text-[#b5b08f]">Lender B, 2,500</span>
                <span className="font-mono text-xs uppercase tracking-wide text-[#DCD8B1]">Approved</span>
              </li>
              <li className="flex justify-between items-center gap-4 pt-2 border-t border-[#321a1c]">
                <span className="text-[#DCD8B1]">Lender B, 5,000 more with a valid proof</span>
                <span className="rounded bg-[#4D1212] border border-[#922c2c]/60 px-2 py-0.5 font-mono text-xs uppercase tracking-wide text-[#f2c6c2]">Refused</span>
              </li>
            </ul>
            {capCase && (
              <a
                href={`https://stellar.expert/explorer/testnet/tx/${capCase.onChain.txHash}`}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-5 inline-block text-sm text-[#86E8B7] underline underline-offset-4 hover:text-[#a8f3cd]"
              >
                See this refusal on the Stellar explorer
              </a>
            )}
          </div>
        </section>

        <section aria-labelledby="privacy-title">
          <h2 id="privacy-title" className="font-display text-3xl sm:text-4xl lg:text-[42px] font-bold tracking-[-0.03em] text-[#DCD8B1]">
            What others can see
          </h2>
          <div className="mt-8 grid gap-6 sm:grid-cols-2">
            <div className="rounded-xl border border-[#86E8B7]/35 bg-[#86E8B7]/[0.05] p-6">
              <h3 className="font-display text-lg font-medium text-[#86E8B7]">Stays in your browser</h3>
              <ul className="mt-4 space-y-2.5 text-sm text-[#DCD8B1]">
                {PRIVATE_DATA.map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
            </div>
            <div className="rounded-xl border border-[#4D1212] bg-[#4D1212]/25 p-6">
              <h3 className="font-display text-lg font-medium text-[#DCD8B1]">Public on the ledger</h3>
              <ul className="mt-4 space-y-2.5 text-sm text-[#b5b08f]">
                {PUBLIC_DATA.map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
            </div>
          </div>
          <p className="mt-6 max-w-2xl text-xs leading-relaxed text-[#8a8569]">
            {isProd
              ? "Zero-knowledge credit proofs run strictly inside your browser Web Worker. Income, monthly obligations, and net liquid assets never touch the Stellar ledger."
              : "This is a Testnet demo with synthetic borrowers. It is not audited, does not give full anonymity, and uses the same test token for loans and collateral."}
          </p>
        </section>

        <SolvencyCheck />

        <Faq />

        <section aria-labelledby="review-title">
          <h2 id="review-title" className="font-display text-3xl sm:text-4xl lg:text-[42px] font-bold tracking-[-0.03em] text-[#DCD8B1]">
            Check it yourself
          </h2>
          <ul className="mt-6 divide-y divide-[#321a1c] border-y border-[#321a1c]">
            {[
              {
                href: "/security-lab",
                title: "Security Lab",
                text: "Corrupted, stolen and replayed proofs sent to the live contracts.",
                live: refusedCount !== null ? `${refusedCount} attacks refused on-chain` : unavailable,
              },
              {
                href: "/proof",
                title: "Proof Workbench",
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
                href: "/markets",
                title: "Lend",
                text: isProd
                  ? "Supply stablecoin liquidity to overcollateralized institutional credit pools and earn fixed borrower yield."
                  : "Put test ZUSD into a pool and earn the interest borrowers pay.",
                live: markets.length > 0 ? markets.map((m) => `Lender ${m.key} ${formatZusd(m.availableLiquidity, { maxFractionDigits: 0 })} free`).join(", ") : unavailable,
              },
            ].map((r) => (
              <li key={r.href}>
                <Link href={r.href} className="py-4 px-2 -mx-2 rounded-lg group flex flex-col sm:flex-row sm:items-baseline sm:justify-between gap-1 sm:gap-6 hover:bg-[#4D1212]/20 transition-colors">
                  <span>
                    <span className="font-display text-base font-medium text-[#DCD8B1] group-hover:text-[#86E8B7] transition-colors">
                      {r.title}
                    </span>
                    <span className="mt-0.5 block text-sm text-[#b5b08f]">{r.text}</span>
                  </span>
                  <span className="text-xs font-mono text-[#86E8B7]/90 tabular-nums sm:text-right">{r.live}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>

        <section id="comparison" aria-labelledby="compare-title" className="scroll-mt-24">
          <h2 id="compare-title" className="font-display text-3xl sm:text-4xl font-bold tracking-[-0.03em] text-[#DCD8B1] leading-[1.08]">
            How does ZekCap compare to traditional DeFi and per-pool ZK credit?
          </h2>
          <p className="mt-3 max-w-[65ch] text-sm sm:text-base text-[#b5b08f] leading-relaxed">
            ZekCap combines client-side BN254 Groth16 solvency proofs (9,351 R1CS constraints, ~1.95s Web Worker proving) with a shared Stellar Soroban credit controller so global borrowers protect private data while pools stay immune to multi-market Sybil over-borrowing.
          </p>
          <div className="mt-6 overflow-x-auto rounded-xl border border-[#4D1212] bg-[#130c0d]">
            <table className="w-full min-w-[540px] text-left text-xs sm:text-sm">
              <thead className="bg-[#4D1212]/45 text-[#DCD8B1] border-b border-[#4D1212]">
                <tr>
                  <th className="py-3.5 px-4 font-display font-medium">Protocol Dimension</th>
                  <th className="py-3.5 px-4 font-display font-medium">Traditional On-Chain DeFi</th>
                  <th className="py-3.5 px-4 font-display font-medium">Naive Per-Pool ZK</th>
                  <th className="py-3.5 px-4 font-display font-semibold text-[#86E8B7] bg-[#86E8B7]/10">ZekCap Shared ZK Credit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#321a1c] text-[#b5b08f]">
                <tr>
                  <td className="py-3.5 px-4 font-medium text-[#DCD8B1]">Income, Debt &amp; Asset Privacy</td>
                  <td className="py-3.5 px-4">Public or wallet-linked</td>
                  <td className="py-3.5 px-4">Private in browser</td>
                  <td className="py-3.5 px-4 font-mono text-xs text-[#86E8B7] bg-[#86E8B7]/[0.04]">0 bytes leaked (12 Fr signals)</td>
                </tr>
                <tr>
                  <td className="py-3.5 px-4 font-medium text-[#DCD8B1]">Cross-Market Sybil Protection</td>
                  <td className="py-3.5 px-4">Overcollateralized only</td>
                  <td className="py-3.5 px-4">Vulnerable to N× borrowing</td>
                  <td className="py-3.5 px-4 font-mono text-xs text-[#86E8B7] bg-[#86E8B7]/[0.04]">Single global credit_id cap</td>
                </tr>
                <tr>
                  <td className="py-3.5 px-4 font-medium text-[#DCD8B1]">Liquidation Resilience</td>
                  <td className="py-3.5 px-4">Synchronous push or auction</td>
                  <td className="py-3.5 px-4">Pool-specific settlement</td>
                  <td className="py-3.5 px-4 font-mono text-xs text-[#86E8B7] bg-[#86E8B7]/[0.04]">ClaimableSurplus pull fallback</td>
                </tr>
                <tr>
                  <td className="py-3.5 px-4 font-medium text-[#DCD8B1]">Global Access &amp; Availability</td>
                  <td className="py-3.5 px-4">Permissionless wallet</td>
                  <td className="py-3.5 px-4">Isolated deployment</td>
                  <td className="py-3.5 px-4 font-mono text-xs text-[#86E8B7] bg-[#86E8B7]/[0.04]">Worldwide on Stellar Protocol 30</td>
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
                <h2 id="faq-title" className="font-display text-3xl sm:text-4xl font-bold tracking-[-0.03em] text-[#DCD8B1]">
                  Frequently asked questions
                </h2>
                <div className="mt-6 grid gap-6 sm:grid-cols-2">
                  {faqItems.map((item) => (
                    <article key={item.q} className="border-t border-[#321a1c] pt-5">
                      <h3 className="font-display text-base font-medium text-[#DCD8B1]">{item.q}</h3>
                      <p className="mt-2 text-sm text-[#b5b08f] leading-relaxed">{item.a}</p>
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
