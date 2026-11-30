pragma circom 2.1.6;

include "../../node_modules/circomlib/circuits/poseidon.circom";

template M0Spike() {
    signal input secret;
    signal input pub_val;
    signal output commitment;

    component hasher = Poseidon(2);
    hasher.inputs[0] <== secret;
    hasher.inputs[1] <== pub_val;
    commitment <== hasher.out;
}

component main {public [pub_val]} = M0Spike();
