"use client";
/** Runs CreditAuthorizationV3 in the Web Worker. The witness never leaves the browser. */
import { safeRandomId } from "./crypto-safe";
import type { ProverWorkerError, ProverWorkerProgress, ProverWorkerSuccess } from "../workers/prover.worker";

export type ProofV3 = ProverWorkerSuccess;

export type ProofV3Stage = ProverWorkerProgress["stage"];

export function proveV3InWorker(
  witnessInput: Record<string, string | string[] | number[]>,
  onStage: (msg: string, stage?: ProofV3Stage) => void,
  signal?: AbortSignal
): Promise<ProofV3> {
  if (signal?.aborted) {
    return Promise.reject(new DOMException("Proof generation cancelled.", "AbortError"));
  }
  const worker = new Worker(new URL("../workers/prover.worker.ts", import.meta.url));
  const requestId = safeRandomId();
  return new Promise<ProofV3>((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      signal?.removeEventListener("abort", onAbort);
    };
    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      worker.terminate();
      reject(new DOMException("Proof generation cancelled.", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });

    worker.onmessage = (e: MessageEvent<ProverWorkerProgress | ProverWorkerSuccess | ProverWorkerError>) => {
      if (settled || e.data.requestId !== requestId) return;
      if (e.data.type === "progress") onStage(e.data.message, e.data.stage);
      else if (e.data.type === "success") {
        settled = true;
        cleanup();
        worker.terminate();
        resolve(e.data);
      } else {
        settled = true;
        cleanup();
        worker.terminate();
        reject(new Error(e.data.error));
      }
    };
    worker.onerror = (e) => {
      if (settled) return;
      settled = true;
      cleanup();
      worker.terminate();
      reject(new Error(e.message || "The proof worker crashed."));
    };
    worker.postMessage({ requestId, witnessInput, circuit: "v3" });
  });
}
