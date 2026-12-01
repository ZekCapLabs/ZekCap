import { createHash } from "crypto";
import { execFileSync } from "child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "fs";
import { join, resolve } from "path";

function sha256File(pathStr: string): string {
  return createHash("sha256").update(readFileSync(pathStr)).digest("hex");
}

function collectFiles(dir: string, exts: string[]): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === ".next" || name === "target" || name === "bindings") {
      continue;
    }
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) {
      out.push(...collectFiles(full, exts));
    } else if (exts.some((e) => full.endsWith(e))) {
      out.push(full);
    }
  }
  return out;
}

async function main() {
  const offlineMode = process.argv.includes("--offline");
  const artifactsManifestPath = resolve("circuits/artifacts/manifest.json");
  const webManifestPath = resolve("apps/web/public/artifacts/manifest.json");
  if (!existsSync(artifactsManifestPath)) {
    throw new Error(`Missing circuit manifest: ${artifactsManifestPath}`);
  }
  const manifest = JSON.parse(readFileSync(artifactsManifestPath, "utf8"));

  // Verify ZK artifact checksums in circuits/artifacts & apps/web/public/artifacts
  for (const dir of [resolve("circuits/artifacts"), resolve("apps/web/public/artifacts")]) {
    const wasmFile = join(dir, manifest.artifacts.wasm.path);
    const zkeyFile = join(dir, manifest.artifacts.zkey.path);
    const vkFile = join(dir, manifest.artifacts.verificationKey.path);
    for (const [label, file, expected] of [
      ["wasm", wasmFile, manifest.artifacts.wasm.sha256],
      ["zkey", zkeyFile, manifest.artifacts.zkey.sha256],
      ["verificationKey", vkFile, manifest.artifacts.verificationKey.sha256],
    ] as const) {
      if (!existsSync(file)) throw new Error(`Missing ${label} in ${dir}: ${file}`);
      const actual = sha256File(file);
      if (actual !== expected) {
        throw new Error(`Checksum mismatch for ${file}: expected=${expected}, actual=${actual}`);
      }
    }
    // Check WASM magic header 0x00 0x61 0x73 0x6d
    const magic = readFileSync(wasmFile).subarray(0, 4);
    if (!magic.equals(Buffer.from([0x00, 0x61, 0x73, 0x6d]))) {
      throw new Error(`Invalid WASM magic bytes in ${wasmFile}`);
    }
  }
  console.log("[verify] All ZK circuit WASM/zkey/VK artifacts match SHA-256 manifest.");

  // Verify bundled 3D WebGL point-cloud model manifest, SHA-256 checksum, byte size & glTF magic
  const modelManifestPath = resolve("apps/web/public/models/manifest.json");
  if (!existsSync(modelManifestPath)) {
    throw new Error(`Missing 3D hero model manifest: ${modelManifestPath}`);
  }
  const modelManifest = JSON.parse(readFileSync(modelManifestPath, "utf8")) as {
    model: string;
    path: string;
    bytes: number;
    sha256: string;
  };
  const modelGlbPath = join(resolve("apps/web/public/models"), modelManifest.path);
  if (!existsSync(modelGlbPath)) {
    throw new Error(`Missing bundled 3D model binary: ${modelGlbPath}`);
  }
  const glbBytes = readFileSync(modelGlbPath);
  if (glbBytes.length !== modelManifest.bytes) {
    throw new Error(
      `Model byte size mismatch for ${modelGlbPath}: expected=${modelManifest.bytes}, actual=${glbBytes.length}`
    );
  }
  const actualGlbSha = sha256File(modelGlbPath);
  if (actualGlbSha !== modelManifest.sha256) {
    throw new Error(
      `Model SHA-256 mismatch for ${modelGlbPath}: expected=${modelManifest.sha256}, actual=${actualGlbSha}`
    );
  }
  if (!glbBytes.subarray(0, 4).equals(Buffer.from("glTF", "ascii"))) {
    throw new Error(`Invalid binary glTF magic bytes in ${modelGlbPath}`);
  }
  console.log(
    `[verify] Bundled 3D model '${modelManifest.path}' (${glbBytes.length} bytes) matches SHA-256 manifest.`
  );

  const passportsRaw = readFileSync(resolve("deployments/testnet/demo-passports.json"), "utf8");
  if (readFileSync(resolve("apps/web/public/deployments/demo-passports.json"), "utf8") !== passportsRaw) {
    throw new Error("Published demo passports differ between deployments/ and apps/web/public.");
  }
  const demo = JSON.parse(passportsRaw) as { passports: { envelope: { subjectRef: string } }[] };
  if (demo.passports.some((p) => !p.envelope.subjectRef.startsWith("public-demo-"))) {
    throw new Error("demo-passports.json contains a credential that is not a public demo passport!");
  }
  console.log(`[verify] ${demo.passports.length} public demo passports match and hold no other credential.`);

  // Check zero hardcoded C... contract IDs in runtime scripts/ & apps/ (excluding frozen test-vector generators)
  const SKIP_HARDCODE_SCAN = new Set([
    "gen-golden-vectors.ts",
    "gen-rust-v1-vectors.ts",
    "m0-verify-testnet.mjs",
  ]);
  const filesToScan = [
    ...collectFiles(resolve("scripts"), [".ts", ".mjs"]).filter(
      (p) => !SKIP_HARDCODE_SCAN.has(p.split(/[\\/]/).pop() ?? "")
    ),
    ...collectFiles(resolve("apps/web"), [".ts", ".tsx"]),
  ];
  const contractIdRegex = /C[A-Z2-7]{55}/g;
  // Allowlist known protocol constant: Testnet Native XLM SAC only if used as network constant
  const ALLOW_NATIVE_XLM_SAC = new Set([
    "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
  ]);
  for (const f of filesToScan) {
    const src = readFileSync(f, "utf8");
    const matches = src.match(contractIdRegex) ?? [];
    for (const id of matches) {
      if (!ALLOW_NATIVE_XLM_SAC.has(id)) {
        throw new Error(`Hardcoded Soroban contract ID "${id}" detected in ${f}!`);
      }
    }
  }
  console.log("[verify] Confirmed zero hardcoded ZekCap contract IDs in scripts/ & apps/web.");

  // Cross-check on-chain vk_metadata + WASM hashes against caatinga.artifacts.json if deployed
  const caatingaPath = resolve("caatinga.artifacts.json");
  if (existsSync(caatingaPath)) {
    const ctg = JSON.parse(readFileSync(caatingaPath, "utf8"));
    const contracts = ctg?.networks?.testnet?.contracts ?? {};
    const expectedWasms: Record<string, string> = {
      credentialRegistry: "target/wasm32v1-none/release/credential_registry.wasm",
      policyRegistry: "target/wasm32v1-none/release/policy_registry.wasm",
      zkVerifier: "target/wasm32v1-none/release/zk_verifier.wasm",
      creditController: "target/wasm32v1-none/release/credit_controller.wasm",
      marketA: "target/wasm32v1-none/release/lending_market.wasm",
      marketB: "target/wasm32v1-none/release/lending_market.wasm",
    };
    for (const [name, relWasm] of Object.entries(expectedWasms)) {
      const entry = contracts[name];
      if (!entry) continue;
      const localWasm = resolve(relWasm);
      if (existsSync(localWasm)) {
        const localHash = sha256File(localWasm);
        if (entry.wasmHash && entry.wasmHash !== localHash) {
          throw new Error(
            `Desync detected on "${name}": deployed wasmHash=${entry.wasmHash} != local=${localHash}. Run ctg deploy / ctg upgrade!`
          );
        }
      }
    }

    if (!offlineMode && contracts.zkVerifier?.contractId) {
      const vkMetaOut = execFileSync(
        "stellar",
        [
          "contract",
          "invoke",
          "--id",
          contracts.zkVerifier.contractId,
          "--source-account",
          "zekcap-deployer",
          "--network",
          "testnet",
          "--",
          "vk_metadata",
        ],
        { encoding: "utf8" }
      ).trim();
      const parsed = JSON.parse(vkMetaOut) as [string, string, number];
      if (
        parsed[0] !== manifest.artifacts.r1cs.sha256 ||
        parsed[1] !== manifest.artifacts.verificationKey.sha256 ||
        parsed[2] !== manifest.nPublic
      ) {
        throw new Error(
          `On-chain zkVerifier vk_metadata mismatch! on-chain=${vkMetaOut}, manifest=[${manifest.artifacts.r1cs.sha256}, ${manifest.artifacts.verificationKey.sha256}, ${manifest.nPublic}]`
        );
      }
      console.log(
        `[verify] On-chain zkVerifier vk_metadata verified (${contracts.zkVerifier.contractId}, vkHash=${parsed[1].slice(0, 12)}...).`
      );
    } else if (offlineMode) {
      console.log("[verify] Skipped live Testnet zkVerifier.vk_metadata() call (--offline mode).");
    }
  }
  console.log("[verify] All artifact checks PASSED.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
