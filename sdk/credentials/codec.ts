import { Address, hash, xdr } from "@stellar/stellar-sdk";
import { Buffer } from "buffer";
import { buildPoseidon } from "circomlibjs";

/** Exact BN254 scalar field modulus `r`. */
export const BN254_R =
  21888242871839275222246405745257275088548364400416034343698204186575808495617n;

/** Exact BN254 base field prime `p` (curve coordinates X/Y live in Fp, NOT Fr). */
export const BN254_FP =
  21888242871839275222246405745257275088696311157297823662689037894645226208583n;

export const TAG_SECRET = 1n;
export const TAG_LEAF_1 = 2n;
export const TAG_LEAF_2 = 3n;
export const TAG_LEAF_FINAL = 4n;
export const TAG_CREDIT = 5n;
export const TAG_NULL_1 = 6n;
export const TAG_NULL_2 = 7n;
export const TAG_NULL_FINAL = 8n;
export const TAG_POLICY_1 = 9n;
export const TAG_POLICY_2 = 10n;
export const TAG_POLICY_3 = 11n;
export const TAG_POLICY_FINAL = 12n;
export const TAG_PROOF_DOMAIN = 13n;

/** Leaf schema 2 adds the owner wallet binding (ADR 0003). */
export const SCHEMA_VERSION = 2n;
/** Owner value of a passport that is not bound to any wallet (public demo passports only). */
export const UNBOUND_OWNER = 0n;
export const CIRCUIT_VERSION_V1_NUM = 1n;
export const MERKLE_DEPTH = 16;
/** root, credit_id, allowance, policy_hash, amount, market_binding, borrower_binding, nonce, nullifier, epoch, domain, owner */
export const N_PUBLIC_SIGNALS = 12;
export const CREDIT_AUTH_V1_CIRCUIT_VERSION = "CreditAuthorizationV1";
export const SECONDS_PER_EPOCH = 86400n;

let poseidonPromise: Promise<Awaited<ReturnType<typeof buildPoseidon>>> | null = null;

export async function getPoseidon() {
  if (!poseidonPromise) {
    poseidonPromise = buildPoseidon();
  }
  return poseidonPromise;
}

export async function poseidonHash(inputs: readonly (bigint | number | string)[]): Promise<bigint> {
  if (inputs.length < 1 || inputs.length > 5) {
    throw new Error(`Poseidon arity must be 1..5 to match soroban-poseidon, got ${inputs.length}`);
  }
  const p = await getPoseidon();
  const normalized = inputs.map((x) => {
    const v = BigInt(x);
    if (v < 0n || v >= BN254_R) {
      throw new Error(`Non-canonical BN254 field element: ${v.toString()}`);
    }
    return v;
  });
  return BigInt(p.F.toObject(p(normalized)));
}

export function assertCanonicalScalar(value: bigint | number | string, label = "scalar"): bigint {
  const v = BigInt(value);
  if (v < 0n || v >= BN254_R) {
    throw new Error(`${label} is outside canonical BN254 Fr [0, r): ${v.toString()}`);
  }
  return v;
}

export function hex32FromScalar(value: bigint | number | string): string {
  const v = assertCanonicalScalar(value);
  return v.toString(16).padStart(64, "0");
}

export function hex32FromBaseField(value: bigint | number | string, label = "coord"): string {
  const v = BigInt(value);
  if (v < 0n || v >= BN254_FP) {
    throw new Error(`${label} is outside canonical BN254 Fp [0, p): ${v.toString()}`);
  }
  return v.toString(16).padStart(64, "0");
}

export function bytes32FromScalar(value: bigint | number | string): Uint8Array {
  const hex = hex32FromScalar(value);
  return hexToBytes(hex);
}

export function scalarFromHex(hex: string): bigint {
  const clean = hex.startsWith("0x") ? hex.slice(2) : hex;
  if (!/^[0-9a-fA-F]{1,64}$/.test(clean)) {
    throw new Error(`Invalid scalar hex: ${hex}`);
  }
  const v = BigInt("0x" + clean);
  return assertCanonicalScalar(v);
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.startsWith("0x") ? hex.slice(2) : hex;
  if (clean.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(clean)) {
    throw new Error(`Invalid hex string of length ${clean.length}`);
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (const b of bytes) {
    out += b.toString(16).padStart(2, "0");
  }
  return out;
}

/** Browser (HTTP & HTTPS) + Node compatible SHA-256 over Uint8Array. */
export async function sha256Bytes(data: Uint8Array): Promise<Uint8Array> {
  const subtle = globalThis.crypto?.subtle;
  if (subtle && typeof subtle.digest === "function") {
    const digest = await subtle.digest(
      "SHA-256",
      data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer
    );
    return new Uint8Array(digest);
  }
  return new Uint8Array(
    hash(Buffer.from(data.buffer, data.byteOffset, data.byteLength))
  );
}

export async function sha256ToFr(data: Uint8Array): Promise<bigint> {
  const digest = await sha256Bytes(data);
  const asBigInt = BigInt("0x" + bytesToHex(digest));
  return asBigInt % BN254_R;
}

/** Canonical Soroban `ScVal::Address` XDR serialization (`addr.to_xdr()` in Rust). */
export function encodeAddressScValXdr(addressStr: string): Uint8Array {
  const scVal = xdr.ScVal.scvAddress(Address.fromString(addressStr).toScAddress());
  return new Uint8Array(scVal.toXDR());
}

export async function addressBinding(addressStr: string): Promise<bigint> {
  return sha256ToFr(encodeAddressScValXdr(addressStr));
}

function concatBytes(...chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((acc, c) => acc + c.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

const textEncoder = new TextEncoder();

export async function computeCreditDomain(
  networkPassphrase: string,
  controllerAddress: string
): Promise<bigint> {
  const prefix = textEncoder.encode(`ZEKCAP:CREDIT:V1:${networkPassphrase}:`);
  const xdrBytes = encodeAddressScValXdr(controllerAddress);
  return sha256ToFr(concatBytes(prefix, xdrBytes));
}

export async function proofDomainFromCreditDomain(
  creditDomain: bigint,
  circuitVersionNum = CIRCUIT_VERSION_V1_NUM
): Promise<bigint> {
  return poseidonHash([TAG_PROOF_DOMAIN, circuitVersionNum, creditDomain]);
}

export async function computeProofDomain(
  circuitVersionNum: bigint,
  networkPassphrase: string,
  controllerAddress: string
): Promise<bigint> {
  const cd = await computeCreditDomain(networkPassphrase, controllerAddress);
  return proofDomainFromCreditDomain(cd, circuitVersionNum);
}

export async function computeEmptyLeaf(): Promise<bigint> {
  return sha256ToFr(textEncoder.encode("ZEKCAP:EMPTY_LEAF_V1"));
}

export async function computeSecretCommitment(subjectSecret: bigint): Promise<bigint> {
  return poseidonHash([TAG_SECRET, assertCanonicalScalar(subjectSecret, "subjectSecret")]);
}

export interface CredentialLeafInput {
  secretCommitment: bigint;
  salt: bigint;
  income: bigint;
  monthlyDebt: bigint;
  assets: bigint;
  allowance: bigint;
  expiryEpoch: bigint;
  /** address_binding of the main wallet, or UNBOUND_OWNER. */
  owner: bigint;
  schemaVersion?: bigint;
}

export async function computeLeaf(input: CredentialLeafInput): Promise<bigint> {
  const left = await poseidonHash([
    TAG_LEAF_1,
    input.secretCommitment,
    input.salt,
    input.income,
    input.monthlyDebt,
  ]);
  const right = await poseidonHash([
    TAG_LEAF_2,
    input.assets,
    input.allowance,
    input.expiryEpoch,
    input.schemaVersion ?? SCHEMA_VERSION,
  ]);
  return poseidonHash([TAG_LEAF_FINAL, left, right, assertCanonicalScalar(input.owner, "owner")]);
}

export async function computeMerkleNode(left: bigint, right: bigint): Promise<bigint> {
  return poseidonHash([left, right]);
}

export async function computeCreditId(subjectSecret: bigint, creditDomain: bigint): Promise<bigint> {
  return poseidonHash([TAG_CREDIT, subjectSecret, creditDomain]);
}

export interface NullifierInput {
  subjectSecret: bigint;
  domain: bigint;
  marketBinding: bigint;
  nonce: bigint;
  borrowerBinding: bigint;
  amount: bigint;
  policyHash: bigint;
  epoch: bigint;
}

export async function computeNullifier(input: NullifierInput): Promise<bigint> {
  const left = await poseidonHash([
    TAG_NULL_1,
    input.subjectSecret,
    input.domain,
    input.marketBinding,
    input.nonce,
  ]);
  const right = await poseidonHash([
    TAG_NULL_2,
    input.borrowerBinding,
    input.amount,
    input.policyHash,
    input.epoch,
  ]);
  return poseidonHash([TAG_NULL_FINAL, left, right]);
}

export interface PolicyTermsInput {
  marketBinding: bigint;
  version: bigint;
  minIncome: bigint;
  maxDtiBps: bigint;
  minAssets: bigint;
  collateralBps: bigint;
  aprBps: bigint;
  durationSeconds: bigint;
  maxPrincipal: bigint;
}

export async function computePolicyHash(terms: PolicyTermsInput): Promise<bigint> {
  const pA = await poseidonHash([
    TAG_POLICY_1,
    terms.marketBinding,
    terms.version,
    terms.minIncome,
  ]);
  const pB = await poseidonHash([
    TAG_POLICY_2,
    terms.maxDtiBps,
    terms.minAssets,
    terms.collateralBps,
    terms.aprBps,
  ]);
  const pC = await poseidonHash([
    TAG_POLICY_3,
    terms.durationSeconds,
    terms.maxPrincipal,
  ]);
  return poseidonHash([TAG_POLICY_FINAL, pA, pB, pC]);
}

export interface SnarkjsProofJson {
  pi_a: [string, string, ...string[]];
  pi_b: [[string, string], [string, string], ...unknown[]];
  pi_c: [string, string, ...string[]];
}

export interface EncodedSorobanProofHex {
  a: string;
  b: string;
  c: string;
}

/**
 * Converts snarkjs Groth16 JSON into Soroban BN254 big-endian hex payloads:
 * - G1 = be32(X) || be32(Y) (64 bytes)
 * - G2 = be32(X[1]) || be32(X[0]) || be32(Y[1]) || be32(Y[0]) (128 bytes, imaginary first)
 */
export function encodeSnarkjsProofToHex(proof: SnarkjsProofJson): EncodedSorobanProofHex {
  return {
    a:
      hex32FromBaseField(proof.pi_a[0], "pi_a[0]") +
      hex32FromBaseField(proof.pi_a[1], "pi_a[1]"),
    b:
      hex32FromBaseField(proof.pi_b[0][1], "pi_b[0][1]") +
      hex32FromBaseField(proof.pi_b[0][0], "pi_b[0][0]") +
      hex32FromBaseField(proof.pi_b[1][1], "pi_b[1][1]") +
      hex32FromBaseField(proof.pi_b[1][0], "pi_b[1][0]"),
    c:
      hex32FromBaseField(proof.pi_c[0], "pi_c[0]") +
      hex32FromBaseField(proof.pi_c[1], "pi_c[1]"),
  };
}

export function encodePublicSignalsArray(signals: readonly (bigint | number | string)[]): string[] {
  if (signals.length !== N_PUBLIC_SIGNALS) {
    throw new Error(`Expected ${N_PUBLIC_SIGNALS} public signals for CreditAuthorizationV1, got ${signals.length}`);
  }
  return signals.map((s, idx) => {
    assertCanonicalScalar(s, `pubSignals[${idx}]`);
    return hex32FromScalar(s);
  });
}

export function epochFromTimestamp(timestampSeconds: bigint): bigint {
  if (timestampSeconds < 0n) {
    throw new Error("Timestamp cannot be negative");
  }
  return timestampSeconds / SECONDS_PER_EPOCH;
}
