import { readFileSync } from "fs";
import * as snarkjs from "snarkjs";
import {
  hex32FromScalar,
  encodeSnarkjsProofToHex,
  type EncodedSorobanProofHex,
  type SnarkjsProofJson,
} from "../credentials/codec.js";
import { N_PUBLIC_SIGNALS_V3 } from "../credentials/v3.js";
import { buildCreditAuthV3Witness, type BuildWitnessV3Params } from "./v3-witness.js";

export { buildCreditAuthV3Witness, type BuildWitnessV3Params };
import { SINGLE_THREAD_PROVER_OPTIONS, WITNESS_CALC_OPTIONS } from "./options.js";

export interface ProveV3Result {
  proof: SnarkjsProofJson;
  publicSignals: string[];
  sorobanProof: EncodedSorobanProofHex;
  sorobanSignalsHex: string[];
  provingTimeMs: number;
}

type Groth16 = {
  fullProve: (
    input: Record<string, unknown>,
    wasm: string | Uint8Array,
    zkey: string | Uint8Array,
    logger?: unknown,
    wtns?: { memorySize?: number },
    prover?: { singleThread?: boolean }
  ) => Promise<{ proof: SnarkjsProofJson; publicSignals: string[] }>;
  verify: (vk: Record<string, unknown>, sig: string[], proof: SnarkjsProofJson) => Promise<boolean>;
};

export async function proveWitnessV3(
  input: Record<string, unknown>,
  o: { wasm: string | Uint8Array; zkey: string | Uint8Array; vkey: Record<string, unknown> | string; singleThread?: boolean }
): Promise<ProveV3Result> {
  const g = snarkjs.groth16 as unknown as Groth16;
  const start = performance.now();
  const { proof, publicSignals } = await g.fullProve(
    input,
    o.wasm,
    o.zkey,
    undefined,
    WITNESS_CALC_OPTIONS,
    o.singleThread ? SINGLE_THREAD_PROVER_OPTIONS : undefined
  );
  const vk = typeof o.vkey === "string" ? JSON.parse(readFileSync(o.vkey, "utf8")) : o.vkey;
  if (!(await g.verify(vk, publicSignals, proof))) throw new Error("V3 proof failed local verification");
  if (publicSignals.length !== N_PUBLIC_SIGNALS_V3) {
    throw new Error(`Expected ${N_PUBLIC_SIGNALS_V3} public signals, got ${publicSignals.length}`);
  }
  return {
    proof,
    publicSignals,
    sorobanProof: encodeSnarkjsProofToHex(proof),
    sorobanSignalsHex: publicSignals.map((x) => hex32FromScalar(x)),
    provingTimeMs: performance.now() - start,
  };
}

export async function proveCreditAuthorizationV3(
  p: BuildWitnessV3Params,
  o: Parameters<typeof proveWitnessV3>[1]
): Promise<ProveV3Result> {
  return proveWitnessV3(await buildCreditAuthV3Witness(p), o);
}
