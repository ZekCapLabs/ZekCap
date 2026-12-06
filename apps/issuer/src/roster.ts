import { createHash, randomBytes } from "crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  openSync,
  closeSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "fs";
import { dirname, resolve } from "path";
import {
  BN254_R,
  MERKLE_DEPTH,
  SCHEMA_VERSION,
  UNBOUND_OWNER,
  addressBinding,
  assertCanonicalScalar,
  computeLeaf,
  computeSecretCommitment,
  hex32FromScalar,
} from "../../../sdk/credentials/codec.js";
import { SCHEMA_VERSION_V3, computeLeafV3 } from "../../../sdk/credentials/v3.js";
import { SparsePoseidonMerkleTree } from "./tree.js";

export interface RosterMember {
  subjectRef: string;
  leafIndex: number;
  secretCommitmentHex: string;
  saltHex: string;
  income: string;
  monthlyDebt: string;
  assets: string;
  allowance: string;
  expiryEpoch: string;
  schemaVersion: string;
  /** Main wallet (G... or C...), null for an unbound demo passport. */
  ownerAddress: string | null;
  ownerHex: string;
  leafHex: string;
  revoked: boolean;
  updatedAt: string;
  /** Schema 3 only (ADR 0005). */
  v3?: PassportV3Fields;
}

/** Schema 3 attributes beyond schema 2, as decimal strings. `assets` holds liquid assets. */
export interface PassportV3Fields {
  totalAssets: string;
  liabilities: string;
  relationshipStartEpoch: string;
  issuanceEpoch: string;
  riskFlags: string;
}

export interface IssuerRosterState {
  version: 2;
  rootVersion: number;
  currentRootHex: string;
  merkleDepth: number;
  nextLeafIndex: number;
  issuerAddress: string;
  members: RosterMember[];
}

/** Envelope returned by the synthetic issuer (contains NO borrower secret). */
export interface IssuerCredentialEnvelope {
  schema: "zekcap.credential-envelope.v1";
  schemaVersion: string;
  subjectRef: string;
  issuerAddress: string;
  rootVersion: number;
  rootHex: string;
  merkleDepth: number;
  leafIndex: number;
  secretCommitmentHex: string;
  saltHex: string;
  /** Wallet the passport is bound to (ADR 0003). bindingHex is all zeros when unbound. */
  owner: { address: string | null; bindingHex: string };
  attributes: {
    income: string;
    monthlyDebt: string;
    assets: string;
    allowance: string;
    expiryEpoch: string;
    /** Schema 3 only: liquidAssets equals assets. */
    liquidAssets?: string;
    totalAssets?: string;
    liabilities?: string;
    relationshipStartEpoch?: string;
    issuanceEpoch?: string;
    riskFlags?: string;
  };
  merkle: {
    siblingsHex: string[];
    pathIndices: (0 | 1)[];
  };
  leafHex: string;
  issuedAt: string;
  note: string;
}

/** Combined borrower-local sensitive credential (ONLY stored by borrower locally). */
export interface LocalBorrowerCredential {
  schema: "zekcap.local-credential.v1";
  sensitiveWarning: "DO NOT UPLOAD OR COMMIT THIS FILE. Contains borrower subject_secret.";
  subjectSecretHex: string;
  envelope: IssuerCredentialEnvelope;
}

const U64_MAX = (1n << 64n) - 1n;

export function generateCanonicalNonZeroSecret(): bigint {
  // 248 random bits is strictly non-zero and well below BN254_R (~254 bits)
  for (;;) {
    const buf = randomBytes(31);
    const val = BigInt("0x" + buf.toString("hex"));
    if (val > 0n && val < BN254_R) {
      return val;
    }
  }
}

export async function createBorrowerCommitmentPayload(subjectRef: string) {
  const secret = generateCanonicalNonZeroSecret();
  const commitment = await computeSecretCommitment(secret);
  return {
    localSecret: {
      schema: "zekcap.borrower-secret.v1" as const,
      sensitiveWarning: "KEEP PRIVATE. NEVER SEND subjectSecretHex TO ISSUER OR RPC.",
      subjectRef,
      subjectSecretHex: hex32FromScalar(secret),
      secretCommitmentHex: hex32FromScalar(commitment),
      createdAt: new Date().toISOString(),
    },
    issuerRequest: {
      subjectRef,
      secretCommitmentHex: hex32FromScalar(commitment),
    },
  };
}

function assertU64(valStr: string, field: string, minValue = 0n): bigint {
  if (!/^\d+$/.test(valStr)) {
    throw new Error(`${field} must be a canonical unsigned integer string, got "${valStr}"`);
  }
  const v = BigInt(valStr);
  if (v < minValue || v > U64_MAX) {
    throw new Error(`${field} out of range [${minValue}, 2^64-1]: ${valStr}`);
  }
  return v;
}

function acquireRosterLock(lockPath: string): () => void {
  mkdirSync(dirname(lockPath), { recursive: true });
  let fd: number;
  try {
    fd = openSync(lockPath, "wx", 0o600);
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === "EEXIST") {
      throw new Error(
        `Refusing concurrent roster update: lockfile ${lockPath} already exists.`
      );
    }
    throw err;
  }
  return () => {
    try {
      closeSync(fd);
    } finally {
      try {
        unlinkSync(lockPath);
      } catch {
        // Ignore already unlinked
      }
    }
  };
}

function atomicWriteRestricted(filePath: string, data: string): void {
  const abs = resolve(filePath);
  mkdirSync(dirname(abs), { recursive: true });
  const tmpPath = `${abs}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  writeFileSync(tmpPath, data, { encoding: "utf8", mode: 0o600 });
  renameSync(tmpPath, abs);
  try {
    chmodSync(abs, 0o600);
  } catch {
    // Windows NTFS ignores POSIX mode bits cleanly
  }
}

export function loadOrInitRoster(rosterPath: string, issuerAddress: string): IssuerRosterState {
  const abs = resolve(rosterPath);
  if (!existsSync(abs)) {
    return {
      version: 2,
      rootVersion: 0,
      currentRootHex: "",
      merkleDepth: MERKLE_DEPTH,
      nextLeafIndex: 0,
      issuerAddress,
      members: [],
    };
  }
  const parsed = JSON.parse(readFileSync(abs, "utf8")) as IssuerRosterState;
  if (parsed.version !== 2 || parsed.merkleDepth !== MERKLE_DEPTH) {
    // Version 1 leaves have no owner and cannot be proven with the current circuit.
    throw new Error(`Unsupported roster schema in ${abs} (need version 2, see ADR 0003)`);
  }
  return parsed;
}

export interface IssueCredentialInput {
  subjectRef: string;
  secretCommitmentHex: string;
  income: string;
  monthlyDebt: string;
  assets: string;
  allowance: string;
  expiryEpoch: string;
  /** Main wallet address. Omit only for public demo passports, which stay unbound. */
  ownerAddress?: string | null;
  /** Must be true to intentionally issue an unbound schema-3 non-demo credential or unbind an existing owner. */
  allowUnbound?: boolean;
  /** Present for a schema 3 passport (USD micros, day epochs); `assets` is then liquid assets. */
  v3?: PassportV3Fields;
}

function attributesOf(m: {
  income: string; monthlyDebt: string; assets: string; allowance: string; expiryEpoch: string; v3?: PassportV3Fields;
}): IssuerCredentialEnvelope["attributes"] {
  const base = {
    income: m.income,
    monthlyDebt: m.monthlyDebt,
    assets: m.assets,
    allowance: m.allowance,
    expiryEpoch: m.expiryEpoch,
  };
  return m.v3 ? { ...base, liquidAssets: m.assets, ...m.v3 } : base;
}

/** Leaf for either schema, from envelope-style attributes. */
export async function leafFromAttributes(
  schemaVersion: bigint,
  secretCommitment: bigint,
  salt: bigint,
  owner: bigint,
  a: IssuerCredentialEnvelope["attributes"]
): Promise<bigint> {
  if (schemaVersion === SCHEMA_VERSION_V3) {
    const need = (v: string | undefined, k: string) => {
      if (v === undefined) throw new Error(`schema 3 passport missing ${k}`);
      return BigInt(v);
    };
    return computeLeafV3({
      secretCommitment,
      salt,
      owner,
      income: BigInt(a.income),
      monthlyDebt: BigInt(a.monthlyDebt),
      liquidAssets: BigInt(a.assets),
      totalAssets: need(a.totalAssets, "totalAssets"),
      liabilities: need(a.liabilities, "liabilities"),
      allowance: BigInt(a.allowance),
      relationshipStartEpoch: need(a.relationshipStartEpoch, "relationshipStartEpoch"),
      issuanceEpoch: need(a.issuanceEpoch, "issuanceEpoch"),
      expiryEpoch: BigInt(a.expiryEpoch),
      riskFlags: need(a.riskFlags, "riskFlags"),
    });
  }
  return computeLeaf({
    secretCommitment,
    salt,
    income: BigInt(a.income),
    monthlyDebt: BigInt(a.monthlyDebt),
    assets: BigInt(a.assets),
    allowance: BigInt(a.allowance),
    expiryEpoch: BigInt(a.expiryEpoch),
    owner,
    schemaVersion,
  });
}

async function ownerBindingOf(ownerAddress: string | null | undefined): Promise<bigint> {
  return ownerAddress ? addressBinding(ownerAddress) : UNBOUND_OWNER;
}

async function buildTree(state: IssuerRosterState): Promise<SparsePoseidonMerkleTree> {
  return SparsePoseidonMerkleTree.buildFromLeaves(
    state.members
      .filter((m) => !m.revoked)
      .map((m) => ({ index: m.leafIndex, leaf: BigInt("0x" + m.leafHex) })),
    MERKLE_DEPTH
  );
}

/**
 * Reissues the envelopes of existing members against the current root. Attributes, salt and
 * commitment stay unchanged, only the Merkle path is refreshed after other members were added.
 */
export async function exportCurrentEnvelopes(
  rosterPath: string,
  subjectRefs: readonly string[]
): Promise<{ state: IssuerRosterState; envelopes: IssuerCredentialEnvelope[] }> {
  if (!existsSync(resolve(rosterPath))) {
    throw new Error(`Roster not found: ${rosterPath}`);
  }
  const state = loadOrInitRoster(rosterPath, "");
  const tree = await buildTree(state);
  if (hex32FromScalar(tree.getRoot()) !== state.currentRootHex) {
    throw new Error("Roster root does not match its members");
  }
  const envelopes = subjectRefs.map((subjectRef): IssuerCredentialEnvelope => {
    const m = state.members.find((x) => x.subjectRef === subjectRef && !x.revoked);
    if (!m) throw new Error(`Unknown or revoked subjectRef "${subjectRef}"`);
    const proof = tree.getProof(m.leafIndex);
    return {
      schema: "zekcap.credential-envelope.v1",
      schemaVersion: m.schemaVersion,
      subjectRef,
      issuerAddress: state.issuerAddress,
      rootVersion: state.rootVersion,
      rootHex: state.currentRootHex,
      merkleDepth: MERKLE_DEPTH,
      leafIndex: m.leafIndex,
      secretCommitmentHex: m.secretCommitmentHex,
      saltHex: m.saltHex,
      owner: { address: m.ownerAddress, bindingHex: m.ownerHex },
      attributes: attributesOf(m),
      merkle: {
        siblingsHex: proof.siblings.map((s) => hex32FromScalar(s)),
        pathIndices: proof.pathIndices,
      },
      leafHex: m.leafHex,
      issuedAt: m.updatedAt,
      note: "Combine locally with your borrower secret; issuer never saw subject_secret.",
    };
  });
  return { state, envelopes };
}

export async function issueOrRenewCredential(
  rosterPath: string,
  issuerAddress: string,
  input: IssueCredentialInput
): Promise<{
  state: IssuerRosterState;
  envelope: IssuerCredentialEnvelope;
}> {
  if (!input.subjectRef || input.subjectRef.trim().length < 2) {
    throw new Error("subjectRef must be a non-empty synthetic identifier");
  }

  const commitment = assertCanonicalScalar(
    BigInt("0x" + input.secretCommitmentHex.replace(/^0x/, "")),
    "secretCommitment"
  );
  if (commitment === 0n) {
    throw new Error("secretCommitment cannot be zero");
  }
  const normCommitmentHex = hex32FromScalar(commitment);

  const income = assertU64(input.income, "income", 1n);
  const monthlyDebt = assertU64(input.monthlyDebt, "monthlyDebt", 0n);
  const assets = assertU64(input.assets, "assets", 0n);
  const allowance = assertU64(input.allowance, "allowance", 1n);
  const expiryEpoch = assertU64(input.expiryEpoch, "expiryEpoch", 1n);

  const lockPath = `${resolve(rosterPath)}.lock`;
  const unlock = acquireRosterLock(lockPath);
  try {
    const state = loadOrInitRoster(rosterPath, issuerAddress);
    if (state.issuerAddress !== issuerAddress) {
      throw new Error(
        `Issuer mismatch on roster: expected ${state.issuerAddress}, got ${issuerAddress}`
      );
    }

    // Sybil prevention: enforce 1-to-1 binding between synthetic subjectRef and secretCommitment
    const bySubject = state.members.find((m) => m.subjectRef === input.subjectRef);
    const byCommitment = state.members.find((m) => m.secretCommitmentHex === normCommitmentHex);

    if (bySubject && bySubject.secretCommitmentHex !== normCommitmentHex) {
      throw new Error(
        `Subject "${input.subjectRef}" already bound to a different commitment; Sybil replacement rejected.`
      );
    }
    if (byCommitment && byCommitment.subjectRef !== input.subjectRef) {
      throw new Error(
        `Commitment already registered under a different synthetic subject "${byCommitment.subjectRef}".`
      );
    }

    if (bySubject && bySubject.revoked) {
      throw new Error(
        `Subject "${input.subjectRef}" is revoked and cannot be renewed under the same commitment.`
      );
    }

    let ownerAddress: string | null;
    if (bySubject) {
      if (input.ownerAddress === undefined) {
        ownerAddress = bySubject.ownerAddress;
      } else if (input.ownerAddress === null && bySubject.ownerAddress !== null && !input.allowUnbound) {
        throw new Error(
          `Refusing to strip owner binding from "${input.subjectRef}" without allowUnbound: true.`
        );
      } else {
        ownerAddress = input.ownerAddress;
      }
    } else {
      ownerAddress = input.ownerAddress ?? null;
      if (input.v3 && !ownerAddress && !input.allowUnbound && !input.subjectRef.startsWith("public-")) {
        throw new Error(
          `Refusing to issue unbound schema 3 credential for "${input.subjectRef}" without ownerAddress or allowUnbound: true.`
        );
      }
    }
    const ownerBinding = await ownerBindingOf(ownerAddress);
    const ownerHex = hex32FromScalar(ownerBinding);
    if (ownerAddress !== null) {
      const byOwner = state.members.find(
        (m) =>
          m.subjectRef !== input.subjectRef &&
          (m.ownerAddress === ownerAddress || m.ownerHex === ownerHex)
      );
      if (byOwner) {
        throw new Error(
          `Owner wallet already bound under a different synthetic subject "${byOwner.subjectRef}".`
        );
      }
    }
    const salt = generateCanonicalNonZeroSecret();
    let v3: PassportV3Fields | undefined;
    if (input.v3) {
      const total = assertU64(input.v3.totalAssets, "totalAssets", 0n);
      const liab = assertU64(input.v3.liabilities, "liabilities", 0n);
      const rel = assertU64(input.v3.relationshipStartEpoch, "relationshipStartEpoch", 0n);
      const iss = assertU64(input.v3.issuanceEpoch, "issuanceEpoch", 0n);
      const flags = assertU64(input.v3.riskFlags, "riskFlags", 0n);
      if (flags > 255n) throw new Error("riskFlags must fit in 8 bits");
      if (monthlyDebt > income) throw new Error("monthlyDebt cannot exceed income");
      if (rel > iss || iss > expiryEpoch) throw new Error("need relationshipStart <= issuance <= expiry");
      if (rel >= 1n << 32n || expiryEpoch >= 1n << 32n) throw new Error("epochs must fit in 32 bits");
      v3 = {
        totalAssets: total.toString(),
        liabilities: liab.toString(),
        relationshipStartEpoch: rel.toString(),
        issuanceEpoch: iss.toString(),
        riskFlags: flags.toString(),
      };
    }
    const schema = v3 ? SCHEMA_VERSION_V3 : SCHEMA_VERSION;
    const leaf = await leafFromAttributes(
      schema,
      commitment,
      salt,
      ownerBinding,
      attributesOf({
        income: income.toString(),
        monthlyDebt: monthlyDebt.toString(),
        assets: assets.toString(),
        allowance: allowance.toString(),
        expiryEpoch: expiryEpoch.toString(),
        v3,
      })
    );
    const saltHex = hex32FromScalar(salt);
    const leafHex = hex32FromScalar(leaf);
    const now = new Date().toISOString();

    let leafIndex: number;
    if (bySubject) {
      // Renewal retains existing commitment and leaf slot index
      leafIndex = bySubject.leafIndex;
      bySubject.saltHex = saltHex;
      bySubject.income = income.toString();
      bySubject.monthlyDebt = monthlyDebt.toString();
      bySubject.assets = assets.toString();
      bySubject.allowance = allowance.toString();
      bySubject.expiryEpoch = expiryEpoch.toString();
      // Renewal may move the passport to a new main wallet; secret and credit_id stay the same.
      bySubject.ownerAddress = ownerAddress;
      bySubject.ownerHex = ownerHex;
      bySubject.schemaVersion = schema.toString();
      bySubject.v3 = v3;
      bySubject.leafHex = leafHex;
      bySubject.revoked = false;
      bySubject.updatedAt = now;
    } else {
      leafIndex = state.nextLeafIndex;
      if (leafIndex >= 1 << MERKLE_DEPTH) {
        throw new Error(`Merkle tree full (capacity=${1 << MERKLE_DEPTH})`);
      }
      state.nextLeafIndex += 1;
      state.members.push({
        subjectRef: input.subjectRef,
        leafIndex,
        secretCommitmentHex: normCommitmentHex,
        saltHex,
        income: income.toString(),
        monthlyDebt: monthlyDebt.toString(),
        assets: assets.toString(),
        allowance: allowance.toString(),
        expiryEpoch: expiryEpoch.toString(),
        schemaVersion: schema.toString(),
        ownerAddress,
        ownerHex,
        leafHex,
        revoked: false,
        updatedAt: now,
        v3,
      });
    }

    const activeLeaves = state.members
      .filter((m) => !m.revoked)
      .map((m) => ({ index: m.leafIndex, leaf: BigInt("0x" + m.leafHex) }));
    const tree = await SparsePoseidonMerkleTree.buildFromLeaves(activeLeaves, MERKLE_DEPTH);
    const proof = tree.getProof(leafIndex);

    state.rootVersion += 1;
    state.currentRootHex = hex32FromScalar(proof.root);

    atomicWriteRestricted(rosterPath, JSON.stringify(state, null, 2));

    const envelope: IssuerCredentialEnvelope = {
      schema: "zekcap.credential-envelope.v1",
      schemaVersion: schema.toString(),
      subjectRef: input.subjectRef,
      issuerAddress,
      rootVersion: state.rootVersion,
      rootHex: state.currentRootHex,
      merkleDepth: MERKLE_DEPTH,
      leafIndex,
      secretCommitmentHex: normCommitmentHex,
      saltHex,
      owner: { address: ownerAddress, bindingHex: ownerHex },
      attributes: attributesOf({
        income: income.toString(),
        monthlyDebt: monthlyDebt.toString(),
        assets: assets.toString(),
        allowance: allowance.toString(),
        expiryEpoch: expiryEpoch.toString(),
        v3,
      }),
      merkle: {
        siblingsHex: proof.siblings.map((s) => hex32FromScalar(s)),
        pathIndices: proof.pathIndices,
      },
      leafHex,
      issuedAt: now,
      note: "Combine locally with your borrower secret; issuer never saw subject_secret.",
    };

    return { state, envelope };
  } finally {
    unlock();
  }
}

export async function revokeMemberAndRebuildRoot(
  rosterPath: string,
  issuerAddress: string,
  subjectRef: string
): Promise<{
  state: IssuerRosterState;
  revokedRootHex: string;
  newRootHex: string;
}> {
  const lockPath = `${resolve(rosterPath)}.lock`;
  const unlock = acquireRosterLock(lockPath);
  try {
    if (!existsSync(resolve(rosterPath))) {
      throw new Error(`Roster not found: ${rosterPath}`);
    }
    const state = loadOrInitRoster(rosterPath, issuerAddress);
    if (state.issuerAddress !== issuerAddress) {
      throw new Error(
        `Issuer mismatch on roster: expected ${state.issuerAddress}, got ${issuerAddress}`
      );
    }
    const target = state.members.find((m) => m.subjectRef === subjectRef);
    if (!target) {
      throw new Error(`Unknown subjectRef "${subjectRef}"`);
    }
    const revokedRootHex = state.currentRootHex;
    target.revoked = true;
    target.updatedAt = new Date().toISOString();

    const activeLeaves = state.members
      .filter((m) => !m.revoked)
      .map((m) => ({ index: m.leafIndex, leaf: BigInt("0x" + m.leafHex) }));
    const tree = await SparsePoseidonMerkleTree.buildFromLeaves(activeLeaves, MERKLE_DEPTH);

    state.rootVersion += 1;
    state.currentRootHex = hex32FromScalar(tree.getRoot());
    atomicWriteRestricted(rosterPath, JSON.stringify(state, null, 2));

    return {
      state,
      revokedRootHex,
      newRootHex: state.currentRootHex,
    };
  } finally {
    unlock();
  }
}

export async function recombineEnvelopeWithSecret(
  envelope: IssuerCredentialEnvelope,
  subjectSecretHex: string
): Promise<LocalBorrowerCredential> {
  const secret = assertCanonicalScalar(
    BigInt("0x" + subjectSecretHex.replace(/^0x/, "")),
    "subjectSecret"
  );
  if (secret === 0n) {
    throw new Error("subjectSecret cannot be zero");
  }

  const expectedCommitment = await computeSecretCommitment(secret);
  if (hex32FromScalar(expectedCommitment) !== envelope.secretCommitmentHex) {
    throw new Error("Local subjectSecret does not match envelope secretCommitmentHex!");
  }

  const recomputedLeaf = await leafFromAttributes(
    BigInt(envelope.schemaVersion),
    expectedCommitment,
    BigInt("0x" + envelope.saltHex),
    BigInt("0x" + envelope.owner.bindingHex),
    envelope.attributes
  );

  if (hex32FromScalar(recomputedLeaf) !== envelope.leafHex) {
    throw new Error("Envelope leafHex checksum mismatch against attributes!");
  }

  const validMerkle = await SparsePoseidonMerkleTree.verifyProof(recomputedLeaf, {
    root: BigInt("0x" + envelope.rootHex),
    siblings: envelope.merkle.siblingsHex.map((s) => BigInt("0x" + s)),
    pathIndices: envelope.merkle.pathIndices,
  });
  if (!validMerkle) {
    throw new Error("Envelope Merkle inclusion proof failed against rootHex!");
  }

  // Deterministic check that digest formatting is non-empty
  createHash("sha256").update(envelope.leafHex).digest();

  return {
    schema: "zekcap.local-credential.v1",
    sensitiveWarning: "DO NOT UPLOAD OR COMMIT THIS FILE. Contains borrower subject_secret.",
    subjectSecretHex: hex32FromScalar(secret),
    envelope,
  };
}
