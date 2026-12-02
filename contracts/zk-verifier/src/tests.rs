extern crate std;

use soroban_sdk::{BytesN, Env, IntoVal, Vec};
use zekcap_protocol_types::{Groth16Proof, ZekCapError};
use zekcap_test_utils::{vector_borrow_2500_b, vector_borrow_3000_a, R_PLUS_NONCE_HEX};

use crate::{verify_embedded_proof, ZkVerifier, ZkVerifierClient};

#[test]
fn v1_verifier_accepts_real_credit_auth_proofs_and_reports_budget() {
    let env = Env::default();
    let contract_id = env.register(ZkVerifier, ());
    let client = ZkVerifierClient::new(&env, &contract_id);

    let (proof, _, raw_signals) = vector_borrow_3000_a(&env);
    env.cost_estimate().budget().reset_unlimited();
    env.cost_estimate().budget().reset_tracker();
    let ok = client.verify(&proof, &raw_signals);
    let cpu = env.cost_estimate().budget().cpu_instruction_cost();
    let mem = env.cost_estimate().budget().memory_bytes_cost();
    std::println!("CreditAuthorizationV1 (12 pub signals) verify CPU={cpu}, MEM={mem}");
    assert!(ok);

    // Pure library call also matches (used directly inside sibling contracts / tests)
    assert!(verify_embedded_proof(&env, &proof, &raw_signals).unwrap());

    // Second valid V1 proof (Market B borrow 2500)
    let (proof_b, _, raw_b) = vector_borrow_2500_b(&env);
    assert!(client.verify(&proof_b, &raw_b));
}

#[test]
fn v1_verifier_rejects_every_mutated_public_signal_non_canonical_and_malformed_proofs() {
    let env = Env::default();
    let contract_id = env.register(ZkVerifier, ());
    let client = ZkVerifierClient::new(&env, &contract_id);

    let (proof, _, raw_signals) = vector_borrow_3000_a(&env);

    // Mutate each of the 12 signals individually -> MUST return false
    for idx in 0..raw_signals.len() {
        let mut tampered: Vec<BytesN<32>> = Vec::new(&env);
        for j in 0..raw_signals.len() {
            let mut arr = raw_signals.get(j).unwrap().to_array();
            if j == idx {
                arr[31] ^= 0x01;
            }
            tampered.push_back(BytesN::from_array(&env, &arr));
        }
        assert!(
            !client.verify(&proof, &tampered),
            "tampered signal at index {idx} unexpectedly verified!"
        );
    }

    // Non-canonical n + r replay signal MUST be rejected BEFORE Bn254Fr reduction
    let mut non_canon: Vec<BytesN<32>> = Vec::new(&env);
    for j in 0..raw_signals.len() {
        if j == 7 {
            non_canon.push_back(BytesN::from_array(&env, &R_PLUS_NONCE_HEX));
        } else {
            non_canon.push_back(raw_signals.get(j).unwrap());
        }
    }
    assert!(!client.verify(&proof, &non_canon));

    // Wrong signal length rejected cleanly with InvalidSignalCount
    let mut short = Vec::new(&env);
    for j in 0..10 {
        short.push_back(raw_signals.get(j).unwrap());
    }
    assert_eq!(
        client.try_verify(&proof, &short),
        Err(Ok(ZekCapError::InvalidSignalCount))
    );

    // Off-curve G1 proof.a and proof.c rejected cleanly with Ok(false)
    let bad_a = Groth16Proof {
        a: BytesN::from_array(&env, &[7u8; 64]),
        ..proof.clone()
    };
    assert!(!client.verify(&bad_a, &raw_signals));

    let bad_c = Groth16Proof {
        c: BytesN::from_array(&env, &[9u8; 64]),
        ..proof.clone()
    };
    assert!(!client.verify(&bad_c, &raw_signals));

    // Zeroed proof fails pairing check cleanly
    let zero_proof = Groth16Proof {
        a: BytesN::from_array(&env, &[0u8; 64]),
        b: BytesN::from_array(&env, &[0u8; 128]),
        c: BytesN::from_array(&env, &[0u8; 64]),
    };
    assert!(!client.verify(&zero_proof, &raw_signals));

    // Immutable: there is no upgrade entry point to call, with or without authorization
    let fake_wasm = BytesN::from_array(&env, &[3u8; 32]);
    env.mock_all_auths();
    let res = env.try_invoke_contract::<(), soroban_sdk::Error>(
        &contract_id,
        &soroban_sdk::Symbol::new(&env, "upgrade"),
        (fake_wasm,).into_val(&env),
    );
    assert!(res.is_err());

    let (c_hash, v_hash, n_pub) = client.vk_metadata();
    assert_eq!(n_pub, 12);
    assert_ne!(c_hash.to_array(), [0u8; 32]);
    assert_ne!(v_hash.to_array(), [0u8; 32]);
}
