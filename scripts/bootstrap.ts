import { execFileSync } from "child_process";
import { mkdirSync, writeFileSync } from "fs";
import { resolve } from "path";
import { rpc as SorobanRpc } from "@stellar/stellar-sdk";

const RPC_URL = "https://soroban-testnet.stellar.org";
const HORIZON_URL = "https://horizon-testnet.stellar.org";
const EXPECTED_PASSPHRASE = "Test SDF Network ; September 2015";
const ACCOUNTS = [
  "zekcap-deployer",
  "zekcap-admin",
  "zekcap-issuer",
  "zekcap-lp",
  "zekcap-borrower",
];

function stellar(args: string[]): string {
  return execFileSync("stellar", args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function tryStellar(args: string[]): { ok: boolean; out: string } {
  try {
    return {
      ok: true,
      out: execFileSync("stellar", args, {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      }).trim(),
    };
  } catch (err: unknown) {
    const e = err as { stdout?: string; stderr?: string };
    return { ok: false, out: `${e.stdout || ""}\n${e.stderr || ""}`.trim() };
  }
}

async function main() {
  const server = new SorobanRpc.Server(RPC_URL);
  const net = await server.getNetwork();
  if (net.passphrase !== EXPECTED_PASSPHRASE) {
    throw new Error(`Network passphrase mismatch: expected "${EXPECTED_PASSPHRASE}", got "${net.passphrase}"`);
  }
  console.log(`[rpc] Connected to Stellar Testnet (protocolVersion=${net.protocolVersion})`);

  const addresses: Record<string, string> = {};
  for (const alias of ACCOUNTS) {
    let res = tryStellar(["keys", "address", alias]);
    if (!res.ok) {
      console.log(`[keys] Generating and funding missing identity ${alias}...`);
      stellar(["keys", "generate", alias, "--network", "testnet", "--fund"]);
      res = { ok: true, out: stellar(["keys", "address", alias]) };
    }
    addresses[alias] = res.out;

    // Verify account exists on Horizon Testnet; fund via Friendbot if missing
    const hRes = await fetch(`${HORIZON_URL}/accounts/${addresses[alias]}`);
    if (hRes.status === 404) {
      console.log(`[friendbot] Funding ${alias} (${addresses[alias]})...`);
      await fetch(`https://friendbot.stellar.org/?addr=${addresses[alias]}`);
    }
  }

  const adminAddr = addresses["zekcap-admin"];
  const assetCode = `ZUSD:${adminAddr}`;
  const sacId = stellar(["contract", "id", "asset", "--asset", assetCode, "--network", "testnet"]);
  console.log(`[sac] Target asset ${assetCode} => SAC Contract ID: ${sacId}`);

  // Deploy SAC idempotently
  const checkSac = tryStellar([
    "contract",
    "invoke",
    "--id",
    sacId,
    "--source-account",
    "zekcap-deployer",
    "--network",
    "testnet",
    "--",
    "decimals",
  ]);
  if (!checkSac.ok) {
    console.log("[sac] Deploying ZUSD Stellar Asset Contract to Testnet...");
    stellar([
      "contract",
      "asset",
      "deploy",
      "--asset",
      assetCode,
      "--network",
      "testnet",
      "--source-account",
      "zekcap-deployer",
    ]);
  } else {
    console.log(`[sac] ZUSD SAC already deployed (decimals=${checkSac.out}).`);
  }

  // Establish trustlines & mint 500,000 ZUSD (5_000_000_000_000 base units) to LP & Borrower
  for (const holderAlias of ["zekcap-lp", "zekcap-borrower", "zekcap-deployer"]) {
    const holderAddr = addresses[holderAlias];
    const hAcct = await (await fetch(`${HORIZON_URL}/accounts/${holderAddr}`)).json() as {
      balances?: { asset_code?: string; asset_issuer?: string; balance?: string }[];
    };
    const existing = hAcct.balances?.find(
      (b) => b.asset_code === "ZUSD" && b.asset_issuer === adminAddr
    );
    if (!existing) {
      console.log(`[trustline] Creating ZUSD trustline for ${holderAlias}...`);
      stellar([
        "tx",
        "new",
        "change-trust",
        "--source-account",
        holderAlias,
        "--line",
        assetCode,
        "--network",
        "testnet",
      ]);
    }
    const balFloat = existing ? parseFloat(existing.balance ?? "0") : 0;
    if (balFloat < 100_000) {
      console.log(`[mint] Minting 500,000 ZUSD to ${holderAlias} (${holderAddr})...`);
      stellar([
        "contract",
        "invoke",
        "--id",
        sacId,
        "--source-account",
        "zekcap-admin",
        "--network",
        "testnet",
        "--send=yes",
        "--",
        "mint",
        "--to",
        holderAddr,
        "--amount",
        "5000000000000",
      ]);
    } else {
      console.log(`[mint] ${holderAlias} already holds ${existing?.balance} ZUSD.`);
    }
  }

  mkdirSync(resolve("deployments/testnet"), { recursive: true });
  writeFileSync(
    resolve("deployments/testnet/asset.json"),
    JSON.stringify(
      {
        network: "testnet",
        passphrase: EXPECTED_PASSPHRASE,
        assetCode: "ZUSD",
        issuer: adminAddr,
        decimals: 7,
        sacContractId: sacId,
        accounts: addresses,
        updatedAt: new Date().toISOString(),
      },
      null,
      2
    )
  );
  console.log("[bootstrap] Testnet accounts and ZUSD SAC ready.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
