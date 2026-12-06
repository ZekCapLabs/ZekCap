export const ZEKCAP_ERROR_MESSAGES: Record<number, { code: string; summary: string }> = {
  1: { code: "Unauthorized", summary: "Missing or invalid Soroban authorization for the required signer." },
  2: { code: "AlreadyInitialized", summary: "Target contract field is immutable and was already initialized." },
  3: { code: "InvalidAmount", summary: "Requested amount must be positive and within allowed bounds." },
  4: { code: "Overflow", summary: "Arithmetic checked overflow detected during pool or debt calculation." },
  5: { code: "InvalidProof", summary: "Groth16 BN254 pairing check rejected the proof or public signals." },
  6: { code: "InvalidEncoding", summary: "One or more BN254 Fr scalar inputs failed canonical < r check (n vs n+r rejected)." },
  7: { code: "StaleEpoch", summary: "Proof day epoch is outside the tolerated ledger clock window (try regenerating after UTC rollover)." },
  8: { code: "InactiveRoot", summary: "Credential Merkle root is revoked, retired, expired, or not yet published on-chain." },
  9: { code: "InactivePolicy", summary: "Proof policy_hash does not match the target market's currently active PolicyRegistry version." },
  10: { code: "Replay", summary: "Single-use ZK nullifier was already consumed on-chain (replay blocked)." },
  11: { code: "AllowanceExceeded", summary: "Requested borrow plus current global cross-market exposure exceeds borrower allowance." },
  12: { code: "UnknownMarket", summary: "Lending market is not enabled in CreditController." },
  13: { code: "DuplicateLoan", summary: "Market loan reservation ID already exists in controller." },
  14: { code: "InsufficientLiquidity", summary: "Market pool lacks enough available ZUSD liquidity to fund this borrow." },
  15: { code: "InvalidState", summary: "Operation rejected for current loan, market, or controller state." },
  16: { code: "NotDue", summary: "Loan has not reached maturity due_at timestamp yet." },
  17: { code: "InvalidTerms", summary: "Policy terms violate protocol bounds or same-asset collateral coverage rule." },
  18: { code: "Paused", summary: "Contract is currently paused by protocol administrator (repayment & liquidation stay active)." },
  19: { code: "NotInitialized", summary: "Contract instance storage is not initialized yet." },
  20: { code: "InvalidSignalCount", summary: "Verifier requires exactly 12 canonical public signals for CreditAuthorizationV1." },
  21: { code: "SlippageExceeded", summary: "Computed loan collateral/interest or LP shares breached user slippage limits." },
  22: { code: "CreditFrozen", summary: "Credit ID is frozen following a prior defaulted loan or administrative lock." },
  23: { code: "WalletNotLinked", summary: "This passport belongs to another wallet. Its owner has to link this wallet first." },
  30: { code: "OracleUnavailable", summary: "The price oracle has no XLM or tUSDC price right now. New loans are paused until it does." },
  31: { code: "OracleStale", summary: "The oracle price is older than 15 minutes. New loans and liquidations wait for a fresh update." },
  32: { code: "NotLiquidatable", summary: "This loan is neither overdue nor below its maintenance ratio." },
};

export function formatProtocolError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  const contractCodeMatch = msg.match(/Error\(Contract,\s*#(\d+)\)/);
  if (contractCodeMatch) {
    const codeNum = Number(contractCodeMatch[1]);
    const info = ZEKCAP_ERROR_MESSAGES[codeNum];
    if (info) {
      return `Soroban Error #${codeNum} (${info.code}): ${info.summary}`;
    }
    return `Soroban Contract Error #${codeNum}`;
  }
  if (/User rejected|declined/i.test(msg)) {
    return "Transaction signature cancelled in wallet.";
  }
  if (/network|WrongNetwork|passphrase/i.test(msg)) {
    return "Wallet network mismatch: switch your wallet to Stellar Testnet.";
  }
  return msg;
}
