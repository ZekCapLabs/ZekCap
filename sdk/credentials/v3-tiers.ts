// Initial testnet tier policies (spec sections 2 and 6.2, ADR 0005). Money in USD micros.
// The tier-policy-registry is the source of truth on-chain; this table seeds it and labels the UI.
import type { TierTermsV3 } from "./v3.js";

const USD = 1_000_000n;
const DAY = 86_400n;

export interface TierDef {
  id: number;
  name: "Quartz" | "Onyx" | "Sapphire" | "Emerald" | "Diamond";
  terms: TierTermsV3;
}

function t(
  collateral: bigint, maintenance: bigint, apr: bigint, guarantee: bigint,
  minIncome: bigint, maxDti: bigint, minLiquid: bigint, minNet: bigint, relDays: bigint,
  flags: bigint, riskRatio: bigint, haircut: bigint, minVolume: bigint, minCount: bigint
): TierTermsV3 {
  return {
    collateralBps: collateral,
    reserveBps: collateral < 10_000n ? 10_000n - collateral : 0n,
    maintenanceBps: maintenance,
    aprBps: apr,
    guaranteeAprBps: guarantee,
    minIncome: minIncome * USD,
    maxDtiBps: maxDti,
    minLiquid: minLiquid * USD,
    minNetAssets: minNet * USD,
    minRelationshipDays: relDays,
    requiredFlags: flags,
    maxRiskRatioBps: riskRatio,
    haircutBps: haircut,
    maxLoanUsd: 10_000n * USD,
    minDuration: 7n * DAY,
    maxDuration: 180n * DAY,
    minVolumeUsd: minVolume * USD,
    minCount,
    historyRuleVersion: 1n,
  };
}

export const TIERS: TierDef[] = [
  { id: 0, name: "Quartz", terms: t(15_000n, 12_000n, 800n, 0n, 500n, 5_000n, 500n, 0n, 0n, 1n, 20_000n, 0n, 0n, 0n) },
  { id: 1, name: "Onyx", terms: t(13_000n, 10_400n, 900n, 0n, 750n, 4_500n, 1_000n, 250n, 0n, 1n, 15_000n, 0n, 0n, 0n) },
  { id: 2, name: "Sapphire", terms: t(10_000n, 8_000n, 1_000n, 0n, 1_000n, 4_000n, 1_500n, 500n, 30n, 3n, 12_500n, 0n, 1_000n, 10n) },
  { id: 3, name: "Emerald", terms: t(9_000n, 7_200n, 1_100n, 1_200n, 2_000n, 3_000n, 3_000n, 1_500n, 90n, 7n, 10_000n, 8_000n, 5_000n, 50n) },
  { id: 4, name: "Diamond", terms: t(7_000n, 5_600n, 1_200n, 1_800n, 3_000n, 2_500n, 5_000n, 3_000n, 180n, 7n, 8_000n, 7_000n, 10_000n, 100n) },
];
