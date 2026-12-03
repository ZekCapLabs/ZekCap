/**
 * Schema 3 passports for V3 markets (spec 6). Held in memory, and in sessionStorage only when the
 * user opts in. Validation recomputes the leaf and the Merkle root locally, so a tampered file is
 * caught before any proof is attempted. Nothing here is sent to a server.
 */
import { useSyncExternalStore } from "react";
import type { LocalBorrowerCredential } from "../../../apps/issuer/src/roster";
import {
  BN254_R,
  MERKLE_DEPTH,
  UNBOUND_OWNER,
  computeCreditId,
  computeMerkleNode,
  computeSecretCommitment,
  hex32FromScalar,
} from "./proof-codec";
import { computeLeafV3, screenV3, type PassportV3Attributes, type TierTermsV3 } from "../../../sdk/credentials/v3";

export type PassportV3 = LocalBorrowerCredential;

const SESSION_KEY = "zekcap_session_passport_v3";
let current: PassportV3 | null = null;
const listeners = new Set<() => void>();
let loaded = false;

function emit() {
  for (const l of listeners) l();
}

function loadOnce() {
  if (loaded || typeof window === "undefined") return;
  loaded = true;
  try {
    const raw = window.sessionStorage.getItem(SESSION_KEY);
    if (raw) current = JSON.parse(raw) as PassportV3;
  } catch {
    current = null;
  }
}

export function setPassportV3(p: PassportV3 | null, persistSession = false) {
  current = p;
  if (typeof window !== "undefined") {
    try {
      if (p && persistSession) window.sessionStorage.setItem(SESSION_KEY, JSON.stringify(p));
      else window.sessionStorage.removeItem(SESSION_KEY);
    } catch {
      /* storage blocked: memory only */
    }
  }
  emit();
}

export function usePassportV3(): PassportV3 | null {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => {
      loadOnce();
      return current;
    },
    () => null
  );
}

const HEX32 = /^[0-9a-f]{64}$/;
const DEC = /^\d+$/;

function hex(v: unknown, label: string): string {
  if (typeof v !== "string" || !HEX32.test(v.toLowerCase())) throw new Error(`Invalid ${label}`);
  if (BigInt("0x" + v) >= BN254_R) throw new Error(`${label} is not a field element`);
  return v.toLowerCase();
}

function dec(v: unknown, label: string, bits = 64): string {
  if (typeof v !== "string" || !DEC.test(v)) throw new Error(`Invalid ${label}`);
  if (BigInt(v) >= 1n << BigInt(bits)) throw new Error(`${label} is out of range`);
  return v;
}

export function attributesV3(p: PassportV3): PassportV3Attributes {
  const a = p.envelope.attributes;
  return {
    income: BigInt(a.income),
    monthlyDebt: BigInt(a.monthlyDebt),
    liquidAssets: BigInt(a.liquidAssets ?? a.assets),
    totalAssets: BigInt(a.totalAssets!),
    liabilities: BigInt(a.liabilities!),
    allowance: BigInt(a.allowance),
    relationshipStartEpoch: BigInt(a.relationshipStartEpoch!),
    issuanceEpoch: BigInt(a.issuanceEpoch!),
    expiryEpoch: BigInt(a.expiryEpoch),
    riskFlags: BigInt(a.riskFlags!),
  };
}

/** Parses and checks an imported passport. Throws a message fit for the user. */
export async function validatePassportV3(raw: unknown): Promise<PassportV3> {
  if (!raw || typeof raw !== "object") throw new Error("Not a passport file");
  const o = raw as Record<string, unknown>;
  const env = o.envelope as Record<string, unknown> | undefined;
  if (!env) throw new Error("Missing envelope. Import the file that holds both the envelope and your secret.");
  if (String(env.schemaVersion) !== "3") {
    throw new Error(
      `This is a schema ${String(env.schemaVersion ?? "1")} passport. V3 loans need a schema 3 passport with assets, liabilities and relationship dates.`
    );
  }
  const secret = hex(o.subjectSecretHex, "subjectSecretHex");
  if (BigInt("0x" + secret) === 0n) throw new Error("Empty secret");
  const a = (env.attributes ?? {}) as Record<string, unknown>;
  const attributes = {
    income: dec(a.income, "income"),
    monthlyDebt: dec(a.monthlyDebt, "monthlyDebt"),
    assets: dec(a.assets, "assets"),
    allowance: dec(a.allowance, "allowance"),
    expiryEpoch: dec(a.expiryEpoch, "expiryEpoch", 32),
    liquidAssets: dec(a.liquidAssets ?? a.assets, "liquidAssets"),
    totalAssets: dec(a.totalAssets, "totalAssets"),
    liabilities: dec(a.liabilities, "liabilities"),
    relationshipStartEpoch: dec(a.relationshipStartEpoch, "relationshipStartEpoch", 32),
    issuanceEpoch: dec(a.issuanceEpoch, "issuanceEpoch", 32),
    riskFlags: dec(a.riskFlags, "riskFlags", 8),
  };
  const merkle = env.merkle as { siblingsHex?: unknown[]; pathIndices?: unknown[] } | undefined;
  if (!merkle || merkle.siblingsHex?.length !== MERKLE_DEPTH || merkle.pathIndices?.length !== MERKLE_DEPTH) {
    throw new Error(`Expected a depth ${MERKLE_DEPTH} Merkle path`);
  }
  const siblings = merkle.siblingsHex.map((s, i) => hex(s, `sibling ${i}`));
  const path = merkle.pathIndices.map((b) => {
    if (b !== 0 && b !== 1) throw new Error("Invalid path bit");
    return b as 0 | 1;
  });
  const owner = (env.owner ?? {}) as { address?: unknown; bindingHex?: unknown };
  const ownerHex = hex(owner.bindingHex ?? "0".repeat(64), "owner binding");
  const ownerAddress = typeof owner.address === "string" && /^[GC][A-Z2-7]{55}$/.test(owner.address) ? owner.address : null;
  if (BigInt("0x" + ownerHex) !== UNBOUND_OWNER && !ownerAddress) throw new Error("A bound passport must name its owner");
  const saltHex = hex(env.saltHex, "salt");
  const rootHex = hex(env.rootHex, "root");

  const commitment = await computeSecretCommitment(BigInt("0x" + secret));
  const p: PassportV3 = {
    schema: "zekcap.local-credential.v1",
    sensitiveWarning: "DO NOT UPLOAD OR COMMIT THIS FILE. Contains borrower subject_secret.",
    subjectSecretHex: secret,
    envelope: {
      ...(env as unknown as PassportV3["envelope"]),
      schemaVersion: "3",
      owner: { address: ownerAddress, bindingHex: ownerHex },
      attributes,
      merkle: { siblingsHex: siblings, pathIndices: path },
      saltHex,
      rootHex,
      secretCommitmentHex: hex32FromScalar(commitment),
    },
  };
  let node = await computeLeafV3({
    ...attributesV3(p),
    secretCommitment: commitment,
    salt: BigInt("0x" + saltHex),
    owner: BigInt("0x" + ownerHex),
  });
  for (let i = 0; i < MERKLE_DEPTH; i++) {
    const s = BigInt("0x" + siblings[i]);
    node = path[i] === 0 ? await computeMerkleNode(node, s) : await computeMerkleNode(s, node);
  }
  if (hex32FromScalar(node) !== rootHex) {
    throw new Error("The secret, attributes and Merkle path do not hash to the passport root. The file is damaged or edited.");
  }
  return p;
}

export async function creditIdHexV3(p: PassportV3, creditDomainHex: string): Promise<string> {
  return hex32FromScalar(await computeCreditId(BigInt("0x" + p.subjectSecretHex), BigInt("0x" + creditDomainHex)));
}

/** Local pass or fail of a tier screen. Private values never leave the browser. */
export function screenTier(
  p: PassportV3,
  terms: TierTermsV3,
  req: { requestUsd: bigint; priorRiskUsd: bigint; duration: bigint; epoch: bigint }
): string[] {
  return screenV3(attributesV3(p), terms, req);
}

export const SCREEN_LABELS: Record<string, string> = {
  income: "Income below the tier minimum",
  dti: "Debt to income above the tier cap",
  liquid_assets: "Liquid assets below the tier minimum",
  net_assets: "Net assets below the tier minimum",
  relationship_start: "Relationship start is after the issuance date",
  issuance: "Passport issued after today (UTC)",
  expired: "Passport expired",
  relationship_age: "Relationship with the issuer too recent for this tier",
  risk_flags: "Missing required verification flags",
  allowance: "Passport credit limit reached",
  risk_ratio: "Total credit too high for liquid assets",
  duration: "Term outside the tier window",
  ability_to_repay: "Income after debt too low for this loan and term",
};
