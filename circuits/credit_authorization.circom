pragma circom 2.1.6;

include "./components/encoding.circom";
include "./components/credential.circom";
include "./components/merkle.circom";
include "./components/eligibility.circom";
include "./components/nullifier.circom";

template CreditAuthorizationV1(DEPTH) {
    // Public inputs in exact canonical ABI order [0..10]:
    // 0: root, 1: credit_id, 2: allowance, 3: policy_hash, 4: amount,
    // 5: market_binding, 6: borrower_binding, 7: nonce, 8: nullifier, 9: epoch, 10: domain,
    // 11: owner (main wallet binding from the leaf, 0 = unbound demo passport, ADR 0003)
    signal input root;
    signal input credit_id;
    signal input allowance;
    signal input policy_hash;
    signal input amount;
    signal input market_binding;
    signal input borrower_binding;
    signal input nonce;
    signal input nullifier;
    signal input epoch;
    signal input domain;
    signal input owner;

    // Private credential witness
    signal input subject_secret;
    signal input salt;
    signal input income;
    signal input monthly_debt;
    signal input assets;
    signal input allowance_witness;
    signal input expiry_epoch;
    signal input schema_version;
    signal input merkle_siblings[DEPTH];
    signal input merkle_path_indices[DEPTH];
    signal input credit_domain;

    // Private policy witness constrained against public policy_hash
    signal input policy_version;
    signal input min_income;
    signal input max_dti_bps;
    signal input min_assets;
    signal input collateral_bps;
    signal input apr_bps;
    signal input duration_seconds;
    signal input max_principal;

    // Guard against zero-value degeneracies on core secret/binding inputs
    component nz_secret = NonZero();
    nz_secret.in <== subject_secret;
    component nz_market = NonZero();
    nz_market.in <== market_binding;
    component nz_borrower = NonZero();
    nz_borrower.in <== borrower_binding;
    component nz_nonce = NonZero();
    nz_nonce.in <== nonce;

    // 1. Secret commitment & credential leaf
    component com = SecretCommitmentV1();
    com.subject_secret <== subject_secret;

    component leafComp = CredentialLeafV1();
    leafComp.secret_commitment <== com.commitment;
    leafComp.salt <== salt;
    leafComp.income <== income;
    leafComp.monthly_debt <== monthly_debt;
    leafComp.assets <== assets;
    leafComp.allowance_witness <== allowance_witness;
    leafComp.expiry_epoch <== expiry_epoch;
    leafComp.schema_version <== schema_version;
    leafComp.owner <== owner;

    // 2. Depth-16 Merkle inclusion to public root
    component merkle = MerkleInclusion(DEPTH);
    merkle.leaf <== leafComp.leaf;
    for (var i = 0; i < DEPTH; i++) {
        merkle.path_siblings[i] <== merkle_siblings[i];
        merkle.path_indices[i] <== merkle_path_indices[i];
    }
    root === merkle.root;

    // 3. Recompute policy hash and constrain against public policy_hash
    component pHash = PolicyHashV1();
    pHash.market_binding <== market_binding;
    pHash.policy_version <== policy_version;
    pHash.min_income <== min_income;
    pHash.max_dti_bps <== max_dti_bps;
    pHash.min_assets <== min_assets;
    pHash.collateral_bps <== collateral_bps;
    pHash.apr_bps <== apr_bps;
    pHash.duration_seconds <== duration_seconds;
    pHash.max_principal <== max_principal;
    policy_hash === pHash.policy_hash;

    // 4. Financial eligibility & range checks
    component elig = EligibilityCheckV1();
    elig.income <== income;
    elig.monthly_debt <== monthly_debt;
    elig.assets <== assets;
    elig.allowance_witness <== allowance_witness;
    elig.expiry_epoch <== expiry_epoch;
    elig.allowance <== allowance;
    elig.amount <== amount;
    elig.epoch <== epoch;
    elig.policy_version <== policy_version;
    elig.min_income <== min_income;
    elig.max_dti_bps <== max_dti_bps;
    elig.min_assets <== min_assets;
    elig.collateral_bps <== collateral_bps;
    elig.apr_bps <== apr_bps;
    elig.duration_seconds <== duration_seconds;
    elig.max_principal <== max_principal;

    // 5. Proof domain, credit ID, and nullifier checks
    component nullCheck = DomainAndNullifierV1();
    nullCheck.subject_secret <== subject_secret;
    nullCheck.credit_domain <== credit_domain;
    nullCheck.domain <== domain;
    nullCheck.credit_id <== credit_id;
    nullCheck.market_binding <== market_binding;
    nullCheck.nonce <== nonce;
    nullCheck.borrower_binding <== borrower_binding;
    nullCheck.amount <== amount;
    nullCheck.policy_hash <== policy_hash;
    nullCheck.epoch <== epoch;
    nullCheck.nullifier <== nullifier;
}

component main {public [
    root,
    credit_id,
    allowance,
    policy_hash,
    amount,
    market_binding,
    borrower_binding,
    nonce,
    nullifier,
    epoch,
    domain,
    owner
]} = CreditAuthorizationV1(16);
