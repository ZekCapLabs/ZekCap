pragma circom 2.1.6;

include "../../node_modules/circomlib/circuits/poseidon.circom";
include "../../node_modules/circomlib/circuits/bitify.circom";
include "../../node_modules/circomlib/circuits/comparators.circom";

template NonZero() {
    signal input in;
    component isz = IsZero();
    isz.in <== in;
    isz.out === 0;
}

template RangeCheck(BITS) {
    signal input in;
    component bits = Num2Bits(BITS);
    bits.in <== in;
}

template PolicyHashV1() {
    signal input market_binding;
    signal input policy_version;
    signal input min_income;
    signal input max_dti_bps;
    signal input min_assets;
    signal input collateral_bps;
    signal input apr_bps;
    signal input duration_seconds;
    signal input max_principal;
    signal output policy_hash;

    var TAG_POLICY_1 = 9;
    var TAG_POLICY_2 = 10;
    var TAG_POLICY_3 = 11;
    var TAG_POLICY_FINAL = 12;

    component hA = Poseidon(4);
    hA.inputs[0] <== TAG_POLICY_1;
    hA.inputs[1] <== market_binding;
    hA.inputs[2] <== policy_version;
    hA.inputs[3] <== min_income;

    component hB = Poseidon(5);
    hB.inputs[0] <== TAG_POLICY_2;
    hB.inputs[1] <== max_dti_bps;
    hB.inputs[2] <== min_assets;
    hB.inputs[3] <== collateral_bps;
    hB.inputs[4] <== apr_bps;

    component hC = Poseidon(3);
    hC.inputs[0] <== TAG_POLICY_3;
    hC.inputs[1] <== duration_seconds;
    hC.inputs[2] <== max_principal;

    component hFinal = Poseidon(4);
    hFinal.inputs[0] <== TAG_POLICY_FINAL;
    hFinal.inputs[1] <== hA.out;
    hFinal.inputs[2] <== hB.out;
    hFinal.inputs[3] <== hC.out;

    policy_hash <== hFinal.out;
}
