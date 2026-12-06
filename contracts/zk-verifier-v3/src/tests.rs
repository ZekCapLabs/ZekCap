extern crate std;

use crate::{ZkVerifierV3, ZkVerifierV3Client};
use soroban_sdk::{BytesN, Env};
use zekcap_protocol_types::v3::V3Error;
use zekcap_protocol_types::Groth16Proof;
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

#[test]
fn h03_rejects_g2_off_curve_wrong_subgroup_non_canonical_coords_and_infinity() {
    let env = Env::default();
    env.cost_estimate().budget().reset_unlimited();
    let c = setup(&env);
    let raw = signals_a(&env).to_raw_signals(&env).unwrap();
    let valid = proof_a(&env);

    // 1. Off-curve G2 point (flip low bit of proof.b): must not return Ok(true) and should reject cleanly.
    let mut off_b = valid.b.to_array();
    off_b[127] ^= 1;
    let res_off_b = c.try_verify(
        &Groth16Proof {
            b: BytesN::from_array(&env, &off_b),
            ..valid.clone()
        },
        &raw,
    );
    assert_ne!(res_off_b, Ok(Ok(true)));

    // 2. Non-canonical Fp coordinate in G1 proof.a (x = Fp): must not verify.
    let fp: [u8; 32] = [
        0x30, 0x64, 0x4e, 0x72, 0xe1, 0x31, 0xa0, 0x29, 0xb8, 0x50, 0x45, 0xb6, 0x81, 0x81, 0x58,
        0x5d, 0x97, 0x81, 0x6a, 0x91, 0x68, 0x71, 0xca, 0x8d, 0x3c, 0x20, 0x8c, 0x16, 0xd8, 0x7c,
        0xfd, 0x47,
    ];
    let mut bad_a = valid.a.to_array();
    bad_a[..32].copy_from_slice(&fp);
    assert_ne!(
        c.try_verify(
            &Groth16Proof {
                a: BytesN::from_array(&env, &bad_a),
                ..valid.clone()
            },
            &raw
        ),
        Ok(Ok(true))
    );

    // 3. On-curve twist E'(Fp2) point NOT in prime-order G2[r] subgroup (x = 2 + u).
    let mut non_sub_b = [0u8; 128];
    non_sub_b[31] = 1; // x.c1 = 1
    non_sub_b[63] = 2; // x.c0 = 2
    let y_bytes: [u8; 64] = [
        0x2b, 0x76, 0xc1, 0x79, 0x59, 0x9b, 0xb9, 0x2a, 0x96, 0x3d, 0xac, 0x85, 0x54, 0x6a, 0x00,
        0x5a, 0x77, 0x7f, 0x7c, 0x13, 0xf6, 0xa7, 0xb7, 0x5d, 0x59, 0x18, 0xb6, 0xb5, 0x80, 0x8f,
        0x5f, 0xde, 0x10, 0x1f, 0x72, 0x78, 0x41, 0x93, 0x08, 0xb9, 0x50, 0x99, 0xec, 0xa0, 0x2d,
        0xce, 0xe0, 0xc5, 0x38, 0x1f, 0x4d, 0x26, 0xd1, 0xd6, 0x23, 0x13, 0xf0, 0x57, 0x16, 0x7f,
        0x06, 0x41, 0x01, 0xce,
    ];
    non_sub_b[64..128].copy_from_slice(&y_bytes);
    let res_sub = c.try_verify(
        &Groth16Proof {
            b: BytesN::from_array(&env, &non_sub_b),
            ..valid.clone()
        },
        &raw,
    );
    assert_ne!(res_sub, Ok(Ok(true)));

    // 4. All-zero point-at-infinity proof must reject (Ok(false) or host error, never true).
    let inf = Groth16Proof {
        a: BytesN::from_array(&env, &[0u8; 64]),
        b: BytesN::from_array(&env, &[0u8; 128]),
        c: BytesN::from_array(&env, &[0u8; 64]),
    };
    assert_ne!(c.try_verify(&inf, &raw), Ok(Ok(true)));

    // 5. All 18 public signals >= BN254_R rejected individually.
    let r_mod: [u8; 32] = [
        0x30, 0x64, 0x4e, 0x72, 0xe1, 0x31, 0xa0, 0x29, 0xb8, 0x50, 0x45, 0xb6, 0x81, 0x81, 0x58,
        0x5d, 0x28, 0x33, 0xe8, 0x48, 0x79, 0xb9, 0x70, 0x91, 0x43, 0xe1, 0xf5, 0x93, 0xf0, 0x00,
        0x00, 0x01,
    ];
    for idx in 0..18u32 {
        let mut s_bad = raw.clone();
        s_bad.set(idx, BytesN::from_array(&env, &r_mod));
        assert_eq!(c.try_verify(&valid, &s_bad), Ok(Ok(false)));
    }
}
