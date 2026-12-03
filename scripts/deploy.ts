import { createHash } from "crypto";
import { execFileSync } from "child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import { resolve } from "path";
import { rpc as SorobanRpc } from "@stellar/stellar-sdk";
import {
  CIRCUIT_VERSION_V1_NUM,
  computeCreditDomain,
  hex32FromScalar,
  proofDomainFromCreditDomain,
} from "../sdk/credentials/codec.js";
import { proofDomainV3 } from "../sdk/credentials/v3.js";

const RPC_URL = "https://soroban-testnet.stellar.org";
const EXPECTED_PASSPHRASE = "Test SDF Network ; September 2015";
const isWin = process.platform === "win32";

function runCtg(args: string[]): string {
  const cmd = isWin ? "ctg.cmd" : "ctg";
  console.log(`\n> ctg ${args.join(" ")}`);
  const out = execFileSync(cmd, args, {
    encoding: "utf8",
    shell: isWin,
    stdio: ["ignore", "pipe", "pipe"],
  });
  console.log(out.trim());
  return out;
}

function stellar(args: string[]): string {
  return execFileSync("stellar", args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}


function sha256File(pathStr: string): string {
  return createHash("sha256").update(readFileSync(pathStr)).digest("hex");
}

async function main() {
  const cleanMode = process.argv.includes("--clean");
  const startAll = performance.now();

  const server = new SorobanRpc.Server(RPC_URL);
  const net = await server.getNetwork();
  if (net.passphrase !== EXPECTED_PASSPHRASE) {
    throw new Error(`Unexpected Testnet passphrase: ${net.passphrase}`);
  }

  if (cleanMode) {
    console.log("[clean-room] Resetting caatinga.artifacts.json for clean-room Testnet deployment...");
    writeFileSync(
      resolve("caatinga.artifacts.json"),
      JSON.stringify(
        {
          version: 2,
          project: "zekcap",
          networks: {
            testnet: {
              contracts: {},
              dependencyGraph: {},
            },
          },
        },
        null,
        2
      )
    );
  }

  runCtg(["build"]);
  runCtg(["deploy", "--network", "testnet", "--source", "zekcap-deployer"]);

  // If invoked with --upgrade on an existing deployment, upgrade changed contracts individually.
  // zkVerifier is immutable: a new verification key needs a clean deploy.
  if (!cleanMode && process.argv.includes("--upgrade")) {
    for (const name of [
      "credentialRegistry",
      "policyRegistry",
      "creditController",
      "marketA",
      "marketB",
    ]) {
      runCtg([
        "upgrade",
        name,
        "--if-changed",
        "--no-build",
        "--network",
        "testnet",
        "--source",
        "zekcap-admin",
      ]);
    }
  }

  const ctgArtifacts = JSON.parse(readFileSync(resolve("caatinga.artifacts.json"), "utf8"));
  const contracts = ctgArtifacts?.networks?.testnet?.contracts;
  if (!contracts?.creditController?.contractId) {
    throw new Error("Missing creditController in caatinga.artifacts.json after deploy!");
  }
  const ctrlId: string = contracts.creditController.contractId;

  // V3 register_market needs the asset allowlist entries, which are structs: seed them first.
  if (contracts.assetRegistry?.contractId) {
    console.log("\n> npx tsx scripts/seed-v3.ts");
    console.log(execFileSync("npx", ["tsx", "scripts/seed-v3.ts"], { encoding: "utf8", shell: isWin }).trim());
  }

  // All wiring, including the proof domains, runs inside `ctg wire` (postDeploy + postDeployRead).
  runCtg(["wire", "--network", "testnet", "--source", "zekcap-admin"]);

  // The domains are derived on-chain; check them against the off-chain derivation used by provers.
  const creditDom = await computeCreditDomain(EXPECTED_PASSPHRASE, ctrlId);
  const proofDom = await proofDomainFromCreditDomain(creditDom, CIRCUIT_VERSION_V1_NUM);
  const creditDomHex = hex32FromScalar(creditDom);
  const proofDomHex = hex32FromScalar(proofDom);
  const onChain = JSON.parse(
    stellar(["contract", "invoke", "--id", ctrlId, "--source-account", "zekcap-deployer", "--network", "testnet", "--", "get_proof_domain"])
  ) as string;
  if (onChain !== proofDomHex) {
    throw new Error(`Controller proof_domain mismatch: on-chain=${onChain}, expected=${proofDomHex}`);
  }
  console.log(`[controller] proof domain on-chain matches provers (${proofDomHex.slice(0, 12)}...)`);

  // V3 binds the same credit domain with circuit version 3 (ADR 0005).
  const ctrlV3Id: string | undefined = contracts.creditControllerV3?.contractId;
  let proofDomV3Hex: string | null = null;
  if (ctrlV3Id) {
    proofDomV3Hex = hex32FromScalar(await proofDomainV3(creditDom));
    const onChainV3 = JSON.parse(
      stellar(["contract", "invoke", "--id", ctrlV3Id, "--source-account", "zekcap-deployer", "--network", "testnet", "--", "get_proof_domain"])
    ) as string;
    if (onChainV3 !== proofDomV3Hex) {
      throw new Error(`V3 controller proof_domain mismatch: on-chain=${onChainV3}, expected=${proofDomV3Hex}`);
    }
    console.log(`[controller-v3] proof domain on-chain matches provers (${proofDomV3Hex.slice(0, 12)}...)`);
  }

  // Generate fresh TypeScript bindings into sdk/bindings
  runCtg(["generate", "--network", "testnet"]);

  // Strict status & smoke verification
  const statusOut = runCtg(["status", "--network", "testnet", "--strict"]);
  runCtg(["smoke", "--network", "testnet", "--source", "zekcap-deployer"]);

  const assetInfo = existsSync(resolve("deployments/testnet/asset.json"))
    ? JSON.parse(readFileSync(resolve("deployments/testnet/asset.json"), "utf8"))
    : {};
  const circuitManifest = JSON.parse(
    readFileSync(resolve("circuits/artifacts/manifest.json"), "utf8")
  );
  const circuitV3 = JSON.parse(readFileSync(resolve("circuits/artifacts-v3/manifest.json"), "utf8"));
  const v3Assets = existsSync(resolve("deployments/testnet/v3-assets.json"))
    ? JSON.parse(readFileSync(resolve("deployments/testnet/v3-assets.json"), "utf8"))
    : null;

  const deploymentManifest = {
    network: "testnet",
    networkPassphrase: EXPECTED_PASSPHRASE,
    rpcUrl: RPC_URL,
    protocolVersion: net.protocolVersion,
    deployedAt: new Date().toISOString(),
    deployDurationMs: Math.round(performance.now() - startAll),
    asset: {
      code: assetInfo.assetCode ?? "ZUSD",
      issuer: assetInfo.issuer ?? stellar(["keys", "address", "zekcap-admin"]),
      sacContractId: assetInfo.sacContractId ?? null,
      decimals: 7,
    },
    domains: {
      creditDomainHex: creditDomHex,
      proofDomainHex: proofDomHex,
      circuitVersion: 1,
      proofDomainV3Hex: proofDomV3Hex,
    },
    circuit: {
      name: circuitManifest.circuitName,
      r1csSha256: circuitManifest.artifacts.r1cs.sha256,
      vkSha256: circuitManifest.artifacts.verificationKey.sha256,
      wasmSha256: circuitManifest.artifacts.wasm.sha256,
      zkeySha256: circuitManifest.artifacts.zkey.sha256,
    },
    circuitV3: {
      name: circuitV3.circuitName,
      nPublic: circuitV3.nPublic,
      constraints: circuitV3.nonLinearConstraints,
      r1csSha256: circuitV3.artifacts.r1cs.sha256,
      vkSha256: circuitV3.artifacts.verificationKey.sha256,
      wasmSha256: circuitV3.artifacts.wasm.sha256,
      zkeySha256: circuitV3.artifacts.zkey.sha256,
    },
    v3Assets: v3Assets?.assets ?? null,
    contracts: Object.fromEntries(
      Object.entries(contracts).map(([name, c]: [string, unknown]) => {
        const entry = c as Record<string, unknown>;
        return [
          name,
          {
            contractId: entry.contractId,
            wasmHash: entry.wasmHash,
            deployTxHash: entry.txHash ?? entry.transactionHash ?? null,
            dependsOn: ctgArtifacts.networks.testnet.dependencyGraph?.[name] ?? [],
          },
        ];
      })
    ),
    localWasmChecksums: {
      credentialRegistry: sha256File(resolve("target/wasm32v1-none/release/credential_registry.wasm")),
      policyRegistry: sha256File(resolve("target/wasm32v1-none/release/policy_registry.wasm")),
      zkVerifier: sha256File(resolve("target/wasm32v1-none/release/zk_verifier.wasm")),
      creditController: sha256File(resolve("target/wasm32v1-none/release/credit_controller.wasm")),
      lendingMarket: sha256File(resolve("target/wasm32v1-none/release/lending_market.wasm")),
      ...Object.fromEntries(
        [
          ["assetRegistry", "asset_registry"],
          ["oracleRouter", "oracle_router"],
          ["tierPolicyRegistry", "tier_policy_registry"],
          ["zkVerifierV3", "zk_verifier_v3"],
          ["creditControllerV3", "credit_controller_v3"],
          ["lendingVault", "lending_vault"],
          ["lendingMarketV3", "lending_market_v3"],
        ].map(([k, f]) => [k, sha256File(resolve(`target/wasm32v1-none/release/${f}.wasm`))])
      ),
    },
    caatingaStatusRaw: statusOut.trim(),
  };

  mkdirSync(resolve("deployments/testnet"), { recursive: true });
  const manifestJson = JSON.stringify(deploymentManifest, null, 2);
  writeFileSync(resolve("deployments/testnet/manifest.json"), manifestJson);
  mkdirSync(resolve("apps/web/public/deployments"), { recursive: true });
  copyFileSync(
    resolve("deployments/testnet/manifest.json"),
    resolve("apps/web/public/deployments/manifest.json")
  );
  copyFileSync(
    resolve("caatinga.artifacts.json"),
    resolve("apps/web/public/deployments/caatinga.artifacts.json")
  );

  console.log("\n[deploy] Written deployments/testnet/manifest.json cleanly.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
