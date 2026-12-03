#![no_std]
//! Groth16 BN254 verifier for `CreditAuthorizationV3` (18 public signals). Same verification code
//! as the V1 verifier against a different embedded key; no admin, no upgrade path.
pub mod vk;

#[cfg(feature = "contract")]
use soroban_sdk::{contract, contractimpl};
use soroban_sdk::{
    crypto::bn254::{Bn254Fr, Bn254G1Affine, Bn254G2Affine},
    vec, BytesN, Env, Vec,
};
use zekcap_protocol_types::v3::V3Error;
use zekcap_protocol_types::{is_canonical_bn254_fr, Groth16Proof};

/// `Err(InvalidEncoding)` on a wrong signal count; `Ok(false)` on a non-canonical scalar, an
/// off-curve G1 point or a failed pairing.
pub fn verify_v3_proof(
    env: &Env,
    proof: &Groth16Proof,
    pub_signals: &Vec<BytesN<32>>,
) -> Result<bool, V3Error> {
    if pub_signals.len() != vk::N_PUBLIC {
        return Err(V3Error::InvalidEncoding);
    }
    let mut scalars: Vec<Bn254Fr> = Vec::new(env);
    for sig in pub_signals.iter() {
        if !is_canonical_bn254_fr(&sig) {
            return Ok(false);
        }
        scalars.push_back(Bn254Fr::from_bytes(sig));
    }
    let bn = env.crypto().bn254();
    let a = Bn254G1Affine::from_bytes(proof.a.clone());
    let b = Bn254G2Affine::from_bytes(proof.b.clone());
    let c = Bn254G1Affine::from_bytes(proof.c.clone());
    if !bn.g1_is_on_curve(&a) || !bn.g1_is_on_curve(&c) {
        return Ok(false);
    }
    let (alpha, beta, gamma, delta, ic) = vk::embedded_vk(env);
    let ic0 = ic.get(0).unwrap();
    let mut tail: Vec<Bn254G1Affine> = Vec::new(env);
    for i in 1..ic.len() {
        tail.push_back(ic.get(i).unwrap());
    }
    let vk_x = bn.g1_add(&ic0, &bn.g1_msm(tail, scalars));
    let vp1 = vec![env, -a, alpha, vk_x, c];
    let vp2 = vec![env, b, beta, gamma, delta];
    Ok(bn.pairing_check(vp1, vp2))
}

#[cfg(feature = "contract")]
#[contract]
pub struct ZkVerifierV3;

#[cfg(feature = "contract")]
#[contractimpl]
impl ZkVerifierV3 {
    pub fn extend_ttl(env: Env) {
        env.storage().instance().extend_ttl(120_960, 518_400);
    }

    /// (circuit R1CS hash, verification key hash, number of public signals)
    pub fn vk_metadata(env: Env) -> (BytesN<32>, BytesN<32>, u32) {
        (
            BytesN::from_array(&env, &vk::CIRCUIT_HASH),
            BytesN::from_array(&env, &vk::VK_HASH),
            vk::N_PUBLIC,
        )
    }

    pub fn verify(
        env: Env,
        proof: Groth16Proof,
        pub_signals: Vec<BytesN<32>>,
    ) -> Result<bool, V3Error> {
        verify_v3_proof(&env, &proof, &pub_signals)
    }
}

#[cfg(test)]
mod tests;
