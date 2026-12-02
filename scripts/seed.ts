import { execFileSync } from "child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import { resolve } from "path";
import { Keypair } from "@stellar/stellar-sdk";
import { basicNodeSigner } from "@stellar/stellar-sdk/contract";
import {
  createBorrowerCommitmentPayload,
  exportCurrentEnvelopes,
  issueOrRenewCredential,
  recombineEnvelopeWithSecret,
} from "../apps/issuer/src/roster.js";
import { hexToBytes } from "../sdk/credentials/codec.js";
import { Client as PolicyRegistryClient } from "../sdk/bindings/policyRegistry/src/index.js";
import { Client as CredentialRegistryClient } from "../sdk/bindings/credentialRegistry/src/index.js";
import { Client as LendingMarketClient } from "../sdk/bindings/marketA/src/index.js";

const RPC_URL = "https://soroban-testnet.stellar.org";
const HORIZON_URL = "https://horizon-testnet.stellar.org";

function getSecretKeypair(alias: string): Keypair {
  const sec = execFileSync("stellar", ["keys", "secret", alias], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
  return Keypair.fromSecret(sec);
}

function makeSigner(kp: Keypair, passphrase: string) {
  return basicNodeSigner(kp, passphrase).signTransaction;
}

async function getLatestLedgerEpoch(): Promise<{ ledgerSeq: number; timestamp: number; epoch: bigint }> {
  const res = await fetch(`${HORIZON_URL}/ledgers?order=desc&limit=1`);
  const json = (await res.json()) as {
    _embedded: { records: { sequence: number; closed_at: string }[] };
  };
  const rec = json._embedded.records[0];
  const ts = Math.floor(new Date(rec.closed_at).getTime() / 1000);
  return {
    ledgerSeq: rec.sequence,
    timestamp: ts,
    epoch: BigInt(Math.floor(ts / 86400)),
  };
}

function serializePolicy(p: {
  market: string;
  version: number;
  min_income: bigint;
  max_dti_bps: number;
  min_assets: bigint;
  collateral_bps: number;
  apr_bps: number;
  duration_seconds: bigint;
  max_principal: bigint;
  hash: Uint8Array;
  active: boolean;
}) {
  return {
    market: p.market,
    version: p.version,
    min_income: p.min_income.toString(),
    max_dti_bps: p.max_dti_bps,
    min_assets: p.min_assets.toString(),
    collateral_bps: p.collateral_bps,
    apr_bps: p.apr_bps,
    duration_seconds: p.duration_seconds.toString(),
    max_principal: p.max_principal.toString(),
    hash: Buffer.from(p.hash).toString("hex"),
    active: p.active,
  };
}

function serializeRoot(r: {
  issuer: string;
  root: Uint8Array;
  version: number;
  valid_from: bigint;
  valid_until: bigint;
  status: number;
}) {
  return {
    issuer: r.issuer,
    root: Buffer.from(r.root).toString("hex"),
    version: r.version,
    valid_from: r.valid_from.toString(),
    valid_until: r.valid_until.toString(),
    status: r.status,
  };
}

async function main() {
  const manifest = JSON.parse(readFileSync(resolve("deployments/testnet/manifest.json"), "utf8"));
  const passphrase: string = manifest.networkPassphrase;
  const c = manifest.contracts;
  const polRegId: string = c.policyRegistry.contractId;
  const credRegId: string = c.credentialRegistry.contractId;
  const marketAId: string = c.marketA.contractId;
  const marketBId: string = c.marketB.contractId;

  const kpAdmin = getSecretKeypair("zekcap-admin");
  const kpIssuer = getSecretKeypair("zekcap-issuer");
  const kpLp = getSecretKeypair("zekcap-lp");

  const polAdmin = new PolicyRegistryClient({
    rpcUrl: RPC_URL,
    networkPassphrase: passphrase,
    contractId: polRegId,
    publicKey: kpAdmin.publicKey(),
    signTransaction: makeSigner(kpAdmin, passphrase),
  });

  const credIssuer = new CredentialRegistryClient({
    rpcUrl: RPC_URL,
    networkPassphrase: passphrase,
    contractId: credRegId,
    publicKey: kpIssuer.publicKey(),
    signTransaction: makeSigner(kpIssuer, passphrase),
  });

  const ledger = await getLatestLedgerEpoch();
  console.log(`[seed] Testnet ledger=${ledger.ledgerSeq}, epoch=${ledger.epoch}`);

  const seedPolicies = [
    {
      label: "Market A (Conservative V1)",
      marketId: marketAId,
      terms: {
        min_income: 50_000_000_000n,
        max_dti_bps: 2000,
        min_assets: 200_000_000_000n,
        collateral_bps: 13000,
        apr_bps: 500,
        duration_seconds: 7_776_000n,
        max_principal: 100_000_000_000n,
      },
    },
    {
      label: "Market B (Flexible V1)",
      marketId: marketBId,
      terms: {
        min_income: 25_000_000_000n,
        max_dti_bps: 3500,
        min_assets: 100_000_000_000n,
        collateral_bps: 15000,
        apr_bps: 800,
        duration_seconds: 15_552_000n,
        max_principal: 100_000_000_000n,
      },
    },
  ];

  const policyResults: Record<string, unknown> = {};
  for (const p of seedPolicies) {
    const activeSim = await (await polAdmin.get_active_policy({ market: p.marketId })).simulate();
    if (activeSim.result.isOk()) {
      const existing = activeSim.result.unwrap();
      const s = serializePolicy(existing);
      console.log(`[policy] ${p.label} already active (v${s.version}, hash=${s.hash})`);
      policyResults[p.label] = s;
      continue;
    }

    console.log(`[policy] Publishing ${p.label}...`);
    const pubSent = await (
      await polAdmin.publish_policy({ market: p.marketId, terms: p.terms })
    ).signAndSend();
    const published = pubSent.result.unwrap();

    console.log(`[policy] Activating ${p.label} v${published.version}...`);
    const actSent = await (
      await polAdmin.activate_policy({ market: p.marketId, version: published.version })
    ).signAndSend();
    const activated = actSent.result.unwrap();
    policyResults[p.label] = serializePolicy(activated);
  }

  // Seed 50,000 ZUSD liquidity into Market A & Market B
  for (const [label, marketId] of [
    ["Market A", marketAId],
    ["Market B", marketBId],
  ] as const) {
    const marketLp = new LendingMarketClient({
      rpcUrl: RPC_URL,
      networkPassphrase: passphrase,
      contractId: marketId,
      publicKey: kpLp.publicKey(),
      signTransaction: makeSigner(kpLp, passphrase),
    });
    const pool = (await (await marketLp.get_pool()).simulate()).result.unwrap();
    if (pool.available_liquidity < 500_000_000_000n) {
      console.log(`[liquidity] Depositing 50,000 ZUSD into ${label} (${marketId})...`);
      const depSent = await (
        await marketLp.deposit({
          lp: kpLp.publicKey(),
          amount: 500_000_000_000n,
          min_shares: 0n,
        })
      ).signAndSend();
      depSent.result.unwrap();
    } else {
      console.log(
        `[liquidity] ${label} already funded (available=${pool.available_liquidity.toString()}).`
      );
    }
  }

  // Issue local borrower-commitment synthetic credential and publish Merkle root if needed
  mkdirSync(resolve(".local"), { recursive: true });
  const localCredPath = resolve(".local/demo-borrower-credential.json");
  const rosterPath = resolve(".local/roster.local.json");
  const expiryEpoch = (ledger.epoch + 365n).toString();

  // Each operator passport is bound to its main wallet (ADR 0003). The LP wallet gets its own
  // passport so that it can borrow legitimately and act as the thief in demo-rejections.ts.
  const operators = [
    { file: localCredPath, subject: "demo-borrower-testnet-2", alias: "zekcap-borrower" },
    { file: resolve(".local/demo-lp-credential.json"), subject: "demo-lp-testnet-2", alias: "zekcap-lp" },
  ];
  for (const op of operators) {
    if (existsSync(op.file)) continue;
    const owner = execFileSync("stellar", ["keys", "address", op.alias], { encoding: "utf8" }).trim();
    const init = await createBorrowerCommitmentPayload(op.subject);
    const { envelope } = await issueOrRenewCredential(rosterPath, kpIssuer.publicKey(), {
      subjectRef: init.issuerRequest.subjectRef,
      secretCommitmentHex: init.issuerRequest.secretCommitmentHex,
      income: "80000000000",
      monthlyDebt: "9600000000",
      assets: "500000000000",
      allowance: "100000000000",
      expiryEpoch,
      ownerAddress: owner,
    });
    const issued = await recombineEnvelopeWithSecret(envelope, init.localSecret.subjectSecretHex);
    writeFileSync(op.file, JSON.stringify(issued, null, 2), { encoding: "utf8", mode: 0o600 });
  }
  // The last issuance holds the newest root; refresh every operator envelope against it.
  const { envelopes } = await exportCurrentEnvelopes(
    rosterPath,
    operators.map((op) => JSON.parse(readFileSync(op.file, "utf8")).envelope.subjectRef)
  );
  for (const [i, op] of operators.entries()) {
    const old = JSON.parse(readFileSync(op.file, "utf8"));
    const fresh = await recombineEnvelopeWithSecret(envelopes[i], old.subjectSecretHex);
    writeFileSync(op.file, JSON.stringify(fresh, null, 2), { encoding: "utf8", mode: 0o600 });
  }
  const cred = JSON.parse(readFileSync(localCredPath, "utf8"));

  const activeRootSim = await (await credIssuer.active_root()).simulate();
  let rootPublishedInfo: ReturnType<typeof serializeRoot>;
  const existingRoot = activeRootSim.result.isOk() ? activeRootSim.result.unwrap() : null;
  if (existingRoot && Buffer.from(existingRoot.root).toString("hex") === cred.envelope.rootHex) {
    rootPublishedInfo = serializeRoot(existingRoot);
    console.log(`[root] Merkle root already active on Testnet (v${rootPublishedInfo.version})`);
  } else {
    const nextVer = existingRoot ? existingRoot.version + 1 : 1;
    console.log(`[root] Publishing active Merkle root v${nextVer}: ${cred.envelope.rootHex}`);
    const pubRootSent = await (
      await credIssuer.publish_root({
        issuer: kpIssuer.publicKey(),
        root: Buffer.from(hexToBytes(cred.envelope.rootHex)),
        version: nextVer,
        valid_from: ledger.epoch,
        valid_until: BigInt(cred.envelope.attributes.expiryEpoch),
      })
    ).signAndSend();
    pubRootSent.result.unwrap();

    const verifiedRoot = (await (await credIssuer.active_root()).simulate()).result.unwrap();
    rootPublishedInfo = serializeRoot(verifiedRoot);
  }

  const publicSeedSummary = {
    seededAt: new Date().toISOString(),
    epoch: ledger.epoch.toString(),
    activeRoot: rootPublishedInfo,
    policies: policyResults,
  };
  writeFileSync(
    resolve("deployments/testnet/seed.json"),
    JSON.stringify(publicSeedSummary, null, 2)
  );
  console.log("[seed] Testnet seeding complete! Wrote deployments/testnet/seed.json.");
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
