"use client";
/** Runs CreditAuthorizationV3 in the Web Worker. The witness never leaves the browser. */
import { safeRandomId } from "./crypto-safe";
import type { ProverWorkerError, ProverWorkerProgress, ProverWorkerSuccess } from "../workers/prover.worker";

export type ProofV3 = ProverWorkerSuccess;

export function proveV3InWorker(
  witnessInput: Record<string, string | string[] | number[]>,
  onStage: (msg: string) => void
): Promise<ProofV3> {
  const worker = new Worker(new URL("../workers/prover.worker.ts", import.meta.url));
  const requestId = safeRandomId();
  return new Promise<ProofV3>((resolve, reject) => {
    worker.onmessage = (e: MessageEvent<ProverWorkerProgress | ProverWorkerSuccess | ProverWorkerError>) => {
      if (e.data.requestId !== requestId) return;
      if (e.data.type === "progress") onStage(e.data.message);
      else if (e.data.type === "success") {
        worker.terminate();
        resolve(e.data);
      } else {
        worker.terminate();
        reject(new Error(e.data.error));
      }
    };
    worker.onerror = (e) => {
      worker.terminate();
      reject(new Error(e.message || "The proof worker crashed."));
    };
    worker.postMessage({ requestId, witnessInput, circuit: "v3" });
  });
}
