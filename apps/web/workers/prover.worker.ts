/// <reference lib="webworker" />
import {
  encodePublicSignalsArray,
  encodeSnarkjsProofToHex,
  type SnarkjsProofJson,
} from "../../../sdk/credentials/codec";

export interface ProverWorkerRequest {
  requestId: string;
  witnessInput: Record<string, string | string[] | number[]>;
}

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

let cachedVerifiedArtifacts: {
  wasmBytes: Uint8Array;
  zkeyBytes: Uint8Array;
  vkey: unknown;
  hashes: { wasmSha256: string; zkeySha256: string; vkSha256: string };
} | null = null;

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest("SHA-256", copy.buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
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

async function loadVerifiedArtifacts() {
  if (cachedVerifiedArtifacts) return cachedVerifiedArtifacts;

  const manRes = await fetch("/artifacts/manifest.json", { cache: "no-store" });
  if (!manRes.ok) {
    throw new Error(`Failed to fetch circuit manifest (/artifacts/manifest.json): HTTP ${manRes.status}`);
  }
  const manifest = (await manRes.json()) as {
    artifacts: {
      wasm: { path: string; sha256: string };
      zkey: { path: string; sha256: string };
      verificationKey: { path: string; sha256: string };
    };
  };

  const [wasmBytes, zkeyBytes, vkBytes] = await Promise.all([
    fetchVerifiedBytes(
      `/artifacts/${manifest.artifacts.wasm.path}`,
      manifest.artifacts.wasm.sha256,
      "circuit WASM",
      true
    ),
    fetchVerifiedBytes(
      `/artifacts/${manifest.artifacts.zkey.path}`,
      manifest.artifacts.zkey.sha256,
      "circuit ZKEY",
      false
    ),
    fetchVerifiedBytes(
      `/artifacts/${manifest.artifacts.verificationKey.path}`,
      manifest.artifacts.verificationKey.sha256,
      "verification_key.json",
      false
    ),
  ]);

  const vkey = JSON.parse(new TextDecoder().decode(vkBytes));
  const verified = {
    wasmBytes,
    zkeyBytes,
    vkey,
    hashes: {
      wasmSha256: manifest.artifacts.wasm.sha256,
      zkeySha256: manifest.artifacts.zkey.sha256,
      vkSha256: manifest.artifacts.verificationKey.sha256,
    },
  };
  cachedVerifiedArtifacts = verified;
  return verified;
}

self.onmessage = async (event: MessageEvent<ProverWorkerRequest>) => {
  const { requestId, witnessInput } = event.data;
  try {
    self.postMessage({
      type: "progress",
      requestId,
      stage: "verifying_artifacts",
      message: "Verifying WASM & ZKEY SHA-256 checksums and magic header...",
    } satisfies ProverWorkerProgress);

    const artifacts = await loadVerifiedArtifacts();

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
      undefined,
      { singleThread: true }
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
    const sorobanSignalsHex = encodePublicSignalsArray(publicSignals);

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
