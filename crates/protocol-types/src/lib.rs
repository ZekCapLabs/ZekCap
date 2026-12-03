#![no_std]

pub mod errors;
pub mod loan;
pub mod policy;
pub mod signals;

pub use errors::ZekCapError;
pub use loan::{Loan, LoanStatus, PoolState, Reservation, RootRecord, RootStatus};
pub use policy::{Policy, PolicyTerms};
pub use signals::{
    is_canonical_bn254_fr, u64_i128_to_be32, u64_to_be32, Groth16Proof, PublicSignals,
    BN254_FR_MODULUS_BE, CREDIT_AUTH_V1_N_PUBLIC,
};
pub mod v3;
