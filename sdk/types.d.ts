declare module "circomlibjs" {
  export interface PoseidonHasher {
    (inputs: readonly (bigint | number | string)[]): Uint8Array;
    F: {
      toObject(val: Uint8Array): bigint;
    };
  }
  export function buildPoseidon(): Promise<PoseidonHasher>;
}

declare module "snarkjs" {
  export const groth16: {
    fullProve(
      input: Record<string, unknown>,
      wasmFile: string | Uint8Array,
      zkeyFile: string | Uint8Array,
      logger?: unknown,
      wtnsCalcOptions?: { memorySize?: number },
      proverOptions?: { singleThread?: boolean }
    ): Promise<{
      proof: {
        pi_a: [string, string, ...string[]];
        pi_b: [[string, string], [string, string], ...unknown[]];
        pi_c: [string, string, ...string[]];
      };
      publicSignals: string[];
    }>;
    verify(
      vkey: Record<string, unknown>,
      publicSignals: string[],
      proof: unknown
    ): Promise<boolean>;
  };
  export const zKey: {
    newZKey(r1cs: string, ptau: string, zkey: string, logger?: unknown): Promise<void>;
    contribute(
      zkeyIn: string,
      zkeyOut: string,
      name: string,
      entropy: string,
      logger?: unknown
    ): Promise<void>;
    verifyFromR1cs(
      r1cs: string,
      ptau: string,
      zkey: string,
      logger?: unknown
    ): Promise<boolean>;
    exportVerificationKey(zkey: string, logger?: unknown): Promise<Record<string, unknown>>;
  };
}
