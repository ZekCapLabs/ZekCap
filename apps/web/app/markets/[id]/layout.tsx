import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { buildPageMetadata } from "../../../lib/site";

const VALID_MARKETS = new Set(["A", "B"]);

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const key = decodeURIComponent(id).toUpperCase();
  if (!VALID_MARKETS.has(key)) {
    return buildPageMetadata({
      title: "Pool Not Found",
      description: "Requested ZekCap lending pool does not exist.",
      path: "/markets",
    });
  }
  const isA = key === "A";
  return buildPageMetadata({
    title: isA
      ? "Pool A — Prime Institutional ZUSD Credit"
      : "Pool B — Flexible Treasury ZUSD Credit",
    description: isA
      ? "Deposit or withdraw ZUSD shares in Pool A (5.00% APR, 90d term, 130% collateral) with verifiable on-chain Soroban SAC solvency."
      : "Deposit or withdraw ZUSD shares in Pool B (8.00% APR, 180d term, 150% collateral) with shared global ZK credit protection.",
    path: `/markets/${key}`,
  });
}

export default async function MarketDetailLayout({
  params,
  children,
}: {
  params: Promise<{ id: string }>;
  children: React.ReactNode;
}) {
  const { id } = await params;
  const key = decodeURIComponent(id).toUpperCase();
  if (!VALID_MARKETS.has(key)) {
    notFound();
  }
  return children;
}
