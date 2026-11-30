#![no_std]
pub mod vk;

#[cfg(feature = "contract")]
use soroban_sdk::{contract, contractimpl, Address};
use soroban_sdk::{
    contracttype,
    crypto::bn254::{Bn254Fr, Bn254G1Affine, Bn254G2Affine},
    vec, BytesN, Env, Vec,
};
use zekcap_protocol_types::{is_canonical_bn254_fr, Groth16Proof, ZekCapError};

#[cfg(feature = "contract")]
const INSTANCE_TTL_THRESHOLD: u32 = 120_960; // ~7 days at 5s/ledger
#[cfg(feature = "contract")]
const INSTANCE_TTL_EXTEND_TO: u32 = 518_400; // ~30 days at 5s/ledger

#[derive(Clone)]
#[contracttype]
enum DataKey {
    Admin,
}

/// Pure reusable Groth16/BN254 verification against the pinned embedded verification key.
/// Rejects wrong signal counts with `Err(ZekCapError::InvalidSignalCount)` and rejects
/// non-canonical scalars (`>= r`), off-curve G1 points, or failed pairings with `Ok(false)`.
pub fn verify_embedded_proof(
    env: &Env,
    proof: &Groth16Proof,
    pub_signals: &Vec<BytesN<32>>,
) -> Result<bool, ZekCapError> {
    if pub_signals.len() != vk::N_PUBLIC {
        return Err(ZekCapError::InvalidSignalCount);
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
    if ic.len() != vk::N_PUBLIC + 1 {
        return Err(ZekCapError::InvalidSignalCount);
    }

    let ic0 = ic.get(0).unwrap();
    let vk_x = if pub_signals.is_empty() {
        ic0
    } else {
        let mut ic_tail: Vec<Bn254G1Affine> = Vec::new(env);
        for i in 1..ic.len() {
            ic_tail.push_back(ic.get(i).unwrap());
        }
        let msm = bn.g1_msm(ic_tail, scalars);
        bn.g1_add(&ic0, &msm)
    };

    let neg_a = -a;
    let vp1 = vec![env, neg_a, alpha, vk_x, c];
    let vp2 = vec![env, b, beta, gamma, delta];
    Ok(bn.pairing_check(vp1, vp2))
}

#[cfg(feature = "contract")]
#[contract]
pub struct ZkVerifier;

#[cfg(feature = "contract")]
#[contractimpl]
impl ZkVerifier {
    pub fn __constructor(env: Env, admin: Address) {
        env.storage().instance().set(&DataKey::Admin, &admin);
        env.storage()
            .instance()
            .extend_ttl(INSTANCE_TTL_THRESHOLD, INSTANCE_TTL_EXTEND_TO);
    }

    pub fn admin(env: Env) -> Result<Address, ZekCapError> {
        env.storage()
            .instance()
            .get(&DataKey::Admin)
            .ok_or(ZekCapError::NotInitialized)
    }

    pub fn upgrade(env: Env, new_wasm_hash: BytesN<32>) -> Result<(), ZekCapError> {
        let admin = Self::admin(env.clone())?;
        admin.require_auth();
        env.deployer()
            .update_current_contract(soroban_sdk::ContractExecutable::Wasm(new_wasm_hash));
        env.storage()
            .instance()
            .extend_ttl(INSTANCE_TTL_THRESHOLD, INSTANCE_TTL_EXTEND_TO);
        Ok(())
    }

    pub fn extend_ttl(env: Env) {
        env.storage()
            .instance()
            .extend_ttl(INSTANCE_TTL_THRESHOLD, INSTANCE_TTL_EXTEND_TO);
    }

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
    ) -> Result<bool, ZekCapError> {
        verify_embedded_proof(&env, &proof, &pub_signals)
    }
}

#[cfg(test)]
mod tests;
