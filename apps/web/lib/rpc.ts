import { rpc as SorobanRpc } from "@stellar/stellar-sdk";
import { Client as CredentialRegistryClient } from "../../../sdk/bindings/credentialRegistry/src/index";
import { Client as PolicyRegistryClient } from "../../../sdk/bindings/policyRegistry/src/index";
import { Client as ZkVerifierClient } from "../../../sdk/bindings/zkVerifier/src/index";
import { Client as CreditControllerClient } from "../../../sdk/bindings/creditController/src/index";
import { Client as LendingMarketClient } from "../../../sdk/bindings/marketA/src/index";
import type { DeploymentManifest } from "./manifest";
import { makeGuardedWalletSigner } from "./wallet";

export {
  LoanStatus,
  type Loan,
  type PoolState,
} from "../../../sdk/bindings/marketA/src/types";
export type { Policy } from "../../../sdk/bindings/policyRegistry/src/types";

export class RpcRestoreNeededError extends Error {
  minResourceFee: string;
  constructor(message: string, minResourceFee: string) {
    super(message);
    this.name = "RpcRestoreNeededError";
    this.minResourceFee = minResourceFee;
  }
}

export function createRpcServer(rpcUrl: string): SorobanRpc.Server {
  return new SorobanRpc.Server(rpcUrl);
}

export async function fetchAuthoritativeLedgerEpoch(
  horizonUrl = "https://horizon-testnet.stellar.org"
): Promise<{ ledgerSeq: number; timestampSec: number; epoch: bigint }> {
  const res = await fetch(`${horizonUrl}/ledgers?order=desc&limit=1`, {
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    throw new Error(`Horizon ledger lookup failed (HTTP ${res.status})`);
  }
  const json = (await res.json()) as {
    _embedded: { records: { sequence: number; closed_at: string }[] };
  };
  const rec = json._embedded.records[0];
  const ts = Math.floor(new Date(rec.closed_at).getTime() / 1000);
  return {
    ledgerSeq: rec.sequence,
    timestampSec: ts,
    epoch: BigInt(Math.floor(ts / 86400)),
  };
}

export function createProtocolClients(
  manifest: DeploymentManifest,
  signerAddress?: string
) {
  const base = {
    rpcUrl: manifest.rpcUrl,
    networkPassphrase: manifest.networkPassphrase,
    publicKey: signerAddress,
    signTransaction: signerAddress
      ? makeGuardedWalletSigner(signerAddress, manifest.networkPassphrase)
      : undefined,
  };

  return {
    credentialRegistry: new CredentialRegistryClient({
      ...base,
      contractId: manifest.contracts.credentialRegistry.contractId,
    }),
    policyRegistry: new PolicyRegistryClient({
      ...base,
      contractId: manifest.contracts.policyRegistry.contractId,
    }),
    zkVerifier: new ZkVerifierClient({
      ...base,
      contractId: manifest.contracts.zkVerifier.contractId,
    }),
    creditController: new CreditControllerClient({
      ...base,
      contractId: manifest.contracts.creditController.contractId,
    }),
    marketA: new LendingMarketClient({
      ...base,
      contractId: manifest.contracts.marketA.contractId,
    }),
    marketB: new LendingMarketClient({
      ...base,
      contractId: manifest.contracts.marketB.contractId,
    }),
  };
}

/**
 * Checks Soroban simulation response for `restorePreamble` (archived persistent keys).
 * Explicitly surfaces restoration requirements rather than failing cryptically.
 */
export async function submitWithRestoreCheck<T>(
  assembled: {
    simulation?: SorobanRpc.Api.SimulateTransactionResponse;
    signAndSend: (opts?: { force?: boolean }) => Promise<T>;
  },
  opts?: { force?: boolean }
): Promise<T> {
  const sim = assembled.simulation;
  if (sim && SorobanRpc.Api.isSimulationRestore(sim)) {
    throw new RpcRestoreNeededError(
      "One or more on-chain Soroban persistent ledger entries were archived and require restoration before sending.",
      sim.restorePreamble.minResourceFee
    );
  }
  return assembled.signAndSend(opts);
}

/** Direct SAC balance query via simulated view call using minimal ScVal invocation or Stellar SDK Token. */
export async function fetchZusdBalance(
  manifest: DeploymentManifest,
  account: string
): Promise<bigint> {
  const server = createRpcServer(manifest.rpcUrl);
  const { Contract, nativeToScVal, scValToNative, TransactionBuilder, BASE_FEE, Account } =
    await import("@stellar/stellar-sdk");
  const contract = new Contract(manifest.asset.sacContractId);
  const sourceAcc = new Account(manifest.asset.issuer, "0");
  const tx = new TransactionBuilder(sourceAcc, {
    fee: BASE_FEE,
    networkPassphrase: manifest.networkPassphrase,
  })
    .addOperation(contract.call("balance", nativeToScVal(account, { type: "address" })))
    .setTimeout(30)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (SorobanRpc.Api.isSimulationSuccess(sim) && sim.result) {
    return BigInt(scValToNative(sim.result.retval));
  }
  return 0n;
}
