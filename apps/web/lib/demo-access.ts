import {
  Asset,
  BASE_FEE,
  Operation,
  TransactionBuilder,
  rpc as SorobanRpc,
} from "@stellar/stellar-sdk";
import type { DeploymentManifest } from "./manifest";
import type { LocalBrowserCredential } from "./passport";
import { deriveCreditIdHex } from "./passport";
import { hexToBytes } from "./proof-codec";
import { createProtocolClients, createRpcServer } from "./rpc";
import { makeGuardedWalletSigner } from "./wallet";

const HORIZON_TESTNET = "https://horizon-testnet.stellar.org";
const FRIENDBOT = "https://friendbot.stellar.org";
const TESTNET_PASSPHRASE = "Test SDF Network ; September 2015";

/** Collateral for the default 3,000 ZUSD loan on either market, with room to spare. */
export const TEST_ZUSD_AMOUNT = "10000";
/** The offer sells 5,000 ZUSD per XLM, so 10,000 ZUSD costs 2 test XLM. */
export const TEST_ZUSD_MAX_XLM = "2.1";

interface PublicDemoPassports {
  schema: "zekcap.public-demo-passports.v1";
  rootHex: string;
  passports: Pick<LocalBrowserCredential, "subjectSecretHex" | "envelope">[];
}

export interface DemoPassportChoice {
  credential: LocalBrowserCredential;
  available: bigint;
}

export function isPublicDemoPassport(cred: LocalBrowserCredential | null): boolean {
  return Boolean(cred?.envelope.subjectRef.startsWith("public-demo-"));
}

async function loadPublicDemoPassports(): Promise<PublicDemoPassports> {
  const res = await fetch("/deployments/demo-passports.json", { cache: "no-store" });
  if (!res.ok) throw new Error(`Demo passports are unavailable (HTTP ${res.status}).`);
  const file = (await res.json()) as PublicDemoPassports;
  if (file.schema !== "zekcap.public-demo-passports.v1" || file.passports.length === 0) {
    throw new Error("Demo passport file has an unexpected format.");
  }
  return file;
}

/** Picks a random passport among those with the most unused allowance. */
export function chooseFreest<T extends { available: bigint }>(
  items: readonly T[],
  random: () => number = Math.random
): T | null {
  const best = items.reduce((max, c) => (c.available > max ? c.available : max), 0n);
  if (best === 0n) return null;
  const top = items.filter((c) => c.available === best);
  return top[Math.min(top.length - 1, Math.floor(random() * top.length))];
}

export async function pickDemoPassport(
  manifest: DeploymentManifest,
  epoch: bigint
): Promise<DemoPassportChoice> {
  const file = await loadPublicDemoPassports();
  const clients = createProtocolClients(manifest);
  const active = (
    await clients.credentialRegistry.is_active({ root: Buffer.from(hexToBytes(file.rootHex)), epoch })
  ).result;
  if (!active) {
    throw new Error("The demo passports are not in the active Merkle root on Testnet.");
  }
  const choices = await Promise.all(
    file.passports.map(async (p): Promise<DemoPassportChoice> => {
      if (String(p.envelope.schemaVersion ?? "1") !== "2" || !p.envelope.owner?.bindingHex) {
        throw new Error(
          "Public demo passports are still on schema v1 while the frontend circuit uses ADR 0003 v2 (12 signals). Re-seed Testnet demo passports for v2 before borrowing."
        );
      }
      const credential: LocalBrowserCredential = {
        ...p,
        schemaVersion: p.envelope.schemaVersion,
        mode: "issuer_imported",
      };
      const creditId = await deriveCreditIdHex(credential, manifest.domains.creditDomainHex);
      const used = (
        await clients.creditController.get_exposure({ credit_id: Buffer.from(hexToBytes(creditId)) })
      ).result;
      const allowance = BigInt(p.envelope.attributes.allowance);
      return { credential, available: allowance > used ? allowance - used : 0n };
    })
  );
  const choice = chooseFreest(choices);
  if (!choice) throw new Error("All demo passports are fully used right now. Try again later.");
  return choice;
}

export interface AccountStatus {
  exists: boolean;
  hasTrustline: boolean;
}

export async function fetchAccountStatus(
  manifest: DeploymentManifest,
  address: string
): Promise<AccountStatus> {
  const res = await fetch(`${HORIZON_TESTNET}/accounts/${encodeURIComponent(address)}`, { cache: "no-store" });
  if (res.status === 404) return { exists: false, hasTrustline: false };
  if (!res.ok) throw new Error(`Horizon account lookup failed (HTTP ${res.status}).`);
  const account = (await res.json()) as {
    balances: { asset_code?: string; asset_issuer?: string }[];
  };
  return {
    exists: true,
    hasTrustline: account.balances.some(
      (b) => b.asset_code === manifest.asset.code && b.asset_issuer === manifest.asset.issuer
    ),
  };
}

export async function fundWithFriendbot(address: string): Promise<void> {
  const res = await fetch(`${FRIENDBOT}?addr=${encodeURIComponent(address)}`);
  if (!res.ok) throw new Error(`Friendbot could not fund this account (HTTP ${res.status}).`);
}

/**
 * Buys test ZUSD with one signature. `pathPaymentStrictReceive` to self either delivers the exact
 * amount or fails, so it never leaves an open order behind.
 */
export function buildTestZusdOperations(
  asset: { code: string; issuer: string },
  address: string,
  hasTrustline: boolean
) {
  const zusd = new Asset(asset.code, asset.issuer);
  const buy = Operation.pathPaymentStrictReceive({
    sendAsset: Asset.native(),
    sendMax: TEST_ZUSD_MAX_XLM,
    destination: address,
    destAsset: zusd,
    destAmount: TEST_ZUSD_AMOUNT,
    path: [],
  });
  return hasTrustline ? [buy] : [Operation.changeTrust({ asset: zusd }), buy];
}

export async function buyTestZusd(
  manifest: DeploymentManifest,
  address: string
): Promise<{ txHash: string }> {
  if (manifest.networkPassphrase !== TESTNET_PASSPHRASE) {
    throw new Error("Test ZUSD is only available on Stellar Testnet.");
  }
  const status = await fetchAccountStatus(manifest, address);
  if (!status.exists) throw new Error("Fund this account with test XLM first.");
  const server = createRpcServer(manifest.rpcUrl);
  const builder = new TransactionBuilder(await server.getAccount(address), {
    fee: BASE_FEE,
    networkPassphrase: manifest.networkPassphrase,
  });
  for (const op of buildTestZusdOperations(manifest.asset, address, status.hasTrustline)) {
    builder.addOperation(op);
  }
  const tx = builder.setTimeout(180).build();
  const { signedTxXdr } = await makeGuardedWalletSigner(address, manifest.networkPassphrase)(tx.toXDR());
  const sent = await server.sendTransaction(
    TransactionBuilder.fromXDR(signedTxXdr, manifest.networkPassphrase)
  );
  if (sent.status !== "PENDING" && sent.status !== "DUPLICATE") {
    throw new Error(`Testnet did not accept the purchase (${sent.status}).`);
  }
  const res = await server.pollTransaction(sent.hash, { attempts: 30 });
  if (res.status !== SorobanRpc.Api.GetTransactionStatus.SUCCESS) {
    throw new Error(`ZUSD purchase did not succeed (${res.status}). Tx: ${sent.hash}`);
  }
  return { txHash: sent.hash };
}
