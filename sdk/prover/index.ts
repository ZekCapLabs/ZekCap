import { readFileSync } from "fs";
import * as snarkjs from "snarkjs";
import {
  N_PUBLIC_SIGNALS,
  encodePublicSignalsArray,
  encodeSnarkjsProofToHex,
  type EncodedSorobanProofHex,
  type SnarkjsProofJson,
} from "../credentials/codec.js";
import { SINGLE_THREAD_PROVER_OPTIONS, WITNESS_CALC_OPTIONS } from "./options.js";
import { buildCreditAuthV1Witness, type BuildWitnessParams } from "./witness.js";

export * from "./witness.js";

export interface ProveResult {
  proof: SnarkjsProofJson;
  publicSignals: string[];
  sorobanProof: EncodedSorobanProofHex;
  sorobanSignalsHex: string[];
  verifiedLocally: boolean;
  provingTimeMs: number;
}

export async function proveCreditAuthorizationV1(
  params: BuildWitnessParams,
  options: {
    wasm: string | Uint8Array;
    zkey: string | Uint8Array;
    vkey: Record<string, unknown> | string;
    singleThread?: boolean;
  }
): Promise<ProveResult> {
  const start = performance.now();
  const witnessInput = await buildCreditAuthV1Witness(params);

  const groth16Any = snarkjs.groth16 as unknown as {
    fullProve: (
      input: Record<string, unknown>,
      wasmFile: string | Uint8Array,
      zkeyFile: string | Uint8Array,
      logger?: unknown,
      wtnsCalcOptions?: { memorySize?: number },
      proverOptions?: { singleThread?: boolean }
    ) => Promise<{ proof: SnarkjsProofJson; publicSignals: string[] }>;
    verify: (
      vkey: Record<string, unknown>,
      publicSignals: string[],
      proof: SnarkjsProofJson
    ) => Promise<boolean>;
  };

  const { proof, publicSignals } = await groth16Any.fullProve(
    witnessInput,
    options.wasm,
    options.zkey,
    undefined,
    WITNESS_CALC_OPTIONS,
    options.singleThread ? SINGLE_THREAD_PROVER_OPTIONS : undefined
  );

  const vKeyObj =
    typeof options.vkey === "string"
      ? (JSON.parse(readFileSync(options.vkey, "utf8")) as Record<string, unknown>)
      : options.vkey;

  const verifiedLocally = await groth16Any.verify(vKeyObj, publicSignals, proof);
  const provingTimeMs = performance.now() - start;

  if (!verifiedLocally) {
    throw new Error("Locally generated Groth16 proof failed verification against verification_key!");
  }
  if (publicSignals.length !== N_PUBLIC_SIGNALS) {
    throw new Error(`Expected ${N_PUBLIC_SIGNALS} public signals, got ${publicSignals.length}`);
  }

  return {
    proof,
    publicSignals,
    sorobanProof: encodeSnarkjsProofToHex(proof),
    sorobanSignalsHex: encodePublicSignalsArray(publicSignals),
    verifiedLocally,
    provingTimeMs,
  };
}
