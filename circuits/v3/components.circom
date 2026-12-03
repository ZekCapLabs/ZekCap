pragma circom 2.1.6;

include "../../node_modules/circomlib/circuits/poseidon.circom";
include "../../node_modules/circomlib/circuits/bitify.circom";
include "../../node_modules/circomlib/circuits/comparators.circom";

// Schema 3 credential leaf (ADR 0005). Every hash call has at most 5 inputs.
template CredentialLeafV3() {
    signal input secret_commitment;
    signal input salt;
    signal input income;
    signal input monthly_debt;
    signal input liquid_assets;
    signal input total_assets;
    signal input liabilities;
    signal input allowance;
    signal input relationship_start_epoch;
    signal input issuance_epoch;
    signal input expiry_epoch;
    signal input risk_flags;
    signal input schema_version;
    signal input owner;
    signal output leaf;

    schema_version === 3;

    component l1 = Poseidon(5);
    l1.inputs[0] <== 30;
    l1.inputs[1] <== secret_commitment;
    l1.inputs[2] <== salt;
    l1.inputs[3] <== income;
    l1.inputs[4] <== monthly_debt;

    component l2 = Poseidon(5);
    l2.inputs[0] <== 31;
    l2.inputs[1] <== liquid_assets;
    l2.inputs[2] <== total_assets;
    l2.inputs[3] <== liabilities;
    l2.inputs[4] <== allowance;

    component l3 = Poseidon(5);
    l3.inputs[0] <== 32;
    l3.inputs[1] <== relationship_start_epoch;
    l3.inputs[2] <== issuance_epoch;
    l3.inputs[3] <== expiry_epoch;
    l3.inputs[4] <== risk_flags;

    component l4 = Poseidon(3);
    l4.inputs[0] <== 34;
    l4.inputs[1] <== schema_version;
    l4.inputs[2] <== owner;

    component f = Poseidon(5);
    f.inputs[0] <== 35;
    f.inputs[1] <== l1.out;
    f.inputs[2] <== l2.out;
    f.inputs[3] <== l3.out;
    f.inputs[4] <== l4.out;
    leaf <== f.out;
}

// Same layout as `compute_tier_policy_hash` in crates/zekcap-sdk (tags 20..26).
template TierPolicyHashV3() {
    signal input market_binding;
    signal input tier_id;
    signal input version;
    signal input collateral_bps;
    signal input reserve_bps;
    signal input maintenance_bps;
    signal input apr_bps;
    signal input guarantee_apr_bps;
    signal input min_income;
    signal input max_dti_bps;
    signal input min_liquid;
    signal input min_net_assets;
    signal input min_relationship_days;
    signal input required_flags;
    signal input max_risk_ratio_bps;
    signal input haircut_bps;
    signal input max_loan_usd;
    signal input min_duration;
    signal input max_duration;
    signal input history_rule_version;
    signal input min_volume_usd;
    signal input min_count;
    signal output out;

    component h1 = Poseidon(5);
    h1.inputs[0] <== 20;
    h1.inputs[1] <== market_binding;
    h1.inputs[2] <== tier_id;
    h1.inputs[3] <== version;
    h1.inputs[4] <== collateral_bps;

    component h2 = Poseidon(5);
    h2.inputs[0] <== 21;
    h2.inputs[1] <== reserve_bps;
    h2.inputs[2] <== maintenance_bps;
    h2.inputs[3] <== apr_bps;
    h2.inputs[4] <== guarantee_apr_bps;

    component h3 = Poseidon(5);
    h3.inputs[0] <== 22;
    h3.inputs[1] <== min_income;
    h3.inputs[2] <== max_dti_bps;
    h3.inputs[3] <== min_liquid;
    h3.inputs[4] <== min_net_assets;

    component h4 = Poseidon(5);
    h4.inputs[0] <== 23;
    h4.inputs[1] <== min_relationship_days;
    h4.inputs[2] <== required_flags;
    h4.inputs[3] <== max_risk_ratio_bps;
    h4.inputs[4] <== haircut_bps;

    component h5 = Poseidon(5);
    h5.inputs[0] <== 24;
    h5.inputs[1] <== max_loan_usd;
    h5.inputs[2] <== min_duration;
    h5.inputs[3] <== max_duration;
    h5.inputs[4] <== history_rule_version;

    component h6 = Poseidon(5);
    h6.inputs[0] <== 25;
    h6.inputs[1] <== min_volume_usd;
    h6.inputs[2] <== min_count;
    h6.inputs[3] <== h1.out;
    h6.inputs[4] <== h2.out;

    component f = Poseidon(5);
    f.inputs[0] <== 26;
    f.inputs[1] <== h3.out;
    f.inputs[2] <== h4.out;
    f.inputs[3] <== h5.out;
    f.inputs[4] <== h6.out;
    out <== f.out;
}

template Bits(N) {
    signal input in;
    component b = Num2Bits(N);
    b.in <== in;
}

// a <= b for operands already range-checked to N bits.
template Le(N) {
    signal input a;
    signal input b;
    component c = LessEqThan(N);
    c.in[0] <== a;
    c.in[1] <== b;
    c.out === 1;
}

template NotZero() {
    signal input in;
    component z = IsZero();
    z.in <== in;
    z.out === 0;
}

// Every bit set in `required` must be set in `flags` (both 8-bit).
template FlagsCover() {
    signal input flags;
    signal input required;
    component f = Num2Bits(8);
    f.in <== flags;
    component r = Num2Bits(8);
    r.in <== required;
    for (var i = 0; i < 8; i++) {
        r.out[i] * (1 - f.out[i]) === 0;
    }
}

// Request-bound nullifier: secret, domain, market, wallet, amounts, policy, tier, term, quote
// window and history version all feed it, so one proof authorizes exactly one request.
template NullifierV3() {
    signal input subject_secret;
    signal input domain;
    signal input market_binding;
    signal input nonce;
    signal input borrower_binding;
    signal input principal;
    signal input policy_hash;
    signal input epoch;
    signal input tier_id;
    signal input duration;
    signal input quote_expiry;
    signal input history_version;
    signal input request_usd;
    signal input prior_risk_usd;
    signal input allowance_usd;
    signal input owner;
    signal output out;

    component n1 = Poseidon(5);
    n1.inputs[0] <== 40;
    n1.inputs[1] <== subject_secret;
    n1.inputs[2] <== domain;
    n1.inputs[3] <== market_binding;
    n1.inputs[4] <== nonce;

    component n2 = Poseidon(5);
    n2.inputs[0] <== 41;
    n2.inputs[1] <== borrower_binding;
    n2.inputs[2] <== principal;
    n2.inputs[3] <== policy_hash;
    n2.inputs[4] <== epoch;

    component n3 = Poseidon(5);
    n3.inputs[0] <== 42;
    n3.inputs[1] <== tier_id;
    n3.inputs[2] <== duration;
    n3.inputs[3] <== quote_expiry;
    n3.inputs[4] <== history_version;

    component n4 = Poseidon(5);
    n4.inputs[0] <== 43;
    n4.inputs[1] <== request_usd;
    n4.inputs[2] <== prior_risk_usd;
    n4.inputs[3] <== allowance_usd;
    n4.inputs[4] <== owner;

    component f = Poseidon(5);
    f.inputs[0] <== 44;
    f.inputs[1] <== n1.out;
    f.inputs[2] <== n2.out;
    f.inputs[3] <== n3.out;
    f.inputs[4] <== n4.out;
    out <== f.out;
}
