// Converts a CreditAuthorizationV3 proof and its 18 public signals into the Soroban argument
// shapes of `lending-market-v3.borrow` (`Groth16Proof`, `PublicSignalsV3`). Browser and Node safe.
import { hex32FromScalar, hexToBytes, type EncodedSorobanProofHex } from "../credentials/codec.js";
import { N_PUBLIC_SIGNALS_V3, PUBLIC_SIGNAL_NAMES_V3 } from "../credentials/v3.js";

export interface ChainProof {
  a: Uint8Array;
  b: Uint8Array;
  c: Uint8Array;
}

export interface ChainSignalsV3 {
  root: Uint8Array;
  credit_id: Uint8Array;
  owner: Uint8Array;
  allowance_usd: bigint;
  policy_hash: Uint8Array;
  tier_id: number;
  market_binding: Uint8Array;
  borrower_binding: Uint8Array;
  principal: bigint;
  request_usd: bigint;
  prior_risk_usd: bigint;
  duration: bigint;
  quote_expiry: bigint;
  nonce: Uint8Array;
  nullifier: Uint8Array;
  epoch: bigint;
  domain: Uint8Array;
  history_version: number;
}

const BYTES = new Set([
  "root",
  "credit_id",
  "owner",
  "policy_hash",
  "market_binding",
  "borrower_binding",
  "nonce",
  "nullifier",
  "domain",
]);
const U32 = new Set(["tier_id", "history_version"]);

const buf = (hex: string): Uint8Array => hexToBytes(hex);

export function toChainProof(p: EncodedSorobanProofHex): ChainProof {
  return { a: buf(p.a), b: buf(p.b), c: buf(p.c) };
}

export function toChainSignalsV3(publicSignals: string[]): ChainSignalsV3 {
  if (publicSignals.length !== N_PUBLIC_SIGNALS_V3) {
    throw new Error(`Expected ${N_PUBLIC_SIGNALS_V3} public signals, got ${publicSignals.length}`);
  }
  const out: Record<string, unknown> = {};
  PUBLIC_SIGNAL_NAMES_V3.forEach((name, i) => {
    const v = publicSignals[i];
    if (BYTES.has(name)) out[name] = buf(hex32FromScalar(v));
    else if (U32.has(name)) out[name] = Number(BigInt(v));
    else out[name] = BigInt(v);
  });
  return out as unknown as ChainSignalsV3;
}
