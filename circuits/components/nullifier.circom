pragma circom 2.1.6;

include "../../node_modules/circomlib/circuits/poseidon.circom";

template DomainAndNullifierV1() {
    signal input subject_secret;
    signal input credit_domain;
    signal input domain;
    signal input credit_id;
    signal input market_binding;
    signal input nonce;
    signal input borrower_binding;
    signal input amount;
    signal input policy_hash;
    signal input epoch;
    signal input nullifier;

    var TAG_CREDIT = 5;
    var TAG_NULL_1 = 6;
    var TAG_NULL_2 = 7;
    var TAG_NULL_FINAL = 8;
    var TAG_PROOF_DOMAIN = 13;
    var CIRCUIT_VERSION_V1_NUM = 1;

    // Derive proof_domain from stable credit_domain so credit_domain cannot be spoofed
    component hDom = Poseidon(3);
    hDom.inputs[0] <== TAG_PROOF_DOMAIN;
    hDom.inputs[1] <== CIRCUIT_VERSION_V1_NUM;
    hDom.inputs[2] <== credit_domain;
    domain === hDom.out;

    // Derive credit_id
    component hCid = Poseidon(3);
    hCid.inputs[0] <== TAG_CREDIT;
    hCid.inputs[1] <== subject_secret;
    hCid.inputs[2] <== credit_domain;
    credit_id === hCid.out;

    // Derive 2-layer replay-resistant nullifier (<= 5 inputs per call)
    component nLeft = Poseidon(5);
    nLeft.inputs[0] <== TAG_NULL_1;
    nLeft.inputs[1] <== subject_secret;
    nLeft.inputs[2] <== domain;
    nLeft.inputs[3] <== market_binding;
    nLeft.inputs[4] <== nonce;

    component nRight = Poseidon(5);
    nRight.inputs[0] <== TAG_NULL_2;
    nRight.inputs[1] <== borrower_binding;
    nRight.inputs[2] <== amount;
    nRight.inputs[3] <== policy_hash;
    nRight.inputs[4] <== epoch;

    component nFinal = Poseidon(3);
    nFinal.inputs[0] <== TAG_NULL_FINAL;
    nFinal.inputs[1] <== nLeft.out;
    nFinal.inputs[2] <== nRight.out;

    nullifier === nFinal.out;
}
