// circom_runtime allocates a placeholder `env.memory` of 32767 pages (2 GiB) on every witness
// calculation unless `memorySize` is a non-zero page count (`0` is ignored). Circom 2 modules
// export their own memory and never import this one, so a small placeholder is enough.
export const WITNESS_CALC_OPTIONS = { memorySize: 512 } as const;

// Passed as the 6th `groth16.fullProve` argument (proverOptions), not the 5th (wtnsCalcOptions).
export const SINGLE_THREAD_PROVER_OPTIONS = { singleThread: true } as const;
