import { readFileSync } from "fs";
import { execFileSync } from "child_process";

const [, , artifactsPathArg, proofPathArg, publicPathArg] = process.argv;
if (!artifactsPathArg || !proofPathArg || !publicPathArg) {
  console.error(
    "Usage: node m0-verify-testnet.mjs <caatinga.artifacts.json> <proof.json> <public.json>"
  );
  process.exit(1);
}

const artifacts = JSON.parse(readFileSync(artifactsPathArg, "utf8"));
const verifierId = artifacts?.networks?.testnet?.contracts?.zkVerifier?.contractId;
if (!verifierId) {
  throw new Error("Missing zkVerifier contractId in caatinga.artifacts.json");
}

const proof = JSON.parse(readFileSync(proofPathArg, "utf8"));
const pubSignals = JSON.parse(readFileSync(publicPathArg, "utf8"));

const be32 = (dec) => BigInt(dec).toString(16).padStart(64, "0");
const g1Hex = (p) => be32(p[0]) + be32(p[1]);
const g2Hex = (p) =>
  be32(p[0][1]) + be32(p[0][0]) + be32(p[1][1]) + be32(p[1][0]);

const validProofArg = JSON.stringify({
  a: g1Hex(proof.pi_a),
  b: g2Hex(proof.pi_b),
  c: g1Hex(proof.pi_c),
});
const validSignalsArg = JSON.stringify(pubSignals.map((s) => be32(s)));

// Flip last bit of signal 0 for tampered proof rejection test (still < R_BE)
const badSig0 = (BigInt(pubSignals[0]) ^ 1n).toString();
const tamperedSignalsArg = JSON.stringify([badSig0, ...pubSignals.slice(1)].map((s) => be32(s)));

// Non-canonical scalar (signal + r) test
const BN254_R = 21888242871839275222246405745257275088548364400416034343698204186575808495617n;
const nonCanonSig1 = (BigInt(pubSignals[1]) + BN254_R).toString();
const nonCanonSignalsArg = JSON.stringify([pubSignals[0], nonCanonSig1].map((s) => be32(s)));

function invokeVerify(label, proofJson, signalsJson) {
  const args = [
    "contract",
    "invoke",
    "--id",
    verifierId,
    "--source-account",
    "zekcap-deployer",
    "--network",
    "testnet",
    "--send=yes",
    "--",
    "verify",
    "--proof",
    proofJson,
    "--pub_signals",
    signalsJson,
  ];
  console.log(`\n=== ${label} ===`);
  try {
    const out = execFileSync("stellar", args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    console.log(out.trim());
    return { ok: true, output: out.trim() };
  } catch (err) {
    const msg = `${err.stdout || ""}\n${err.stderr || ""}`.trim();
    console.log(msg);
    return { ok: false, error: msg };
  }
}

const validOut = invokeVerify("VALID PROOF (expect true)", validProofArg, validSignalsArg);
if (!validOut.ok || validOut.output !== "true") {
  throw new Error(`Expected valid proof to return true, got: ${JSON.stringify(validOut)}`);
}

const tamperedOut = invokeVerify(
  "TAMPERED SIGNAL (expect false on-chain)",
  validProofArg,
  tamperedSignalsArg
);
if (!tamperedOut.ok || tamperedOut.output !== "false") {
  throw new Error(`Expected tampered signal to return false on-chain, got: ${JSON.stringify(tamperedOut)}`);
}

const nonCanonOut = invokeVerify(
  "NON-CANONICAL n+r SIGNAL (expect Contract Error rejection)",
  validProofArg,
  nonCanonSignalsArg
);
if (nonCanonOut.ok && nonCanonOut.output === "true") {
  throw new Error("CRITICAL: non-canonical n+r scalar was accepted!");
}

console.log("\nSUMMARY:", { verifierId, validOut, tamperedOut, nonCanonOut });
