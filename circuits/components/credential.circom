pragma circom 2.1.6;

include "../../node_modules/circomlib/circuits/poseidon.circom";
include "../../node_modules/circomlib/circuits/bitify.circom";

template SecretCommitmentV1() {
    signal input subject_secret;
    signal output commitment;

    var TAG_SECRET = 1;

    component h = Poseidon(2);
    h.inputs[0] <== TAG_SECRET;
    h.inputs[1] <== subject_secret;
    commitment <== h.out;
}

template CredentialLeafV1() {
    signal input secret_commitment;
    signal input salt;
    signal input income;
    signal input monthly_debt;
    signal input assets;
    signal input allowance_witness;
    signal input expiry_epoch;
    signal input schema_version;
    // address_binding of the main wallet, 0 for an unbound demo passport (ADR 0003)
    signal input owner;
    signal output leaf;

    var TAG_LEAF_1 = 2;
    var TAG_LEAF_2 = 3;
    var TAG_LEAF_FINAL = 4;
    var EXPECTED_SCHEMA_VERSION = 2;

    schema_version === EXPECTED_SCHEMA_VERSION;

    component left = Poseidon(5);
    left.inputs[0] <== TAG_LEAF_1;
    left.inputs[1] <== secret_commitment;
    left.inputs[2] <== salt;
    left.inputs[3] <== income;
    left.inputs[4] <== monthly_debt;

    component right = Poseidon(5);
    right.inputs[0] <== TAG_LEAF_2;
    right.inputs[1] <== assets;
    right.inputs[2] <== allowance_witness;
    right.inputs[3] <== expiry_epoch;
    right.inputs[4] <== schema_version;

    component finalH = Poseidon(4);
    finalH.inputs[0] <== TAG_LEAF_FINAL;
    finalH.inputs[1] <== left.out;
    finalH.inputs[2] <== right.out;
    finalH.inputs[3] <== owner;

    leaf <== finalH.out;
}
