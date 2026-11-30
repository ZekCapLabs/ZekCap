import { readFileSync } from "fs";

const [, , proofPath, publicPath] = process.argv;
if (!proofPath || !publicPath) {
  console.error("Usage: node m0-encode-proof.mjs <proof.json> <public.json>");
  process.exit(1);
}

const proof = JSON.parse(readFileSync(proofPath, "utf8"));
const pubSignals = JSON.parse(readFileSync(publicPath, "utf8"));

const be32 = (dec) => BigInt(dec).toString(16).padStart(64, "0");
const g1Hex = (p) => be32(p[0]) + be32(p[1]);
const g2Hex = (p) =>
  be32(p[0][1]) + be32(p[0][0]) + be32(p[1][1]) + be32(p[1][0]);

const encodedProof = {
  a: g1Hex(proof.pi_a),
  b: g2Hex(proof.pi_b),
  c: g1Hex(proof.pi_c),
};
const encodedSignals = pubSignals.map((s) => be32(s));

console.log(JSON.stringify({ proof: encodedProof, pub_signals: encodedSignals }, null, 2));
