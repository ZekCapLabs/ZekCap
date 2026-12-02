import {
  BN254_R,
  CIRCUIT_VERSION_V1_NUM,
  MERKLE_DEPTH,
  SCHEMA_VERSION_V1,
  addressBinding,
  computeCreditId,
  computeEmptyLeaf,
  computeLeaf,
  computeMerkleNode,
  computeNullifier,
  computePolicyHash,
  computeSecretCommitment,
  hex32FromScalar,
  proofDomainFromCreditDomain,
} from "./proof-codec";

export interface LocalBrowserCredential {
  schemaVersion: string;
  subjectSecretHex: string;
  mode: "issuer_imported" | "ephemeral_lab";
  envelope: {
    subjectRef: string;
    issuerAddress: string;
    rootVersion: number;
    rootHex: string;
    saltHex: string;
    schemaVersion: string;
    attributes: {
      income: string;
      monthlyDebt: string;
      assets: string;
      allowance: string;
      expiryEpoch: string;
    };
    merkle: {
      leafIndex: number;
      leafHex: string;
      siblingsHex: string[];
      pathIndices: number[];
    };
    issuedAt: string;
  };
}

const LEGACY_LOCAL_STORAGE_KEY = "zekcap_local_passport_v1";
const SESSION_STORAGE_KEY = "zekcap_session_passport_v1";

export function randomFieldHex32(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  bytes[0] &= 0x1f;
  let val = 0n;
  for (const b of bytes) val = (val << 8n) + BigInt(b);
  val = (val % (BN254_R - 1n)) + 1n;
  return hex32FromScalar(val);
}

export function randomNonceDecimal(): bigint {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let val = 0n;
  for (const b of bytes) val = (val << 8n) + BigInt(b);
  return val + 10_000n;
}

/** Ensures private passport secrets are never left behind in persistent localStorage. */
export function purgeLegacyLocalStorageCredential() {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(LEGACY_LOCAL_STORAGE_KEY);
  } catch {
    // Ignore storage access errors in restricted contexts
  }
}

/**
 * Default posture keeps `subjectSecretHex` strictly in React Context RAM.
 * Only when `persistInSession` is explicitly opted into does it mirror into volatile `sessionStorage`
 * (cleared automatically when the browser tab closes), while purging any legacy `localStorage` entry.
 */
export function saveSessionCredential(
  cred: LocalBrowserCredential | null,
  persistInSession = false
) {
  if (typeof window === "undefined") return;
  purgeLegacyLocalStorageCredential();
  try {
    if (!cred || !persistInSession) {
      window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
      return;
    }
    window.sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(cred));
  } catch {
    // Ignore storage access errors
  }
}

const U64_MAX = (1n << 64n) - 1n;

function assertCanonicalHex32(hex: unknown, label: string, nonZero = false): string {
  if (typeof hex !== "string") {
    throw new Error(`Invalid ${label}: expected 64-char hex string.`);
  }
  const clean = hex.startsWith("0x") ? hex.slice(2).toLowerCase() : hex.toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(clean)) {
    throw new Error(`Invalid ${label}: must be exactly 64 hex characters.`);
  }
  const val = BigInt("0x" + clean);
  if (val >= BN254_R || (nonZero && val === 0n)) {
    throw new Error(`Invalid ${label}: outside canonical BN254 Fr scalar bounds.`);
  }
  return clean;
}

function assertU64Decimal(raw: unknown, label: string, positive = false): string {
  if (typeof raw !== "string" || !/^\d+$/.test(raw)) {
    throw new Error(`Invalid attribute "${label}": expected unsigned integer string.`);
  }
  const v = BigInt(raw);
  if (v > U64_MAX || (positive && v <= 0n)) {
    throw new Error(`Invalid attribute "${label}": out of 64-bit protocol bounds.`);
  }
  return v.toString();
}

/** Validates untrusted JSON/session passport payloads before storing in RAM vault or calling prover. */
export function validateBrowserCredential(raw: unknown): LocalBrowserCredential {
  if (!raw || typeof raw !== "object") {
    throw new Error("Invalid ZekCap credential JSON: expected object.");
  }
  const obj = raw as Partial<LocalBrowserCredential>;
  const subjectSecretHex = assertCanonicalHex32(obj.subjectSecretHex, "subjectSecretHex", true);
  const env = obj.envelope;
  if (!env || typeof env !== "object") {
    throw new Error("Invalid ZekCap credential JSON: missing envelope.");
  }
  const attrs = env.attributes;
  if (!attrs || typeof attrs !== "object") {
    throw new Error("Invalid ZekCap credential JSON: missing attributes.");
  }
  const merkle = env.merkle;
  if (
    !merkle ||
    !Array.isArray(merkle.siblingsHex) ||
    merkle.siblingsHex.length !== MERKLE_DEPTH ||
    !Array.isArray(merkle.pathIndices) ||
    merkle.pathIndices.length !== MERKLE_DEPTH
  ) {
    throw new Error(
      `Invalid ZekCap credential JSON: expected depth-${MERKLE_DEPTH} siblingsHex and pathIndices.`
    );
  }

  const envRec = env as unknown as Record<string, unknown>;
  const rootHex = assertCanonicalHex32(env.rootHex, "envelope.rootHex", true);
  const saltHex = assertCanonicalHex32(env.saltHex, "envelope.saltHex", false);
  const leafHex = assertCanonicalHex32(
    merkle.leafHex ?? envRec.leafHex,
    "envelope.leafHex",
    true
  );
  const rawLeafIndex = merkle.leafIndex ?? envRec.leafIndex;
  const siblingsHex = merkle.siblingsHex.map((s, i) =>
    assertCanonicalHex32(s, `envelope.merkle.siblingsHex[${i}]`, false)
  );
  const pathIndices = merkle.pathIndices.map((idx, i) => {
    if (idx !== 0 && idx !== 1) {
      throw new Error(`Invalid envelope.merkle.pathIndices[${i}]: expected 0 or 1.`);
    }
    return idx;
  });

  const income = assertU64Decimal(attrs.income, "income", true);
  const monthlyDebt = assertU64Decimal(attrs.monthlyDebt, "monthlyDebt", false);
  const assets = assertU64Decimal(attrs.assets, "assets", false);
  const allowance = assertU64Decimal(attrs.allowance, "allowance", false);
  const expiryEpoch = assertU64Decimal(attrs.expiryEpoch, "expiryEpoch", false);
  const schemaVer = String(env.schemaVersion ?? "1");
  if (schemaVer !== "1") {
    throw new Error(`Unsupported credential schemaVersion: ${schemaVer}`);
  }

  return {
    schemaVersion: "1",
    subjectSecretHex,
    mode: env.issuerAddress === "LOCAL_EPHEMERAL_LAB" ? "ephemeral_lab" : "issuer_imported",
    envelope: {
      subjectRef: typeof env.subjectRef === "string" ? env.subjectRef : "imported-borrower",
      issuerAddress: typeof env.issuerAddress === "string" ? env.issuerAddress : "UNKNOWN",
      rootVersion: Number.isFinite(Number(env.rootVersion)) ? Number(env.rootVersion) : 0,
      rootHex,
      saltHex,
      schemaVersion: schemaVer,
      attributes: {
        income,
        monthlyDebt,
        assets,
        allowance,
        expiryEpoch,
      },
      merkle: {
        leafIndex: Number.isInteger(rawLeafIndex) ? Number(rawLeafIndex) : 0,
        leafHex,
        siblingsHex,
        pathIndices,
      },
      issuedAt: typeof env.issuedAt === "string" ? env.issuedAt : "",
    },
  };
}

export function loadSessionCredential(): LocalBrowserCredential | null {
  if (typeof window === "undefined") return null;
  purgeLegacyLocalStorageCredential();
  try {
    const raw = window.sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    return validateBrowserCredential(JSON.parse(raw));
  } catch {
    return null;
  }
}

export async function createBrowserCommitmentRequest(subjectRef: string) {
  const subjectSecretHex = randomFieldHex32();
  const secretCommitment = await computeSecretCommitment(BigInt("0x" + subjectSecretHex));
  return {
    subjectSecretHex,
    issuerRequest: {
      subjectRef,
      secretCommitmentHex: hex32FromScalar(secretCommitment),
    },
  };
}

/**
 * Builds an isolated client-only ephemeral single-leaf depth-16 Poseidon credential
 * strictly for off-chain / verifier proof lab testing. Not valid against an on-chain Issuer root.
 */
export async function createEphemeralLabCredential(params: {
  subjectRef?: string;
  income: string;
  monthlyDebt: string;
  assets: string;
  allowance: string;
  expiryEpoch: string;
}): Promise<LocalBrowserCredential> {
  const subjectSecretHex = randomFieldHex32();
  const saltHex = randomFieldHex32();
  const secretCommitment = await computeSecretCommitment(BigInt("0x" + subjectSecretHex));

  const leaf = await computeLeaf({
    secretCommitment,
    salt: BigInt("0x" + saltHex),
    income: BigInt(params.income),
    monthlyDebt: BigInt(params.monthlyDebt),
    assets: BigInt(params.assets),
    allowance: BigInt(params.allowance),
    expiryEpoch: BigInt(params.expiryEpoch),
    schemaVersion: SCHEMA_VERSION_V1,
  });

  // Compute canonical depth-16 single-leaf tree at index 0
  const emptyLeaf = await computeEmptyLeaf();
  let curZero = emptyLeaf;
  const zeroHashes: bigint[] = [curZero];
  for (let i = 0; i < MERKLE_DEPTH; i++) {
    curZero = await computeMerkleNode(curZero, curZero);
    zeroHashes.push(curZero);
  }

  let curHash = leaf;
  const siblingsHex: string[] = [];
  const pathIndices: number[] = [];
  for (let level = 0; level < MERKLE_DEPTH; level++) {
    siblingsHex.push(hex32FromScalar(zeroHashes[level]));
    pathIndices.push(0);
    curHash = await computeMerkleNode(curHash, zeroHashes[level]);
  }

  return {
    schemaVersion: "1",
    subjectSecretHex,
    mode: "ephemeral_lab",
    envelope: {
      subjectRef: params.subjectRef || "browser-lab-subject",
      issuerAddress: "LOCAL_EPHEMERAL_LAB",
      rootVersion: 0,
      rootHex: hex32FromScalar(curHash),
      saltHex,
      schemaVersion: "1",
      attributes: {
        income: params.income,
        monthlyDebt: params.monthlyDebt,
        assets: params.assets,
        allowance: params.allowance,
        expiryEpoch: params.expiryEpoch,
      },
      merkle: {
        leafIndex: 0,
        leafHex: hex32FromScalar(leaf),
        siblingsHex,
        pathIndices,
      },
      issuedAt: new Date().toISOString(),
    },
  };
}

export async function deriveCreditIdHex(
  cred: LocalBrowserCredential,
  creditDomainHex: string
): Promise<string> {
  const cid = await computeCreditId(
    BigInt("0x" + cred.subjectSecretHex),
    BigInt("0x" + creditDomainHex)
  );
  return hex32FromScalar(cid);
}

export async function buildBrowserWitnessInput(params: {
  cred: LocalBrowserCredential;
  creditDomainHex: string;
  borrowerAddress: string;
  policy: {
    marketAddress: string;
    version: number | bigint;
    minIncome: bigint;
    maxDtiBps: number | bigint;
    minAssets: bigint;
    collateralBps: number | bigint;
    aprBps: number | bigint;
    durationSeconds: bigint;
    maxPrincipal: bigint;
  };
  amount: bigint;
  nonce: bigint;
  epoch: bigint;
}): Promise<Record<string, string | string[] | number[]>> {
  const { cred, creditDomainHex, borrowerAddress, policy, amount, nonce, epoch } = params;
  const env = cred.envelope;
  const creditDomain = BigInt("0x" + creditDomainHex);
  const marketBinding = await addressBinding(policy.marketAddress);
  const borrowerBinding = await addressBinding(borrowerAddress);
  const proofDomain = await proofDomainFromCreditDomain(creditDomain, CIRCUIT_VERSION_V1_NUM);
  const subjectSecret = BigInt("0x" + cred.subjectSecretHex);

  const policyHash = await computePolicyHash({
    marketBinding,
    version: BigInt(policy.version),
    minIncome: policy.minIncome,
    maxDtiBps: BigInt(policy.maxDtiBps),
    minAssets: policy.minAssets,
    collateralBps: BigInt(policy.collateralBps),
    aprBps: BigInt(policy.aprBps),
    durationSeconds: policy.durationSeconds,
    maxPrincipal: policy.maxPrincipal,
  });

  const creditId = await computeCreditId(subjectSecret, creditDomain);
  const nullifier = await computeNullifier({
    subjectSecret,
    domain: proofDomain,
    marketBinding,
    nonce,
    borrowerBinding,
    amount,
    policyHash,
    epoch,
  });

  return {
    root: BigInt("0x" + env.rootHex).toString(),
    credit_id: creditId.toString(),
    allowance: env.attributes.allowance,
    policy_hash: policyHash.toString(),
    amount: amount.toString(),
    market_binding: marketBinding.toString(),
    borrower_binding: borrowerBinding.toString(),
    nonce: nonce.toString(),
    nullifier: nullifier.toString(),
    epoch: epoch.toString(),
    domain: proofDomain.toString(),
    subject_secret: subjectSecret.toString(),
    salt: BigInt("0x" + env.saltHex).toString(),
    income: env.attributes.income,
    monthly_debt: env.attributes.monthlyDebt,
    assets: env.attributes.assets,
    allowance_witness: env.attributes.allowance,
    expiry_epoch: env.attributes.expiryEpoch,
    schema_version: env.schemaVersion,
    merkle_siblings: env.merkle.siblingsHex.map((s) => BigInt("0x" + s).toString()),
    merkle_path_indices: env.merkle.pathIndices,
    credit_domain: creditDomain.toString(),
    policy_version: BigInt(policy.version).toString(),
    min_income: policy.minIncome.toString(),
    max_dti_bps: BigInt(policy.maxDtiBps).toString(),
    min_assets: policy.minAssets.toString(),
    collateral_bps: BigInt(policy.collateralBps).toString(),
    apr_bps: BigInt(policy.aprBps).toString(),
    duration_seconds: policy.durationSeconds.toString(),
    max_principal: policy.maxPrincipal.toString(),
  };
}
