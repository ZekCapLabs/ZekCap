import { createHash, randomBytes } from "crypto";
import { execFileSync } from "child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "fs";
import { dirname, resolve } from "path";
import * as snarkjs from "snarkjs";

const PTAU_PATH = resolve("circuits/ptau/ppot_0080_14.ptau");
const PTAU_URL =
  "https://pse-trusted-setup-ppot.s3.eu-central-1.amazonaws.com/pot28_0080/ppot_0080_14.ptau";
const EXPECTED_PTAU_SHA256 =
  "3ca1149e9349b22b0ee0649399cfb787677129b7b1189d1899fc0d615d9583db";
const CIRCUIT_PATH = resolve("circuits/credit_authorization_v3.circom");
const BUILD_DIR = resolve("circuits/build-v3");
const ARTIFACTS_DIR = resolve("circuits/artifacts-v3");
const WEB_ARTIFACTS_DIR = resolve("apps/web/public/artifacts/v3");

function sha256File(filePath) {
  return createHash("sha256").update(readFileSync(filePath)).digest("hex");
}

function makeLogger(prefix) {
  return {
    info: (msg) => console.log(`[${prefix}] ${msg}`),
    warn: (msg) => console.warn(`[${prefix}] WARN: ${msg}`),
    error: (msg) => console.error(`[${prefix}] ERROR: ${msg}`),
    debug: () => {},
  };
}

async function ensurePtau() {
  if (!existsSync(PTAU_PATH)) {
    mkdirSync(dirname(PTAU_PATH), { recursive: true });
    console.log(`[ptau] Missing ${PTAU_PATH}; downloading PSE ppot_0080_14.ptau...`);
    const res = await fetch(PTAU_URL);
    if (!res.ok) {
      throw new Error(
        `Failed to download ppot_0080_14.ptau from ${PTAU_URL} (HTTP ${res.status})`
      );
    }
    const buf = Buffer.from(await res.arrayBuffer());
    const downloadedHash = createHash("sha256").update(buf).digest("hex");
    if (downloadedHash !== EXPECTED_PTAU_SHA256) {
      throw new Error(
        `Downloaded PTAU SHA-256 mismatch! expected=${EXPECTED_PTAU_SHA256}, actual=${downloadedHash}`
      );
    }
    writeFileSync(PTAU_PATH, buf);
    console.log(`[ptau] Verified & saved ${PTAU_PATH} (${buf.length} bytes).`);
    return downloadedHash;
  }

  const actualPtauHash = sha256File(PTAU_PATH);
  if (actualPtauHash !== EXPECTED_PTAU_SHA256) {
    throw new Error(
      `PTAU SHA-256 mismatch! expected=${EXPECTED_PTAU_SHA256}, actual=${actualPtauHash}`
    );
  }
  console.log(`[ptau] Verified ppot_0080_14.ptau SHA-256: ${actualPtauHash}`);
  return actualPtauHash;
}

async function main() {
  const actualPtauHash = await ensurePtau();
  if (process.argv.includes("--check-ptau")) {
    return;
  }

  mkdirSync(BUILD_DIR, { recursive: true });
  mkdirSync(ARTIFACTS_DIR, { recursive: true });
  mkdirSync(WEB_ARTIFACTS_DIR, { recursive: true });

  console.log("[circom] Compiling circuits/credit_authorization_v3.circom (--O2 -p bn128)...");
  const compileOut = execFileSync(
    "circom",
    [CIRCUIT_PATH, "--r1cs", "--wasm", "--sym", "-p", "bn128", "--O2", "-o", BUILD_DIR],
    { encoding: "utf8" }
  );
  console.log(compileOut.trim());

  const r1csPath = resolve(BUILD_DIR, "credit_authorization_v3.r1cs");
  const symPath = resolve(BUILD_DIR, "credit_authorization_v3.sym");
  const wasmPath = resolve(BUILD_DIR, "credit_authorization_v3_js/credit_authorization_v3.wasm");
  const zkey0Path = resolve(BUILD_DIR, "credit_authorization_v3_0000.zkey");
  const zkeyFinalPath = resolve(ARTIFACTS_DIR, "credit_authorization_v3_final.zkey");
  const vkPath = resolve(ARTIFACTS_DIR, "verification_key.json");
  const publicWasmPath = resolve(ARTIFACTS_DIR, "credit_authorization_v3.wasm");

  // Public signals occupy .sym lines 1..18 in declaration order.
  const expectedSignals = [
    "root", "credit_id", "owner", "allowance_usd", "policy_hash", "tier_id", "market_binding",
    "borrower_binding", "principal", "request_usd", "prior_risk_usd", "duration", "quote_expiry",
    "nonce", "nullifier", "epoch", "domain", "history_version",
  ].map((n) => `main.${n}`);
  const symLines = readFileSync(symPath, "utf8").trim().split(String.fromCharCode(10)).map((l) => l.trim()).slice(0, 18);
  const actualSignals = symLines.map((line) => line.split(",")[3]?.trim());
  if (JSON.stringify(actualSignals) !== JSON.stringify(expectedSignals)) {
    throw new Error(
      `Public signal order mismatch! Expected ${JSON.stringify(expectedSignals)}, got ${JSON.stringify(actualSignals)}`
    );
  }
  console.log("[sym] Verified the 18 public signals in order.");

  console.log("[snarkjs] Running Phase 2 Groth16 setup...");
  const logger = makeLogger("snarkjs");
  await snarkjs.zKey.newZKey(r1csPath, PTAU_PATH, zkey0Path, logger);

  const ephemeralEntropy = randomBytes(64).toString("hex");
  const contributorName = `zekcap-v3-demo-ceremony-${new Date().toISOString().slice(0, 10)}`;
  console.log(`[snarkjs] Contributing ephemeral Phase 2 entropy (${contributorName})...`);
  await snarkjs.zKey.contribute(
    zkey0Path,
    zkeyFinalPath,
    contributorName,
    ephemeralEntropy,
    logger
  );
  // Remove intermediate setup file immediately
  rmSync(zkey0Path, { force: true });

  console.log("[snarkjs] Verifying final .zkey against .r1cs and .ptau...");
  const verified = await snarkjs.zKey.verifyFromR1cs(r1csPath, PTAU_PATH, zkeyFinalPath, logger);
  if (!verified) {
    throw new Error("CRITICAL: zKey.verifyFromR1cs returned false!");
  }

  console.log("[snarkjs] Exporting verification_key.json...");
  const vKey = await snarkjs.zKey.exportVerificationKey(zkeyFinalPath, logger);
  if (vKey.nPublic !== 18 || vKey.IC.length !== 19) {
    throw new Error(`Unexpected VK dimensions: nPublic=${vKey.nPublic}, IC=${vKey.IC?.length}`);
  }
  writeFileSync(vkPath, JSON.stringify(vKey, null, 2));

  copyFileSync(wasmPath, publicWasmPath);
  // Mirror runtime browser artifacts into apps/web/public/artifacts
  copyFileSync(publicWasmPath, resolve(WEB_ARTIFACTS_DIR, "credit_authorization_v3.wasm"));
  copyFileSync(zkeyFinalPath, resolve(WEB_ARTIFACTS_DIR, "credit_authorization_v3_final.zkey"));
  writeFileSync(
    resolve(WEB_ARTIFACTS_DIR, "verification_key.json"),
    JSON.stringify(vKey, null, 2)
  );

  // Extract constraint summary via snarkjs r1cs info equivalent from file output
  const constraintsMatch = compileOut.match(/non-linear constraints:\s*(\d+)/i);
  const nonLinearConstraints = constraintsMatch ? Number(constraintsMatch[1]) : null;

  const manifest = {
    circuitName: "CreditAuthorizationV3",
    circuitVersion: 3,
    curve: "bn128",
    protocol: "groth16",
    merkleDepth: 16,
    nonLinearConstraints,
    nPublic: 18,
    publicSignalNames: expectedSignals.map((s) => s.replace(/^main\./, "")),
    ceremony: {
      ptauFile: "ppot_0080_14.ptau",
      ptauSha256: actualPtauHash,
      contributor: contributorName,
      zkeyVerified: true,
      note: "Single-party demo ceremony; NOT a production multi-party setup.",
    },
    artifacts: {
      wasm: {
        path: "credit_authorization_v3.wasm",
        bytes: statSync(publicWasmPath).size,
        sha256: sha256File(publicWasmPath),
      },
      zkey: {
        path: "credit_authorization_v3_final.zkey",
        bytes: statSync(zkeyFinalPath).size,
        sha256: sha256File(zkeyFinalPath),
      },
      verificationKey: {
        path: "verification_key.json",
        bytes: statSync(vkPath).size,
        sha256: sha256File(vkPath),
      },
      r1cs: {
        bytes: statSync(r1csPath).size,
        sha256: sha256File(r1csPath),
      },
    },
    generatedAt: new Date().toISOString(),
  };

  writeFileSync(resolve(ARTIFACTS_DIR, "manifest.json"), JSON.stringify(manifest, null, 2));
  writeFileSync(
    resolve(WEB_ARTIFACTS_DIR, "manifest.json"),
    JSON.stringify(manifest, null, 2)
  );

  console.log("[manifest] Build & ceremony complete:", JSON.stringify(manifest.artifacts, null, 2));
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
