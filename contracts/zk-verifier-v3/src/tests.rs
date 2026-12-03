extern crate std;

use crate::{ZkVerifierV3, ZkVerifierV3Client};
use soroban_sdk::{BytesN, Env};
use zekcap_protocol_types::v3::V3Error;
use zekcap_test_utils::v3::{proof_a, proof_b, signals_a, signals_b};

fn setup(env: &Env) -> ZkVerifierV3Client<'_> {
    let id = env.register(ZkVerifierV3, ());
    ZkVerifierV3Client::new(env, &id)
}

#[test]
fn accepts_real_v3_proofs_and_reports_budget() {
    let env = Env::default();
    let c = setup(&env);
    let raw = signals_a(&env).to_raw_signals(&env).unwrap();
    env.cost_estimate().budget().reset_unlimited();
    env.cost_estimate().budget().reset_tracker();
    assert!(c.verify(&proof_a(&env), &raw));
    std::println!(
        "CreditAuthorizationV3 verify CPU={} MEM={}",
        env.cost_estimate().budget().cpu_instruction_cost(),
        env.cost_estimate().budget().memory_bytes_cost()
    );
    assert!(c.verify(
        &proof_b(&env),
        &signals_b(&env).to_raw_signals(&env).unwrap()
    ));
    assert_eq!(c.vk_metadata().2, 18);
}

#[test]
fn rejects_each_mutated_signal_swapped_proof_and_bad_encodings() {
    let env = Env::default();
    env.cost_estimate().budget().reset_unlimited();
    let c = setup(&env);
    let raw = signals_a(&env).to_raw_signals(&env).unwrap();
    for i in 0..18u32 {
        let mut m = raw.clone();
        let mut b = m.get(i).unwrap().to_array();
        b[31] ^= 1;
        m.set(i, BytesN::from_array(&env, &b));
        assert!(
            !c.verify(&proof_a(&env), &m),
            "signal {i} mutation accepted"
        );
    }
    // Proof B against signals A.
    assert!(!c.verify(&proof_b(&env), &raw));
    // Corrupted proof bytes.
    let mut p = proof_a(&env);
    let mut a = p.a.to_array();
    a[63] ^= 1;
    p.a = BytesN::from_array(&env, &a);
    assert!(!c.verify(&p, &raw));
    // n + r on the nonce (index 13) is non-canonical.
    let mut m = raw.clone();
    let r: [u8; 32] = [
        0x30, 0x64, 0x4e, 0x72, 0xe1, 0x31, 0xa0, 0x29, 0xb8, 0x50, 0x45, 0xb6, 0x81, 0x81, 0x58,
        0x5d, 0x28, 0x33, 0xe8, 0x48, 0x79, 0xb9, 0x70, 0x91, 0x43, 0xe1, 0xf5, 0x93, 0xf0, 0x00,
        0x00, 0x01,
    ];
    let n = m.get(13).unwrap().to_array();
    let mut sum = [0u8; 32];
    let mut carry = 0u16;
    for k in (0..32).rev() {
        let s = n[k] as u16 + r[k] as u16 + carry;
        sum[k] = s as u8;
        carry = s >> 8;
    }
    m.set(13, BytesN::from_array(&env, &sum));
    assert!(!c.verify(&proof_a(&env), &m));
    // Wrong count.
    let mut short = raw.clone();
    short.pop_back();
    assert_eq!(
        c.try_verify(&proof_a(&env), &short),
        Err(Ok(V3Error::InvalidEncoding))
    );
}
