"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useAppContext } from "../components/WalletContext";
import { ZekCapPointCloudHero } from "../components/ZekCapPointCloudHero";
import { createProtocolClients } from "../lib/rpc";
import { formatBps, formatDurationDays, formatZusd, shortenHash } from "../lib/amounts";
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
    title: "Get ready",
    text: "Connect a wallet, receive free test money and load a demo passport. The site does the setup for you.",
  },
  {
    title: "Borrow",
    text: "Choose a lender and an amount. Your browser computes the proof in a few seconds, you sign once.",
  },
  {
    title: "Repay",
    text: "Pay the loan back with fixed interest. Your collateral returns in the same transaction.",
  },
];

const PRIVATE_DATA = ["Income", "Monthly debt", "Savings and assets", "Your passport secret"];
const PUBLIC_DATA = [
  "That you meet the lender's rules",
  "Loan amount and total credit limit",
  "Your wallet address",
  "A credit ID that links your loans to each other",
];

const REVIEW = [
  {
    href: "/security-lab",
    title: "Security Lab",
    text: "Send corrupted, stolen and replayed proofs to the live contracts and see each one refused.",
  },
  {
    href: "/proof",
    title: "Proof Workbench",
    text: "Generate a proof, read its 11 public signals and compare the verification key with the chain.",
  },
  {
    href: "/protocol",
    title: "Contracts",
    text: "Deployed addresses, code hashes and the dependency graph managed by Caatinga.",
  },
];

export default function HomePage() {
  const { manifest } = useAppContext();
  const [markets, setMarkets] = useState<MarketSnapshot[]>([]);
  const [activeRoot, setActiveRoot] = useState<{ version: number; rootHex: string } | null>(null);
  const [vkInfo, setVkInfo] = useState<{ nPublic: number; vkHash: string } | null>(null);
  const [capCase, setCapCase] = useState<RejectionCase | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    loadRejectionCases().then((cases) => setCapCase(cases?.sharedAllowanceExceeded ?? null));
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
        <section id="how-it-works" aria-labelledby="how-title" className="scroll-mt-24">
          <h2 id="how-title" className="text-2xl sm:text-3xl font-semibold tracking-tight text-zinc-50">
            How a loan works
          </h2>
          <ol className="mt-8 grid gap-8 sm:grid-cols-3">
            {STEPS.map((s, i) => (
              <li key={s.title}>
                <div className="text-sm text-violet-300 tabular-nums">Step {i + 1}</div>
                <h3 className="mt-1 text-lg font-medium text-zinc-100">{s.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-zinc-400">{s.text}</p>
              </li>
            ))}
          </ol>
          <Link
            href="/passport"
            className="mt-10 inline-block rounded-lg bg-violet-600 hover:bg-violet-500 px-5 py-3 text-sm font-medium text-white transition-colors"
          >
            Take a test loan
          </Link>
          <p className="mt-3 text-xs text-zinc-500">
            Runs on Stellar Testnet with free test money. You need the Freighter browser extension.
          </p>
        </section>

        <section aria-labelledby="limit-title">
          <h2 id="limit-title" className="text-2xl sm:text-3xl font-semibold tracking-tight text-zinc-50">
            One credit limit across all lenders
          </h2>
          <p className="mt-3 max-w-2xl text-sm leading-relaxed text-zinc-400">
            Lenders do not see each other&apos;s customers, so a borrower could take the full limit from
            each of them. ZekCap counts every loan against one limit on-chain. A perfectly valid proof
            is still refused when the limit would be exceeded.
          </p>
          <div className="mt-8 rounded-xl border border-zinc-800 p-5 sm:p-6">
            <div className="flex items-baseline justify-between text-sm">
              <span className="text-zinc-300">Example: limit of 10,000</span>
              <span className="tabular-nums text-zinc-400">5,500 used</span>
            </div>
            <div className="mt-3 flex h-3 overflow-hidden rounded-full bg-zinc-800" aria-hidden="true">
              <div className="bg-violet-500" style={{ width: "30%" }} />
              <div className="bg-violet-300 ml-0.5" style={{ width: "25%" }} />
            </div>
            <ul className="mt-5 space-y-2 text-sm">
              <li className="flex justify-between gap-4">
                <span className="text-zinc-300">Lender A, 3,000</span>
                <span className="text-emerald-300">Approved</span>
              </li>
              <li className="flex justify-between gap-4">
                <span className="text-zinc-300">Lender B, 2,500</span>
                <span className="text-emerald-300">Approved</span>
              </li>
              <li className="flex justify-between gap-4">
                <span className="text-zinc-300">Lender B, 5,000 more with a valid proof</span>
                <span className="text-rose-300">Refused</span>
              </li>
            </ul>
            {capCase && (
              <a
                href={`https://stellar.expert/explorer/testnet/tx/${capCase.onChain.txHash}`}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-5 inline-block text-sm text-violet-300 underline underline-offset-4"
              >
                See this refusal on the Stellar explorer
              </a>
            )}
          </div>
        </section>

        <section aria-labelledby="privacy-title">
          <h2 id="privacy-title" className="text-2xl sm:text-3xl font-semibold tracking-tight text-zinc-50">
            What others can see
          </h2>
          <div className="mt-8 grid gap-8 sm:grid-cols-2">
            <div>
              <h3 className="text-base font-medium text-emerald-300">Stays in your browser</h3>
              <ul className="mt-3 space-y-2 text-sm text-zinc-300">
                {PRIVATE_DATA.map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
            </div>
            <div>
              <h3 className="text-base font-medium text-amber-200">Public on the ledger</h3>
              <ul className="mt-3 space-y-2 text-sm text-zinc-300">
                {PUBLIC_DATA.map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
            </div>
          </div>
          <p className="mt-6 max-w-2xl text-xs leading-relaxed text-zinc-500">
            This is a Testnet demo with synthetic borrowers. It is not audited, does not give full
            anonymity, and uses the same test token for loans and collateral.
          </p>
        </section>

        <section aria-labelledby="review-title">
          <h2 id="review-title" className="text-2xl sm:text-3xl font-semibold tracking-tight text-zinc-50">
            Check it yourself
          </h2>
          <ul className="mt-6 divide-y divide-zinc-800 border-y border-zinc-800">
            {REVIEW.map((r) => (
              <li key={r.href}>
                <Link href={r.href} className="block py-4 group">
                  <span className="text-base text-zinc-100 group-hover:text-violet-300 transition-colors">
                    {r.title}
                  </span>
                  <span className="mt-0.5 block text-sm text-zinc-400">{r.text}</span>
                </Link>
              </li>
            ))}
          </ul>
          <dl className="mt-8 grid grid-cols-2 gap-x-8 gap-y-5 text-sm sm:grid-cols-4">
            {markets.map((m) => (
              <div key={m.key}>
                <dt className="text-zinc-500">Lender {m.key}</dt>
                <dd className="mt-0.5 text-zinc-200 tabular-nums">
                  {formatZusd(m.availableLiquidity, { maxFractionDigits: 0 })} free
                </dd>
                <dd className="text-zinc-400 tabular-nums">
                  {formatBps(m.aprBps)} a year, {formatDurationDays(m.durationSec)}
                </dd>
              </div>
            ))}
            <div>
              <dt className="text-zinc-500">Passport registry</dt>
              <dd className="mt-0.5 text-zinc-200">{activeRoot ? `Root v${activeRoot.version}` : unavailable}</dd>
              <dd className="font-mono text-xs text-zinc-400">
                {activeRoot ? shortenHash(activeRoot.rootHex, 6, 6) : ""}
              </dd>
            </div>
            <div>
              <dt className="text-zinc-500">Proof verifier</dt>
              <dd className="mt-0.5 text-zinc-200">
                {vkInfo ? `${vkInfo.nPublic} public signals` : unavailable}
              </dd>
              <dd className="font-mono text-xs text-zinc-400">
                {vkInfo ? shortenHash(vkInfo.vkHash, 6, 6) : ""}
              </dd>
            </div>
          </dl>
        </section>
      </div>
    </div>
  );
}
