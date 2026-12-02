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

/** Matches `lending-market::math::quote_deposit_shares` floor rounding and derives safe `min_shares`. */
export function quoteDepositMinShares(
  depositAmount: bigint,
  pool: { available_liquidity: bigint; outstanding_principal: bigint; total_shares: bigint },
  slippageBps = 50n
): { expectedShares: bigint; minShares: bigint } {
  if (depositAmount <= 0n) {
    throw new Error("Deposit amount must be greater than zero.");
  }
  const nav = pool.available_liquidity + pool.outstanding_principal;
  let expectedShares: bigint;
  if (pool.total_shares === 0n) {
    if (nav !== 0n) {
      throw new Error("Pool has non-zero NAV with zero total shares.");
    }
    expectedShares = depositAmount;
  } else {
    if (nav <= 0n) {
      throw new Error("Pool NAV is zero while shares exist.");
    }
    expectedShares = (depositAmount * pool.total_shares) / nav;
  }
  if (expectedShares <= 0n) {
    throw new Error("Deposit amount is below the minimum dust threshold (0 shares).");
  }
  const floored = (expectedShares * (BPS - slippageBps)) / BPS;
  return { expectedShares, minShares: floored > 0n ? floored : 1n };
}

/** Matches `lending-market::math::quote_withdraw_amount` floor rounding and derives safe `min_amount`. */
export function quoteWithdrawMinAmount(
  shares: bigint,
  pool: { available_liquidity: bigint; outstanding_principal: bigint; total_shares: bigint },
  slippageBps = 50n
): { expectedAmount: bigint; minAmount: bigint } {
  if (shares <= 0n || pool.total_shares <= 0n || shares > pool.total_shares) {
    throw new Error("Share amount exceeds valid pool shares.");
  }
  const nav = pool.available_liquidity + pool.outstanding_principal;
  const expectedAmount = (shares * nav) / pool.total_shares;
  if (expectedAmount <= 0n) {
    throw new Error("Share withdrawal produces zero underlying assets.");
  }
  const floored = (expectedAmount * (BPS - slippageBps)) / BPS;
  return { expectedAmount, minAmount: floored > 0n ? floored : 1n };
}
