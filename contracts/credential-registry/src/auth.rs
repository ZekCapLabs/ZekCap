use soroban_sdk::{Address, BytesN, Env};
use zekcap_protocol_types::ZekCapError;

use crate::storage;

pub fn require_admin(env: &Env) -> Result<Address, ZekCapError> {
    let admin = storage::get_admin(env)?;
    admin.require_auth();
    Ok(admin)
}

pub fn require_authorized_issuer(env: &Env, issuer: &Address) -> Result<(), ZekCapError> {
    issuer.require_auth();
    if !storage::is_issuer(env, issuer) {
        return Err(ZekCapError::Unauthorized);
    }
    Ok(())
}

pub fn require_admin_or_issuer(
    env: &Env,
    caller: &Address,
    record_issuer: &Address,
) -> Result<(), ZekCapError> {
    let admin = storage::get_admin(env)?;
    caller.require_auth();
    if *caller == admin || *caller == *record_issuer {
        Ok(())
    } else {
        Err(ZekCapError::Unauthorized)
    }
}

pub fn validate_root_candidate(
    root: &BytesN<32>,
    valid_from: u64,
    valid_until: u64,
) -> Result<(), ZekCapError> {
    if storage::is_zero_bytes32(root) || !zekcap_protocol_types::is_canonical_bn254_fr(root) {
        return Err(ZekCapError::InvalidEncoding);
    }
    if valid_from > valid_until {
        return Err(ZekCapError::InvalidTerms);
    }
    Ok(())
}
