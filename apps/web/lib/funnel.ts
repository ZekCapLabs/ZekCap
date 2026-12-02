import type { LocalBrowserCredential } from "./passport";

/** Collateral for the default 3,000 ZUSD loan on Market A (130%), in base units. */
export const MIN_READY_ZUSD = 39_000_000_000n;

export interface ReadinessInput {
  wallet: unknown | null;
  zusdBalance: bigint | null;
  passport: LocalBrowserCredential | null;
}

/** What is still missing before a loan, in the order a visitor should do it. */
export function missingForLoan(s: ReadinessInput): ("wallet" | "zusd" | "passport")[] {
  const missing: ("wallet" | "zusd" | "passport")[] = [];
  if (!s.wallet) missing.push("wallet");
  if (s.zusdBalance === null || s.zusdBalance < MIN_READY_ZUSD) missing.push("zusd");
  if (s.passport?.mode !== "issuer_imported") missing.push("passport");
  return missing;
}

export function isReadyToBorrow(s: ReadinessInput): boolean {
  return missingForLoan(s).length === 0;
}

export interface LoanQuote {
  collateral: bigint;
  interest: bigint;
}

const SECONDS_PER_YEAR = 31_536_000n;
const BPS = 10_000n;
const ceilDiv = (n: bigint, d: bigint) => (n % d === 0n ? n / d : n / d + 1n);

/** Same rounding as `lending-market`: collateral and interest round up. */
export function quoteLoan(
  amount: bigint,
  policy: { collateral_bps: number; apr_bps: number; duration_seconds: bigint }
): LoanQuote {
  return {
    collateral: ceilDiv(amount * BigInt(policy.collateral_bps), BPS),
    interest: ceilDiv(
      amount * BigInt(policy.apr_bps) * policy.duration_seconds,
      BPS * SECONDS_PER_YEAR
    ),
  };
}
