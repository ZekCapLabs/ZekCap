use soroban_sdk::{
    testutils::{Address as _, MockAuth, MockAuthInvoke},
    Address, BytesN, Env, IntoVal,
};
use zekcap_protocol_types::{RootStatus, ZekCapError, BN254_FR_MODULUS_BE};

use crate::{CredentialRegistry, CredentialRegistryClient};

fn sample_root(env: &Env, byte: u8) -> BytesN<32> {
    let mut b = [0u8; 32];
    b[31] = byte;
    b[0] = 0x10;
    BytesN::from_array(env, &b)
}

#[test]
fn publishes_rotates_and_retires_prior_roots_with_explicit_auth() {
    let env = Env::default();
    let admin = Address::generate(&env);
    let issuer = Address::generate(&env);
    let stranger = Address::generate(&env);

    let reg_id = env.register(CredentialRegistry, (admin.clone(),));
    let client = CredentialRegistryClient::new(&env, &reg_id);

    // Explicit auth: non-admin cannot set_issuer
    assert!(client
        .mock_auths(&[MockAuth {
            address: &stranger,
            invoke: &MockAuthInvoke {
                contract: &reg_id,
                fn_name: "set_issuer",
                args: (&issuer, true).into_val(&env),
                sub_invokes: &[],
            },
        }])
        .try_set_issuer(&issuer, &true)
        .is_err());

    // Admin authorizes issuer
    client
        .mock_auths(&[MockAuth {
            address: &admin,
            invoke: &MockAuthInvoke {
                contract: &reg_id,
                fn_name: "set_issuer",
                args: (&issuer, true).into_val(&env),
                sub_invokes: &[],
            },
        }])
        .set_issuer(&issuer, &true);

    let root1 = sample_root(&env, 1);
    let root2 = sample_root(&env, 2);

    // Unauthorized issuer rejected
    assert_eq!(
        client
            .mock_auths(&[MockAuth {
                address: &stranger,
                invoke: &MockAuthInvoke {
                    contract: &reg_id,
                    fn_name: "publish_root",
                    args: (&stranger, &root1, 1u32, 100u64, 200u64).into_val(&env),
                    sub_invokes: &[],
                },
            }])
            .try_publish_root(&stranger, &root1, &1, &100, &200),
        Err(Ok(ZekCapError::Unauthorized))
    );

    // Zero root & non-canonical root rejected
    assert_eq!(
        client
            .mock_auths(&[MockAuth {
                address: &issuer,
                invoke: &MockAuthInvoke {
                    contract: &reg_id,
                    fn_name: "publish_root",
                    args: (
                        &issuer,
                        &BytesN::from_array(&env, &[0u8; 32]),
                        1u32,
                        100u64,
                        200u64
                    )
                        .into_val(&env),
                    sub_invokes: &[],
                },
            }])
            .try_publish_root(
                &issuer,
                &BytesN::from_array(&env, &[0u8; 32]),
                &1,
                &100,
                &200
            ),
        Err(Ok(ZekCapError::InvalidEncoding))
    );
    assert_eq!(
        client
            .mock_auths(&[MockAuth {
                address: &issuer,
                invoke: &MockAuthInvoke {
                    contract: &reg_id,
                    fn_name: "publish_root",
                    args: (
                        &issuer,
                        &BytesN::from_array(&env, &BN254_FR_MODULUS_BE),
                        1u32,
                        100u64,
                        200u64
                    )
                        .into_val(&env),
                    sub_invokes: &[],
                },
            }])
            .try_publish_root(
                &issuer,
                &BytesN::from_array(&env, &BN254_FR_MODULUS_BE),
                &1,
                &100,
                &200
            ),
        Err(Ok(ZekCapError::InvalidEncoding))
    );

    // Publish root1 v1
    client
        .mock_auths(&[MockAuth {
            address: &issuer,
            invoke: &MockAuthInvoke {
                contract: &reg_id,
                fn_name: "publish_root",
                args: (&issuer, &root1, 1u32, 100u64, 200u64).into_val(&env),
                sub_invokes: &[],
            },
        }])
        .publish_root(&issuer, &root1, &1, &100, &200);

    assert!(client.is_active(&root1, &100));
    assert!(client.is_active(&root1, &200));
    assert!(!client.is_active(&root1, &99));
    assert!(!client.is_active(&root1, &201));

    // Rotate to root2 v2 -> retires root1 immediately
    client
        .mock_auths(&[MockAuth {
            address: &issuer,
            invoke: &MockAuthInvoke {
                contract: &reg_id,
                fn_name: "rotate_root",
                args: (&issuer, &root2, 2u32, 150u64, 300u64).into_val(&env),
                sub_invokes: &[],
            },
        }])
        .rotate_root(&issuer, &root2, &2, &150, &300);

    assert!(!client.is_active(&root1, &160));
    assert_eq!(client.get_root(&root1).status, RootStatus::Retired);
    assert!(client.is_active(&root2, &160));

    // Reactivation of retired root1 or duplicate version blocked
    assert_eq!(
        client
            .mock_auths(&[MockAuth {
                address: &issuer,
                invoke: &MockAuthInvoke {
                    contract: &reg_id,
                    fn_name: "publish_root",
                    args: (&issuer, &root1, 3u32, 160u64, 400u64).into_val(&env),
                    sub_invokes: &[],
                },
            }])
            .try_publish_root(&issuer, &root1, &3, &160, &400),
        Err(Ok(ZekCapError::InvalidState))
    );
    assert_eq!(
        client
            .mock_auths(&[MockAuth {
                address: &issuer,
                invoke: &MockAuthInvoke {
                    contract: &reg_id,
                    fn_name: "publish_root",
                    args: (&issuer, &sample_root(&env, 3), 2u32, 160u64, 400u64).into_val(&env),
                    sub_invokes: &[],
                },
            }])
            .try_publish_root(&issuer, &sample_root(&env, 3), &2, &160, &400),
        Err(Ok(ZekCapError::InvalidState))
    );
}

#[test]
fn prevents_cross_issuer_revocation_and_fails_closed_when_disabled_or_paused() {
    let env = Env::default();
    let admin = Address::generate(&env);
    let issuer1 = Address::generate(&env);
    let issuer2 = Address::generate(&env);

    let reg_id = env.register(CredentialRegistry, (admin.clone(),));
    let client = CredentialRegistryClient::new(&env, &reg_id);

    env.mock_all_auths();
    client.set_issuer(&issuer1, &true);
    client.set_issuer(&issuer2, &true);

    let root1 = sample_root(&env, 10);
    client.publish_root(&issuer1, &root1, &1, &100, &500);

    // Another authorized issuer CANNOT revoke issuer1's root
    assert_eq!(
        client.try_revoke_root(&issuer2, &root1),
        Err(Ok(ZekCapError::Unauthorized))
    );

    // Pausing disables active check immediately; unpausing restores
    client.set_paused(&true);
    assert!(!client.is_active(&root1, &250));
    client.set_paused(&false);
    assert!(client.is_active(&root1, &250));

    // Disabling issuer immediately fails closed on their active root
    client.set_issuer(&issuer1, &false);
    assert!(!client.is_active(&root1, &250));
    client.set_issuer(&issuer1, &true);

    // Issuer1 revokes own root -> fail closed permanently
    client.revoke_root(&issuer1, &root1);
    assert!(!client.is_active(&root1, &250));
    assert_eq!(client.try_active_root(), Err(Ok(ZekCapError::InactiveRoot)));
    assert_eq!(client.get_root(&root1).status, RootStatus::Revoked);

    // Missing root fails closed cleanly
    assert!(!client.is_active(&sample_root(&env, 99), &250));
}
