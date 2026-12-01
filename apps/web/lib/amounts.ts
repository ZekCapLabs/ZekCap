const DECIMALS = 7n;
const UNIT = 10_000_000n;

/** Formats 7-decimal ZUSD stroop BigInt (or string) without float rounding. */
export function formatZusd(
  raw: bigint | string | number,
  options: { maxFractionDigits?: number; withUnit?: boolean } = {}
): string {
  const { maxFractionDigits = 2, withUnit = true } = options;
  const val = typeof raw === "bigint" ? raw : BigInt(raw);
  const neg = val < 0n;
  const abs = neg ? -val : val;
  const whole = abs / UNIT;
  const rem = abs % UNIT;

  const wholeFormatted = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const fullFrac = rem.toString().padStart(Number(DECIMALS), "0");
  const trimmed = fullFrac.slice(0, maxFractionDigits).replace(/0+$/, "");

  const numStr = trimmed.length > 0 ? `${wholeFormatted}.${trimmed}` : wholeFormatted;
  const signed = neg ? `-${numStr}` : numStr;
  return withUnit ? `${signed} ZUSD` : signed;
}

/** Parses human ZUSD decimal string (e.g. "3000.25") into exact 7-decimal stroop BigInt. */
export function parseZusdInput(input: string): bigint {
  const clean = input.trim().replace(/,/g, "");
  if (!/^\d+(\.\d+)?$/.test(clean)) {
    throw new Error("Enter a valid non-negative numeric amount (up to 7 decimal places).");
  }
  const [wholePart, fracPart = ""] = clean.split(".");
  if (fracPart.length > Number(DECIMALS)) {
    throw new Error("Maximum precision is 7 decimal places for ZUSD.");
  }
  const whole = BigInt(wholePart) * UNIT;
  const frac = BigInt(fracPart.padEnd(Number(DECIMALS), "0"));
  return whole + frac;
}

export function formatBps(bps: number | bigint): string {
  const v = BigInt(bps);
  const whole = v / 100n;
  const frac = (v % 100n).toString().padStart(2, "0");
  return `${whole}.${frac}%`;
}

export function formatDurationDays(seconds: bigint | number): string {
  const sec = BigInt(seconds);
  const days = sec / 86_400n;
  if (days > 0n && sec % 86_400n === 0n) {
    return `${days}d`;
  }
  return `${sec}s`;
}

export function computeDtiBps(monthlyDebt: bigint | string, income: bigint | string): number {
  const d = BigInt(monthlyDebt);
  const inc = BigInt(income);
  if (inc <= 0n) return 10_000;
  return Number((d * 10_000n) / inc);
}

/** Exact UTC day epoch check plus < 120s midnight boundary warning. */
export function getEpochClockStatus(nowMs = Date.now()): {
  epoch: bigint;
  secondsToUtcMidnight: number;
  nearBoundary: boolean;
} {
  const nowSec = Math.floor(nowMs / 1000);
  const epoch = BigInt(Math.floor(nowSec / 86400));
  const nextMidnightSec = (Number(epoch) + 1) * 86400;
  const secondsToUtcMidnight = Math.max(0, nextMidnightSec - nowSec);
  return {
    epoch,
    secondsToUtcMidnight,
    nearBoundary: secondsToUtcMidnight < 120,
  };
}

export function isLoanPastDue(dueAtSec: bigint | number, nowSec: number): boolean {
  return BigInt(nowSec) >= BigInt(dueAtSec);
}

export function formatDueCountdown(dueAtSec: bigint | number, nowSec: number): string {
  const rem = Number(BigInt(dueAtSec) - BigInt(nowSec));
  if (rem <= 0) {
    const overdueMin = Math.floor(Math.abs(rem) / 60);
    return overdueMin > 0 ? `Overdue ${overdueMin}m` : "Past due";
  }
  const days = Math.floor(rem / 86_400);
  if (days >= 1) return `Due in ${days}d`;
  const hours = Math.floor(rem / 3600);
  if (hours >= 1) return `Due in ${hours}h`;
  return `Due in ${Math.max(1, Math.floor(rem / 60))}m`;
}

export function shortenHash(value: string, head = 8, tail = 6): string {
  if (!value || value.length <= head + tail + 3) return value;
  return `${value.slice(0, head)}...${value.slice(-tail)}`;
}
