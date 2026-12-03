/**
 * Lets anyone try ZekCap on Testnet with a fresh wallet:
 *  - issues public synthetic passports into the active Merkle root,
 *  - keeps a ZUSD sell offer open so a wallet can buy collateral for test XLM.
 *
 * The passports hold synthetic data and their secrets are public on purpose (ADR 0002).
 */
import { execFileSync } from "child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import { resolve } from "path";
import {
  Asset,
  BASE_FEE,
  Horizon,
  Keypair,
  Operation,
  TransactionBuilder,
} from "@stellar/stellar-sdk";
import { basicNodeSigner } from "@stellar/stellar-sdk/contract";
import {
  createBorrowerCommitmentPayload,
  exportCurrentEnvelopes,
  issueOrRenewCredential,
  recombineEnvelopeWithSecret,
  type LocalBorrowerCredential,
} from "../apps/issuer/src/roster.js";
import { hexToBytes } from "../sdk/credentials/codec.js";
import { Client as CredentialRegistryClient } from "../sdk/bindings/credentialRegistry/src/index.js";

const EXPECTED_PASSPHRASE = "Test SDF Network ; September 2015";
const HORIZON_URL = "https://horizon-testnet.stellar.org";
const ROSTER = resolve(".local/roster.local.json");
const OPERATOR_CREDENTIAL = resolve(".local/demo-borrower-credential.json");
// Bound operator passports (ADR 0003) whose Merkle paths must follow every new root.
const OPERATOR_FILES = [OPERATOR_CREDENTIAL, resolve(".local/demo-lp-credential.json")];
const PENDING_SECRETS = resolve(".local/demo-passport-secrets.json");
const PUBLIC_FILE = "deployments/testnet/demo-passports.json";
const WEB_FILE = "apps/web/public/deployments/demo-passports.json";

const PASSPORT_COUNT = 10;
const V3_PUBLIC_FILE = "deployments/testnet/demo-passports-v3.json";
const V3_WEB_FILE = "apps/web/public/deployments/demo-passports-v3.json";
// Bound V3 passport of the operator borrower used by scripts/demo-v3.ts.
const OPERATOR_V3 = resolve(".local/demo-borrower-v3-credential.json");
const USD = 1_000_000n;
/** Schema 3 attributes in USD micros (spec 6.1). */
const ATTRIBUTES_V3 = {
  income: (8_000n * USD).toString(),
  monthlyDebt: (960n * USD).toString(),
  assets: (50_000n * USD).toString(),
  allowance: (10_000n * USD).toString(),
};
const OFFER_AMOUNT = "100000000";
/** 5,000 ZUSD for 1 test XLM. */
const OFFER_PRICE = { n: 1, d: 5000 };

const ATTRIBUTES = {
  income: "80000000000", // 8,000
  monthlyDebt: "9600000000", // 960
  assets: "500000000000", // 50,000
  allowance: "100000000000", // 10,000
};

export interface PublicDemoPassports {
  schema: "zekcap.public-demo-passports.v1";
  warning: string;
  network: "testnet";
  rootHex: string;
  passports: Pick<LocalBorrowerCredential, "subjectSecretHex" | "envelope">[];
}

function keypair(alias: string): Keypair {
  return Keypair.fromSecret(
    execFileSync("stellar", ["keys", "secret", alias], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim()
  );
}

async function issuePassports(manifest: {
  rpcUrl: string;
  contracts: { credentialRegistry: { contractId: string } };
}) {
  const issuer = keypair("zekcap-issuer");
  const registry = new CredentialRegistryClient({
    rpcUrl: manifest.rpcUrl,
    networkPassphrase: EXPECTED_PASSPHRASE,
    contractId: manifest.contracts.credentialRegistry.contractId,
    publicKey: issuer.publicKey(),
    signTransaction: basicNodeSigner(issuer, EXPECTED_PASSPHRASE).signTransaction,
  });
  const horizon = new Horizon.Server(HORIZON_URL);
  const latest = (await horizon.ledgers().order("desc").limit(1).call()).records[0];
  const epoch = BigInt(Math.floor(new Date(latest.closed_at).getTime() / 86_400_000));

  if (!existsSync(OPERATOR_CREDENTIAL) || !existsSync(ROSTER)) {
    throw new Error("Run scripts/seed.ts first.");
  }
  const operator = JSON.parse(readFileSync(OPERATOR_CREDENTIAL, "utf8")) as LocalBorrowerCredential;
  const operators = OPERATOR_FILES.filter((f) => existsSync(f)).map(
    (file) => ({ file, cred: JSON.parse(readFileSync(file, "utf8")) as LocalBorrowerCredential })
  );
  const published: PublicDemoPassports | null = existsSync(resolve(PUBLIC_FILE))
    ? JSON.parse(readFileSync(resolve(PUBLIC_FILE), "utf8"))
    : null;
  const secrets = new Map<string, string>([
    ...(existsSync(PENDING_SECRETS)
      ? (JSON.parse(readFileSync(PENDING_SECRETS, "utf8")) as [string, string][])
      : []),
    ...(published?.passports ?? []).map((p): [string, string] => [p.envelope.subjectRef, p.subjectSecretHex]),
  ]);
  const roster = JSON.parse(readFileSync(ROSTER, "utf8")) as { members: { subjectRef: string }[] };
  const issued = new Set(roster.members.map((m) => m.subjectRef));
  const expiryEpoch = operator.envelope.attributes.expiryEpoch;

  const refs = Array.from({ length: PASSPORT_COUNT }, (_, i) => `public-demo-${String(i + 1).padStart(2, "0")}`);
  for (const ref of refs) {
    if (issued.has(ref)) {
      if (!secrets.has(ref)) throw new Error(`Secret of issued passport ${ref} is missing`);
      continue;
    }
    const init = await createBorrowerCommitmentPayload(ref);
    secrets.set(ref, init.localSecret.subjectSecretHex);
    // Saved before issuing: the roster never rebinds a subject, so a lost secret is lost for good.
    writeFileSync(PENDING_SECRETS, JSON.stringify([...secrets]), { mode: 0o600 });
    await issueOrRenewCredential(ROSTER, issuer.publicKey(), {
      ...init.issuerRequest,
      ...ATTRIBUTES,
      expiryEpoch,
      // Public demo passports are deliberately unbound so any visitor wallet can use them.
      ownerAddress: null,
    });
  }

  // Schema 3 passports for V3 markets share the same tree and root as the V1 ones.
  const v3Fields = {
    totalAssets: (80_000n * USD).toString(),
    liabilities: (10_000n * USD).toString(),
    relationshipStartEpoch: (epoch - 400n).toString(),
    issuanceEpoch: epoch.toString(),
    riskFlags: "7",
  };
  const v3Refs = Array.from({ length: PASSPORT_COUNT }, (_, i) => `public-v3-${String(i + 1).padStart(2, "0")}`);
  const borrowerAddress = keypair("zekcap-borrower").publicKey();
  const v3Plan: { ref: string; owner: string | null }[] = [
    ...v3Refs.map((ref) => ({ ref, owner: null })),
    { ref: "operator-borrower-v3", owner: borrowerAddress },
  ];
  for (const { ref, owner } of v3Plan) {
    if (issued.has(ref)) {
      if (!secrets.has(ref)) throw new Error(`Secret of issued passport ${ref} is missing`);
      continue;
    }
    const init = await createBorrowerCommitmentPayload(ref);
    secrets.set(ref, init.localSecret.subjectSecretHex);
    writeFileSync(PENDING_SECRETS, JSON.stringify([...secrets]), { mode: 0o600 });
    await issueOrRenewCredential(ROSTER, issuer.publicKey(), {
      ...init.issuerRequest,
      ...ATTRIBUTES_V3,
      expiryEpoch,
      ownerAddress: owner,
      v3: v3Fields,
    });
  }

  const operatorSecrets = new Map(operators.map((o) => [o.cred.envelope.subjectRef, o.cred.subjectSecretHex]));
  const v3All = v3Plan.map((p) => p.ref);
  const { state, envelopes: allEnvelopes } = await exportCurrentEnvelopes(ROSTER, [
    ...operatorSecrets.keys(),
    ...refs,
    ...v3All,
  ]);
  const envelopes = allEnvelopes.slice(0, operators.length + refs.length);
  const v3Creds = await Promise.all(
    allEnvelopes.slice(operators.length + refs.length).map((e) => recombineEnvelopeWithSecret(e, secrets.get(e.subjectRef)!))
  );
  const refreshed = await Promise.all(
    envelopes.map((e) =>
      recombineEnvelopeWithSecret(e, operatorSecrets.get(e.subjectRef) ?? secrets.get(e.subjectRef)!)
    )
  );
  const operatorCredentials = refreshed.slice(0, operators.length);
  const passports = refreshed.slice(operators.length);

  const out: PublicDemoPassports = {
    schema: "zekcap.public-demo-passports.v1",
    warning:
      "PUBLIC SYNTHETIC DEMO DATA. The secrets are public on purpose and belong to nobody. Never publish a real credential.",
    network: "testnet",
    rootHex: state.currentRootHex,
    passports: passports.map(({ subjectSecretHex, envelope }) => ({ subjectSecretHex, envelope })),
  };
  const json = JSON.stringify(out, null, 2) + "\n";
  mkdirSync(resolve("apps/web/public/deployments"), { recursive: true });
  writeFileSync(resolve(PUBLIC_FILE), json);
  writeFileSync(resolve(WEB_FILE), json);
  for (const [i, o] of operators.entries()) {
    writeFileSync(o.file, JSON.stringify(operatorCredentials[i], null, 2), { mode: 0o600 });
  }
  const v3Out = {
    ...out,
    schema: "zekcap.public-demo-passports.v3",
    passports: v3Creds
      .filter((c) => c.envelope.subjectRef.startsWith("public-v3-"))
      .map(({ subjectSecretHex, envelope }) => ({ subjectSecretHex, envelope })),
  };
  const v3Json = JSON.stringify(v3Out, null, 2) + "\n";
  writeFileSync(resolve(V3_PUBLIC_FILE), v3Json);
  writeFileSync(resolve(V3_WEB_FILE), v3Json);
  const opV3 = v3Creds.find((c) => c.envelope.subjectRef === "operator-borrower-v3");
  if (opV3) writeFileSync(OPERATOR_V3, JSON.stringify(opV3, null, 2), { mode: 0o600 });

  const current = (await registry.active_root()).result;
  const active = current.isOk() ? current.unwrap() : null;
  if (active && Buffer.from(active.root).toString("hex") === state.currentRootHex) {
    console.log(`[passports] root v${active.version} already active`);
  } else {
    const version = Math.max(state.rootVersion, (active?.version ?? 0) + 1);
    const sent = await (
      await registry.publish_root({
        issuer: issuer.publicKey(),
        root: Buffer.from(hexToBytes(state.currentRootHex)),
        version,
        valid_from: epoch,
        valid_until: BigInt(expiryEpoch),
      })
    ).signAndSend();
    sent.result.unwrap();
    console.log(`[passports] published root v${version}: ${sent.sendTransactionResponse?.hash}`);
  }
  const ok = (await registry.is_active({ root: Buffer.from(hexToBytes(state.currentRootHex)), epoch })).result;
  if (!ok) throw new Error("Published root is not active");
  console.log(`[passports] ${passports.length} public demo passports in active root ${state.currentRootHex}`);
}

async function ensureOffer(asset: Asset) {
  const admin = keypair("zekcap-admin");
  if (admin.publicKey() !== asset.getIssuer()) throw new Error("zekcap-admin is not the ZUSD issuer");
  const horizon = new Horizon.Server(HORIZON_URL);
  const account = await horizon.loadAccount(admin.publicKey());
  if (account.flags.auth_required) {
    throw new Error("ZUSD issuer has AUTH_REQUIRED, new wallets could not hold ZUSD");
  }
  const offers = (await horizon.offers().seller(admin.publicKey()).selling(asset).call()).records;
  const open = offers.find((o) => o.price_r.n === OFFER_PRICE.n && o.price_r.d === OFFER_PRICE.d);
  if (open && Number(open.amount) > Number(OFFER_AMOUNT) / 2) {
    console.log(`[offer] open: ${open.amount} ZUSD, 5,000 ZUSD per XLM (id ${open.id})`);
    return;
  }
  const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: EXPECTED_PASSPHRASE })
    .addOperation(
      Operation.manageSellOffer({
        selling: asset,
        buying: Asset.native(),
        amount: OFFER_AMOUNT,
        price: OFFER_PRICE,
        offerId: open ? String(open.id) : "0",
      })
    )
    .setTimeout(60)
    .build();
  tx.sign(admin);
  const res = await horizon.submitTransaction(tx);
  console.log(`[offer] ${OFFER_AMOUNT} ZUSD offered at 5,000 per XLM: ${res.hash}`);
}

async function main() {
  const manifest = JSON.parse(readFileSync(resolve("deployments/testnet/manifest.json"), "utf8"));
  const root = await new Horizon.Server(HORIZON_URL).root();
  if (manifest.networkPassphrase !== EXPECTED_PASSPHRASE || root.network_passphrase !== EXPECTED_PASSPHRASE) {
    throw new Error("Refusing to run outside Stellar Testnet");
  }
  await issuePassports(manifest);
  await ensureOffer(new Asset(manifest.asset.code, manifest.asset.issuer));
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
