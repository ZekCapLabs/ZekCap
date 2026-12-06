/// <reference lib="webworker" />
import {
  encodePublicSignalsArray,
  encodeSnarkjsProofToHex,
  hex32FromScalar,
  type SnarkjsProofJson,
} from "../../../sdk/credentials/codec";
import {
  SINGLE_THREAD_PROVER_OPTIONS,
  WITNESS_CALC_OPTIONS,
} from "../../../sdk/prover/options";
import { sha256HexSafe } from "../lib/crypto-safe";

export type CircuitId = "v1" | "v3";

export interface ProverWorkerRequest {
  requestId: string;
  witnessInput: Record<string, string | string[] | number[]>;
  /** v1: CreditAuthorizationV1 (12 signals). v3: CreditAuthorizationV3 (18 signals). Default v1. */
  circuit?: CircuitId;
}

const ARTIFACT_BASE: Record<CircuitId, string> = { v1: "/artifacts", v3: "/artifacts/v3" };
const N_PUBLIC: Record<CircuitId, number> = { v1: 12, v3: 18 };

export interface ProverWorkerProgress {
  type: "progress";
  requestId: string;
  stage: "verifying_artifacts" | "proving" | "self_verifying" | "encoding";
  message: string;
}

export interface ProverWorkerSuccess {
  type: "success";
  requestId: string;
  proof: SnarkjsProofJson;
  publicSignals: string[];
  sorobanProofHex: { a: string; b: string; c: string };
  sorobanSignalsHex: string[];
  provingTimeMs: number;
  verifiedLocally: boolean;
  artifactHashes: { wasmSha256: string; zkeySha256: string; vkSha256: string };
}

export interface ProverWorkerError {
  type: "error";
  requestId: string;
  error: string;
}

type VerifiedArtifacts = {
  wasmBytes: Uint8Array;
  zkeyBytes: Uint8Array;
  vkey: unknown;
  hashes: { wasmSha256: string; zkeySha256: string; vkSha256: string };
};
const cachedVerifiedArtifacts: Partial<Record<CircuitId, VerifiedArtifacts>> = {};

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  return sha256HexSafe(bytes);
}

async function fetchVerifiedBytes(
  url: string,
  expectedSha256: string,
  label: string,
  requireWasmMagic = false
): Promise<Uint8Array> {
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) {
    throw new Error(`Artifact fetch failed for ${label} (${url}): HTTP ${res.status}`);
  }
  const buf = await res.arrayBuffer();
  const bytes = new Uint8Array(buf);
  if (requireWasmMagic) {
    if (
      bytes.byteLength < 4 ||
      bytes[0] !== 0x00 ||
      bytes[1] !== 0x61 ||
      bytes[2] !== 0x73 ||
      bytes[3] !== 0x6d
    ) {
      throw new Error(
        `Invalid WASM magic bytes in ${label} (${url}) — server may have returned an HTML error page.`
      );
    }
  }
  const actualHash = await sha256Hex(bytes);
  if (actualHash !== expectedSha256.toLowerCase()) {
    throw new Error(
      `Integrity mismatch for ${label}: expected SHA-256 ${expectedSha256}, got ${actualHash}.`
    );
  }
  return bytes;
}

const SAFE_ARTIFACT_PATH = /^[a-zA-Z0-9._/-]+$/;
const SHA256_HEX = /^[0-9a-f]{64}$/i;

function assertSafeArtifactEntry(entry: unknown, label: string): { path: string; sha256: string } {
  if (!entry || typeof entry !== "object") {
    throw new Error(`Invalid circuit manifest entry for ${label}.`);
  }
  const { path, sha256 } = entry as { path?: unknown; sha256?: unknown };
  if (
    typeof path !== "string" ||
    path.length === 0 ||
    path.length > 160 ||
    path.startsWith("/") ||
    path.includes("..") ||
    !SAFE_ARTIFACT_PATH.test(path)
  ) {
    throw new Error(`Unsafe circuit artifact path for ${label}.`);
  }
  if (typeof sha256 !== "string" || !SHA256_HEX.test(sha256)) {
    throw new Error(`Invalid SHA-256 digest in circuit manifest for ${label}.`);
  }
  return { path, sha256: sha256.toLowerCase() };
}

async function loadVerifiedArtifacts(circuit: CircuitId) {
  const cached = cachedVerifiedArtifacts[circuit];
  if (cached) return cached;
  const base = ARTIFACT_BASE[circuit];
  if (!base) throw new Error("Unsupported circuit identifier.");

  const manRes = await fetch(`${base}/manifest.json`, { cache: "no-store" });
  if (!manRes.ok) {
    throw new Error(`Failed to fetch circuit manifest (${base}/manifest.json): HTTP ${manRes.status}`);
  }
  const manifest = (await manRes.json()) as {
    artifacts?: {
      wasm?: unknown;
      zkey?: unknown;
      verificationKey?: unknown;
    };
  };
  const wasmMeta = assertSafeArtifactEntry(manifest?.artifacts?.wasm, "wasm");
  const zkeyMeta = assertSafeArtifactEntry(manifest?.artifacts?.zkey, "zkey");
  const vkMeta = assertSafeArtifactEntry(manifest?.artifacts?.verificationKey, "verificationKey");

  const [wasmBytes, zkeyBytes, vkBytes] = await Promise.all([
    fetchVerifiedBytes(`${base}/${wasmMeta.path}`, wasmMeta.sha256, "circuit WASM", true),
    fetchVerifiedBytes(`${base}/${zkeyMeta.path}`, zkeyMeta.sha256, "circuit ZKEY", false),
    fetchVerifiedBytes(`${base}/${vkMeta.path}`, vkMeta.sha256, "verification_key.json", false),
  ]);

  const vkey = JSON.parse(new TextDecoder().decode(vkBytes));
  const verified = {
    wasmBytes,
    zkeyBytes,
    vkey,
    hashes: {
      wasmSha256: wasmMeta.sha256,
      zkeySha256: zkeyMeta.sha256,
      vkSha256: vkMeta.sha256,
    },
  };
  cachedVerifiedArtifacts[circuit] = verified;
  return verified;
}

self.onmessage = async (event: MessageEvent<ProverWorkerRequest>) => {
  const { requestId, witnessInput } = event.data;
  const circuit: CircuitId = event.data.circuit ?? "v1";
  try {
    self.postMessage({
      type: "progress",
      requestId,
      stage: "verifying_artifacts",
      message: "Verifying WASM & ZKEY SHA-256 checksums and magic header...",
    } satisfies ProverWorkerProgress);

    const artifacts = await loadVerifiedArtifacts(circuit);

    self.postMessage({
      type: "progress",
      requestId,
      stage: "proving",
      message: "Computing witness and generating BN254 Groth16 proof in Web Worker...",
    } satisfies ProverWorkerProgress);

    const snarkjs = await import("snarkjs");
    const t0 = performance.now();
    const { proof, publicSignals } = await snarkjs.groth16.fullProve(
      witnessInput,
      artifacts.wasmBytes as unknown as string,
      artifacts.zkeyBytes as unknown as string,
      undefined,
      WITNESS_CALC_OPTIONS,
      SINGLE_THREAD_PROVER_OPTIONS
    );
    const provingTimeMs = Math.round(performance.now() - t0);

    self.postMessage({
      type: "progress",
      requestId,
      stage: "self_verifying",
      message: "Self-verifying generated proof against verification_key.json...",
    } satisfies ProverWorkerProgress);

    const verifiedLocally = await snarkjs.groth16.verify(
      artifacts.vkey,
      publicSignals,
      proof
    );
    if (!verifiedLocally) {
      throw new Error("Generated proof failed local snarkjs Groth16 verification.");
    }

    self.postMessage({
      type: "progress",
      requestId,
      stage: "encoding",
      message: "Validating canonical BN254 Fr scalar bounds & Soroban encoding...",
    } satisfies ProverWorkerProgress);

    const sorobanProofHex = encodeSnarkjsProofToHex(proof as SnarkjsProofJson);
    if (publicSignals.length !== N_PUBLIC[circuit]) {
      throw new Error(`Expected ${N_PUBLIC[circuit]} public signals, got ${publicSignals.length}`);
    }
    const sorobanSignalsHex =
      circuit === "v1" ? encodePublicSignalsArray(publicSignals) : publicSignals.map((x) => hex32FromScalar(x));

    self.postMessage({
      type: "success",
      requestId,
      proof: proof as SnarkjsProofJson,
      publicSignals,
      sorobanProofHex,
      sorobanSignalsHex,
      provingTimeMs,
      verifiedLocally,
      artifactHashes: artifacts.hashes,
    } satisfies ProverWorkerSuccess);
  } catch (err: unknown) {
    self.postMessage({
      type: "error",
      requestId,
      error: err instanceof Error ? err.message : String(err),
    } satisfies ProverWorkerError);
  }
};
