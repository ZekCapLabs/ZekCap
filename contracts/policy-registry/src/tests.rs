use soroban_sdk::{
    testutils::{Address as _, MockAuth, MockAuthInvoke},
    Address, Env, IntoVal, String,
};
use zekcap_protocol_types::{PolicyTerms, ZekCapError};

use crate::{PolicyRegistry, PolicyRegistryClient};

fn demo_terms() -> PolicyTerms {
    PolicyTerms {
        min_income: 50_000_000_000,     // 5,000 * 10^7
        max_dti_bps: 2000,              // 20%
        min_assets: 200_000_000_000,    // 20,000 * 10^7
        collateral_bps: 13000,          // 130%
        apr_bps: 500,                   // 5%
        duration_seconds: 7_776_000,    // 90 days
        max_principal: 100_000_000_000, // 10,000 * 10^7
    }
}

#[test]
fn publishes_immutable_policies_verifies_solvency_and_rotates_active_version() {
    let env = Env::default();
    let admin = Address::generate(&env);
    let market_a = Address::generate(&env);
    let market_owner = Address::generate(&env);
    let attacker = Address::generate(&env);

    let reg_id = env.register(PolicyRegistry, (admin.clone(),));
    let client = PolicyRegistryClient::new(&env, &reg_id);

    let t1 = demo_terms();

    // Non-admin cannot register market owner
    assert!(client
        .mock_auths(&[MockAuth {
            address: &attacker,
            invoke: &MockAuthInvoke {
                contract: &reg_id,
                fn_name: "register_market_owner",
                args: (&market_a, &attacker).into_val(&env),
                sub_invokes: &[],
            },
        }])
        .try_register_market_owner(&market_a, &attacker)
        .is_err());

    // Admin registers market_owner for market_a
    client
        .mock_auths(&[MockAuth {
            address: &admin,
            invoke: &MockAuthInvoke {
                contract: &reg_id,
                fn_name: "register_market_owner",
                args: (&market_a, &market_owner).into_val(&env),
                sub_invokes: &[],
            },
        }])
        .register_market_owner(&market_a, &market_owner);

    // Attacker cannot publish policy for market_a
    assert!(client
        .mock_auths(&[MockAuth {
            address: &attacker,
            invoke: &MockAuthInvoke {
                contract: &reg_id,
                fn_name: "publish_policy",
                args: (&market_a, t1.clone()).into_val(&env),
                sub_invokes: &[],
            },
        }])
        .try_publish_policy(&market_a, &t1)
        .is_err());

    // Market owner publishes V1 (inactive initially -> fail closed on get_active_policy)
    let p1 = client
        .mock_auths(&[MockAuth {
            address: &market_owner,
            invoke: &MockAuthInvoke {
                contract: &reg_id,
                fn_name: "publish_policy",
                args: (&market_a, t1.clone()).into_val(&env),
                sub_invokes: &[],
            },
        }])
        .publish_policy(&market_a, &t1);
    assert_eq!(p1.version, 1);
    assert!(!p1.active);
    assert_eq!(
        client.try_get_active_policy(&market_a),
        Err(Ok(ZekCapError::InactivePolicy))
    );

    // Activate V1
    let p1_active = client
        .mock_auths(&[MockAuth {
            address: &market_owner,
            invoke: &MockAuthInvoke {
                contract: &reg_id,
                fn_name: "activate_policy",
                args: (&market_a, 1u32).into_val(&env),
                sub_invokes: &[],
            },
        }])
        .activate_policy(&market_a, &1);
    assert!(p1_active.active);
    assert_eq!(client.get_active_policy(&market_a).version, 1);

    // Publish stricter V2 and activate V2 -> V1 becomes inactive but historical terms remain untouched
    let mut t2 = demo_terms();
    t2.min_income = 90_000_000_000;
    let p2 = client
        .mock_auths(&[MockAuth {
            address: &market_owner,
            invoke: &MockAuthInvoke {
                contract: &reg_id,
                fn_name: "publish_policy",
                args: (&market_a, t2.clone()).into_val(&env),
                sub_invokes: &[],
            },
        }])
        .publish_policy(&market_a, &t2);
    assert_eq!(p2.version, 2);

    let p2_active = client
        .mock_auths(&[MockAuth {
            address: &market_owner,
            invoke: &MockAuthInvoke {
                contract: &reg_id,
                fn_name: "activate_policy",
                args: (&market_a, 2u32).into_val(&env),
                sub_invokes: &[],
            },
        }])
        .activate_policy(&market_a, &2);
    assert!(p2_active.active);

    let v1_hist = client.get_policy(&market_a, &1);
    assert!(!v1_hist.active);
    assert_eq!(v1_hist.min_income, 50_000_000_000);

    let active_now = client.get_active_policy(&market_a);
    assert_eq!(active_now.version, 2);
    assert_eq!(active_now.min_income, 90_000_000_000);
}

#[test]
fn rejects_invalid_bps_undercollateralized_policies_and_verifies_golden_hash() {
    let env = Env::default();
    let admin = Address::generate(&env);
    let reg_id = env.register(PolicyRegistry, (admin,));
    let client = PolicyRegistryClient::new(&env, &reg_id);
    env.mock_all_auths();

    let market_a_c = Address::from_string(&String::from_str(
        &env,
        "CB3ZYAKHDIVPYJ2UPSFLGR7E7FPKLUCPCS4JLWFFRWT3G7SMSUSNCK3K",
    ));
    let mut bad_dti = demo_terms();
    bad_dti.max_dti_bps = 10001;
    assert_eq!(
        client.try_publish_policy(&market_a_c, &bad_dti),
        Err(Ok(ZekCapError::InvalidTerms))
    );

    let mut bad_col = demo_terms();
    bad_col.collateral_bps = 30001;
    assert_eq!(
        client.try_publish_policy(&market_a_c, &bad_col),
        Err(Ok(ZekCapError::InvalidTerms))
    );

    // Undercollateralized: 100% collateral cannot cover 100% principal + 5% APR interest!
    let mut undercol = demo_terms();
    undercol.collateral_bps = 10000;
    assert_eq!(
        client.try_publish_policy(&market_a_c, &undercol),
        Err(Ok(ZekCapError::InvalidTerms))
    );

    // Even at 0% APR, collateral_bps < 100% (10_000) must be rejected; 10_000 at 0% APR succeeds
    let mut sub_100 = demo_terms();
    sub_100.apr_bps = 0;
    sub_100.collateral_bps = 9999;
    assert_eq!(
        client.try_publish_policy(&market_a_c, &sub_100),
        Err(Ok(ZekCapError::InvalidTerms))
    );
    let market_zero_apr = Address::generate(&env);
    let mut exact_100 = demo_terms();
    exact_100.apr_bps = 0;
    exact_100.collateral_bps = 10000;
    assert_eq!(
        client.publish_policy(&market_zero_apr, &exact_100).version,
        1
    );

    // Valid publish matches cross-language golden policyHashHex
    let valid = client.publish_policy(&market_a_c, &demo_terms());
    let expected_hash: [u8; 32] = [
        0x2f, 0x25, 0xe8, 0xaa, 0x8a, 0xac, 0x95, 0x23, 0xb9, 0x5d, 0x4c, 0x84, 0x19, 0x94, 0x87,
        0x46, 0x47, 0x5d, 0x44, 0xea, 0xd2, 0x9c, 0x58, 0x17, 0x6b, 0x64, 0xb4, 0xf5, 0xa2, 0x63,
        0xe6, 0x8d,
    ];
    assert_eq!(valid.hash.to_array(), expected_hash);
}
