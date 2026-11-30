pragma circom 2.1.6;

include "../../node_modules/circomlib/circuits/poseidon.circom";

template DualMux() {
    signal input in[2];
    signal input s;
    signal output out[2];

    s * (s - 1) === 0;
    out[0] <== (in[1] - in[0]) * s + in[0];
    out[1] <== (in[0] - in[1]) * s + in[1];
}

template MerkleInclusion(DEPTH) {
    signal input leaf;
    signal input path_siblings[DEPTH];
    signal input path_indices[DEPTH];
    signal output root;

    component selectors[DEPTH];
    component hashers[DEPTH];

    signal cur[DEPTH + 1];
    cur[0] <== leaf;

    for (var i = 0; i < DEPTH; i++) {
        selectors[i] = DualMux();
        selectors[i].in[0] <== cur[i];
        selectors[i].in[1] <== path_siblings[i];
        selectors[i].s <== path_indices[i];

        hashers[i] = Poseidon(2);
        hashers[i].inputs[0] <== selectors[i].out[0];
        hashers[i].inputs[1] <== selectors[i].out[1];
        cur[i + 1] <== hashers[i].out;
    }

    root <== cur[DEPTH];
}
