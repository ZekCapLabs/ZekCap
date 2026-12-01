declare module "circomlibjs" {
  export function buildPoseidon(): Promise<{
    (inputs: (bigint | number | string)[]): unknown;
    F: {
      toObject(v: unknown): bigint;
    };
  }>;
}

declare module "snarkjs" {
  export const groth16: {
    fullProve(
      input: Record<string, unknown>,
      wasmFile: unknown,
      zkeyFile: unknown,
      logger?: unknown,
      wtnsCalcOptions?: { memorySize?: number },
      proverOptions?: { singleThread?: boolean }
    ): Promise<{ proof: unknown; publicSignals: string[] }>;
    verify(vkey: unknown, publicSignals: string[], proof: unknown): Promise<boolean>;
  };
}
