import {
  BASE_FEE,
  Operation,
  TransactionBuilder,
  rpc,
  xdr,
  type Keypair,
  type Transaction,
} from "@stellar/stellar-sdk";
import { ZEKCAP_ERROR_MESSAGES } from "../../apps/web/lib/errors.js";

export interface ContractError {
  code: number;
  name: string;
}

export function contractError(code: number): ContractError {
  return { code, name: ZEKCAP_ERROR_MESSAGES[code]?.code ?? "Unknown" };
}

/**
 * Reads the contract error code from the raw simulation error. Generated bindings drop it
 * (`{"message":""}`), so `assembled.result` cannot be used as evidence.
 */
export function expectSimulatedError(
  simulation: rpc.Api.SimulateTransactionResponse | undefined,
  expectedCode: number
): ContractError & { raw: string } {
  if (!simulation || !rpc.Api.isSimulationError(simulation)) {
    throw new Error(`Expected contract error #${expectedCode}, but simulation did not fail.`);
  }
  const raw = simulation.error.split("\n")[0].trim();
  const code = Number(raw.match(/Error\(Contract, #(\d+)\)/)?.[1] ?? NaN);
  if (code !== expectedCode) {
    throw new Error(`Expected contract error #${expectedCode}, got: ${raw}`);
  }
  return { ...contractError(code), raw };
}

export interface TamperedCall {
  server: rpc.Server;
  signer: Keypair;
  networkPassphrase: string;
  contractId: string;
  method: string;
  /** Successful simulation of a legitimate call against the current ledger state. */
  control: rpc.Api.SimulateTransactionSuccessResponse;
  /** Attack arguments for the root call. */
  args: xdr.ScVal[];
  /** Attack arguments for each direct sub-invocation in the source-account auth tree. */
  subInvocationArgs: xdr.ScVal[][];
  /** Replaces the control nullifier in the footprint (32-byte hex). */
  nullifier: { control: string; attack: string };
  /** Entries the attack path reads but the control did not, such as a wallet link. */
  extraReadOnly?: xdr.LedgerKey[];
}

function withArgs(
  inv: xdr.SorobanAuthorizedInvocation,
  args: xdr.ScVal[],
  subInvocations: xdr.SorobanAuthorizedInvocation[]
): xdr.SorobanAuthorizedInvocation {
  const fn = inv.function;
  if (fn.type !== "sorobanAuthorizedFunctionTypeContractFn") {
    throw new Error(`Unexpected authorized function ${fn.type}`);
  }
  return new xdr.SorobanAuthorizedInvocation({
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
      new xdr.InvokeContractArgs({
        contractAddress: fn.contractFn.contractAddress,
        functionName: fn.contractFn.functionName,
        args,
      })
    ),
    subInvocations,
  });
}

/**
 * Builds a transaction that RPC simulation would refuse to assemble. Footprint and auth shape come
 * from the control simulation, so the network executes the contracts and they reject the call.
 */
export async function buildTamperedTransaction(call: TamperedCall): Promise<Transaction> {
  const { control, signer } = call;
  const auth = control.result?.auth ?? [];
  if (auth.length !== 1) throw new Error(`Expected one auth entry, got ${auth.length}`);
  const root = auth[0].rootInvocation;
  if (root.subInvocations.length !== call.subInvocationArgs.length) {
    throw new Error(`Unexpected auth tree with ${root.subInvocations.length} sub-invocations`);
  }
  const attackAuth = new xdr.SorobanAuthorizationEntry({
    credentials: auth[0].credentials,
    rootInvocation: withArgs(
      root,
      call.args,
      root.subInvocations.map((sub, i) =>
        withArgs(sub, call.subInvocationArgs[i], sub.subInvocations)
      )
    ),
  });

  const data = control.transactionData.build();
  const swapKey = (key: xdr.LedgerKey) =>
    xdr.LedgerKey.fromXdr(
      key.toXdr("hex").replace(call.nullifier.control, call.nullifier.attack),
      "hex"
    );
  const resources = data.resources;
  const sorobanData = new xdr.SorobanTransactionData({
    ext: data.ext,
    resources: new xdr.SorobanResources({
      footprint: new xdr.LedgerFootprint({
        readOnly: [...resources.footprint.readOnly.map(swapKey), ...(call.extraReadOnly ?? [])],
        readWrite: resources.footprint.readWrite.map(swapKey),
      }),
      instructions: Math.ceil(resources.instructions * 1.2),
      diskReadBytes: resources.diskReadBytes + 1024,
      writeBytes: resources.writeBytes + 1024,
    }),
    resourceFee: (data.resourceFee * 3n) / 2n,
  });

  const account = await call.server.getAccount(signer.publicKey());
  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: call.networkPassphrase,
  })
    .addOperation(
      Operation.invokeContractFunction({
        contract: call.contractId,
        function: call.method,
        args: call.args,
        auth: [attackAuth],
      })
    )
    .setSorobanData(sorobanData)
    .setTimeout(120)
    .build();
  tx.sign(signer);
  return tx;
}

/** Collects `Error(Contract, #n)` codes emitted by the host in diagnostic events. */
export function diagnosticContractCodes(events: xdr.DiagnosticEvent[]): number[] {
  const codes = new Set<number>();
  for (const e of events) {
    for (const topic of e.event.body.v0.topics) {
      if (topic.type === "scvError" && topic.error.type === "sceContract") {
        codes.add(topic.error.contractCode);
      }
    }
  }
  return [...codes];
}

export async function submitExpectingFailure(
  server: rpc.Server,
  tx: Transaction,
  expectedCode: number
) {
  const sent = await server.sendTransaction(tx);
  if (sent.status !== "PENDING") {
    throw new Error(`Transaction was not accepted for execution: ${sent.status}`);
  }
  const res = await server.pollTransaction(sent.hash, { attempts: 40 });
  if (res.status !== rpc.Api.GetTransactionStatus.FAILED) {
    throw new Error(`Expected FAILED for ${sent.hash}, got ${res.status}`);
  }
  const codes = diagnosticContractCodes(res.diagnosticEventsXdr ?? []);
  if (codes.length !== 1 || codes[0] !== expectedCode) {
    throw new Error(
      `${sent.hash}: expected contract error #${expectedCode}, diagnostics reported [${codes.join(", ")}]`
    );
  }
  return {
    txHash: sent.hash,
    ledger: res.ledger,
    status: res.status,
    resultXdr: res.resultXdr.toXdr("base64"),
    error: contractError(codes[0]),
  };
}
