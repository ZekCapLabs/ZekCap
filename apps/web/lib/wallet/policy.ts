import { Asset, FeeBumpTransaction, TransactionBuilder } from "@stellar/stellar-sdk";
import { WalletError } from "./errors";

/**
 * What the app may ask a wallet to sign. Checked on the exact XDR before the wallet opens, so a
 * bug, a hostile RPC simulation or injected code cannot route a ZekCap signature to a contract,
 * account or asset outside the deployment.
 */
export interface SigningPolicy {
  /** Contract ids from the deployment files, plus the native XLM SAC. */
  contracts: ReadonlySet<string>;
  /** Asset issuers from the deployment files. */
  issuers: ReadonlySet<string>;
  /** Total fee cap. A borrow costs about 1.5 XLM on Testnet. */
  maxFeeStroops: bigint;
  /** Longest validity window from now. */
  maxValiditySec: number;
}

export const MAX_FEE_STROOPS = 100_000_000n; // 10 XLM
export const MAX_VALIDITY_SEC = 600;

const DEPLOYMENT_FILES = ["/deployments/manifest.json", "/deployments/xlm-markets.json", "/deployments/tusdc.json"];
const CONTRACT_RE = /^C[A-Z2-7]{55}$/;
const ACCOUNT_RE = /^G[A-Z2-7]{55}$/;

function blocked(message: string): WalletError {
  return new WalletError("blocked", `Signing blocked: ${message}`);
}

function collectIds(value: unknown, contracts: Set<string>, issuers: Set<string>, depth = 0): void {
  if (depth > 12 || value === null || value === undefined) return;
  if (typeof value === "string") {
    if (CONTRACT_RE.test(value)) contracts.add(value);
    else if (ACCOUNT_RE.test(value)) issuers.add(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const v of value) collectIds(v, contracts, issuers, depth + 1);
    return;
  }
  if (typeof value === "object") {
    for (const v of Object.values(value as Record<string, unknown>)) collectIds(v, contracts, issuers, depth + 1);
  }
}

/** Builds the policy from parsed deployment files (missing files are null). */
export function policyFromDeploymentFiles(files: unknown[], networkPassphrase: string): SigningPolicy {
  const contracts = new Set<string>();
  const issuers = new Set<string>();
  for (const f of files) collectIds(f, contracts, issuers);
  contracts.add(Asset.native().contractId(networkPassphrase));
  return { contracts, issuers, maxFeeStroops: MAX_FEE_STROOPS, maxValiditySec: MAX_VALIDITY_SEC };
}

let override: SigningPolicy | null = null;
const cache = new Map<string, Promise<SigningPolicy>>();

/** Test hook: replaces the policy. `null` restores loading from the deployment files. */
export function __setSigningPolicyForTests(p: SigningPolicy | null): void {
  override = p;
  cache.clear();
}

/** Loads the policy once per passphrase from the same deployment files the app builds calls from. */
export function getSigningPolicy(networkPassphrase: string): Promise<SigningPolicy> {
  if (override) return Promise.resolve(override);
  let p = cache.get(networkPassphrase);
  if (!p) {
    p = Promise.all(
      DEPLOYMENT_FILES.map((url) =>
        fetch(url, { cache: "no-store" })
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null)
      )
    ).then((files) => {
      if (!files[0]) throw blocked("the deployment manifest could not be loaded, so the transaction cannot be checked.");
      return policyFromDeploymentFiles(files, networkPassphrase);
    });
    p.catch(() => cache.delete(networkPassphrase));
    cache.set(networkPassphrase, p);
  }
  return p;
}

type Json = Record<string, unknown>;

/** The SDK's canonical JSON view of an XDR value; stable across its XDR class changes. */
function asJson(v: unknown): Json {
  const out = JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x)));
  if (!out || typeof out !== "object") throw blocked("unreadable contract call.");
  return out as Json;
}

function assertKnownContract(id: unknown, policy: SigningPolicy): void {
  if (typeof id !== "string" || !policy.contracts.has(id)) {
    throw blocked(`contract ${String(id)} is not part of this ZekCap deployment.`);
  }
}

function walkAuth(node: Json, policy: SigningPolicy, depth = 0): void {
  if (depth > 16) throw blocked("authorization tree is too deep.");
  const fn = node.function as Json | undefined;
  const call = fn?.contract_fn as Json | undefined;
  if (!call) throw blocked("the transaction authorizes a contract deployment. ZekCap only signs contract calls.");
  assertKnownContract(call.contract_address, policy);
  const subs = node.sub_invocations;
  if (!Array.isArray(subs)) throw blocked("unreadable authorization tree.");
  for (const sub of subs) walkAuth(sub as Json, policy, depth + 1);
}

function isDeploymentAsset(a: Asset, policy: SigningPolicy): boolean {
  const issuer = a.isNative() ? undefined : a.getIssuer();
  return issuer !== undefined && policy.issuers.has(issuer);
}

/**
 * Throws `WalletError("blocked")` unless the transaction is one of ZekCap's own flows: calls to
 * deployment contracts (whole auth tree included), trustlines to deployment assets, or buying a
 * deployment asset with XLM into the signer's own account. Always from the signer's account, with
 * a bounded fee and a short expiry.
 */
export function assertTransactionPolicy(
  txXdr: string,
  networkPassphrase: string,
  signer: string,
  policy: SigningPolicy,
  nowSec = Math.floor(Date.now() / 1000)
): void {
  let tx;
  try {
    tx = TransactionBuilder.fromXDR(txXdr, networkPassphrase);
  } catch {
    throw blocked("could not parse the transaction.");
  }
  if (tx instanceof FeeBumpTransaction) throw blocked("fee-bump envelopes are not used by ZekCap.");
  if (tx.source !== signer) throw blocked(`the source account is ${tx.source}, not the connected account.`);
  let fee: bigint;
  try {
    fee = BigInt(tx.fee);
  } catch {
    throw blocked("unreadable fee.");
  }
  if (fee > policy.maxFeeStroops) {
    throw blocked(`fee of ${fee} stroops is above the ${policy.maxFeeStroops} stroop cap.`);
  }
  const maxTime = Number(tx.timeBounds?.maxTime ?? 0);
  if (!maxTime || maxTime > nowSec + policy.maxValiditySec) {
    throw blocked(`the transaction needs an expiry within ${policy.maxValiditySec} seconds.`);
  }
  if (tx.operations.length === 0) throw blocked("empty transaction.");

  for (const op of tx.operations) {
    if (op.source && op.source !== signer) {
      throw blocked(`an operation uses source account ${op.source}, not the connected account.`);
    }
    switch (op.type) {
      case "invokeHostFunction": {
        const func = asJson(op.func);
        const call = func.invoke_contract as Json | undefined;
        if (!call || Object.keys(func).length !== 1) {
          throw blocked("ZekCap only signs contract calls, not uploads or deployments.");
        }
        assertKnownContract(call.contract_address, policy);
        for (const entry of op.auth ?? []) {
          const root = asJson(entry).root_invocation as Json | undefined;
          if (!root) throw blocked("unreadable authorization entry.");
          walkAuth(root, policy);
        }
        break;
      }
      case "changeTrust": {
        const line = op.line;
        if (!(line instanceof Asset) || !isDeploymentAsset(line, policy)) {
          throw blocked("trustline to an asset outside this deployment is not allowed.");
        }
        break;
      }
      case "pathPaymentStrictReceive": {
        if (!op.sendAsset.isNative() || !isDeploymentAsset(op.destAsset, policy) || op.path.length > 0) {
          throw blocked("this path payment is not allowed: only buying a deployment test asset with XLM is.");
        }
        if (op.destination !== signer) {
          throw blocked("a test asset purchase must deliver to your own account.");
        }
        break;
      }
      case "restoreFootprint":
      case "extendFootprintTtl":
        // Archived-state maintenance; costs only the (capped) fee and moves no funds.
        break;
      default:
        throw blocked(`operation "${op.type}" is not allowed in ZekCap.`);
    }
  }
}
