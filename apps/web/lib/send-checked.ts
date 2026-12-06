"use client";
/**
 * Sending borrow transactions safely when collateral depends on a live oracle price.
 *
 * A borrow moves the XLM collateral that the market computes from the oracle price at
 * execution time, while the wallet signs the exact amount seen in simulation. If the
 * oracle publishes a new price in between, the signed transfer no longer matches, the
 * host rejects it ("Unauthorized function call") and the transaction fails on-chain.
 *
 * stellar-sdk 17.4 does not report such a failure as one: for a FAILED transaction it
 * parses an empty return value and throws "Cannot read properties of undefined
 * (reading 'type')". `signAndSendChecked` checks the status itself.
 */
import { Address, Asset, Networks, rpc as SorobanRpc, scValToNative, type contract, type xdr } from "@stellar/stellar-sdk";

const XLM_TESTNET_SAC = Asset.native().contractId(Networks.TESTNET);

type Assembled<T> = contract.AssembledTransaction<T>;
type Sent<T> = contract.SentTransaction<T>;

/** Reflector publishes a price every 5 minutes, a few tens of seconds after the mark. */
const ORACLE_ROUND_SEC = 300n;
/** Do not simulate in the last 30 s before a round mark or until its price is on-chain. */
const ORACLE_GUARD_SEC = 30n;
const ORACLE_MAX_WAIT_MS = 120_000;

export class PriceMovedError extends Error {
  constructor() {
    super(
      "The XLM price updated while you were signing, so the signed collateral no longer matches. " +
        "Nothing was sent and no fee was charged. Press Borrow again to sign with the new price."
    );
    this.name = "PriceMovedError";
  }
}

export class TxFailedError extends Error {
  constructor(
    message: string,
    readonly hash: string
  ) {
    super(message);
    this.name = "TxFailedError";
  }
}

const sleep = (ms: number) => new Promise((res) => setTimeout(res, ms));

/**
 * Waits while a new oracle price is due but not yet on-chain, so the simulation and the
 * execution read the same price. Gives up after 2 minutes; the contract still rejects a
 * stale price on its own.
 */
export async function waitForFreshOraclePrice(
  readPriceTimestamp: () => Promise<bigint>,
  onWait: () => void
): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < ORACLE_MAX_WAIT_MS) {
    const age = BigInt(Math.floor(Date.now() / 1000)) - (await readPriceTimestamp());
    if (age < ORACLE_ROUND_SEC - ORACLE_GUARD_SEC) return;
    onWait();
    await sleep(5_000);
  }
}

type AuthInvocation = {
  function: { value: { contractAddress?: unknown; functionName?: unknown; args?: unknown[] } };
  subInvocations: AuthInvocation[];
};

function native(v: unknown): unknown {
  try {
    return scValToNative(v as Parameters<typeof scValToNative>[0]);
  } catch {
    return undefined;
  }
}

function decodeContractId(addr: unknown): string | null {
  if (typeof addr === "string") return addr;
  if (addr && typeof addr === "object") {
    try {
      return Address.fromScAddress(addr as xdr.ScAddress).toString();
    } catch {
      return null;
    }
  }
  return null;
}

/** Amount of the native XLM SAC `transfer(from, to, amount)` the signer authorized in this transaction, if any. */
export function signedTransferAmount<T>(
  tx: Assembled<T>,
  from: string,
  to: string,
  expectedXlmContract = XLM_TESTNET_SAC
): bigint | null {
  const op = tx.built?.operations[0] as { auth?: { rootInvocation: AuthInvocation }[] } | undefined;
  const stack = (op?.auth ?? []).map((a) => a.rootInvocation);
  while (stack.length > 0) {
    const inv = stack.pop()!;
    const f = inv.function.value;
    const contractId = decodeContractId(f.contractAddress);
    if (contractId === expectedXlmContract && String(f.functionName ?? "") === "transfer" && f.args?.length === 3) {
      const [a, b, amount] = f.args.map(native);
      if (a === from && b === to && typeof amount === "bigint") return amount;
    }
    stack.push(...inv.subInvocations);
  }
  return null;
}

type DiagnosticEvent = { event: { body: { value: { topics: unknown[]; data: unknown } } } };

/** Turns the diagnostic events of a failed transaction into a message the UI can map. */
function describeFailure(diagnostics: DiagnosticEvent[] | undefined, hash: string): string {
  const short = hash ? `${hash.slice(0, 8)}...` : "";
  for (const ev of diagnostics ?? []) {
    const body = ev.event?.body?.value;
    if (!body || String(native(body.topics?.[0])) !== "error") continue;
    const err = native(body.topics[1]) as { type?: string; code?: number } | undefined;
    const data = JSON.stringify(native(body.data), (_k, v) => (typeof v === "bigint" ? v.toString() : v)) ?? "";
    if (data.includes("Unauthorized function call")) {
      return `The XLM price updated before inclusion, so the signed collateral no longer matched. Press Borrow again. Failed tx ${short}`;
    }
    if (err?.type === "contract" && typeof err.code === "number") {
      return `Transaction failed on-chain: Error(Contract, #${err.code}). Failed tx ${short}`;
    }
  }
  return `Transaction failed on-chain. Failed tx ${short}`;
}

/**
 * Signs, optionally checks the signed transaction (`beforeSend` may throw to abort
 * without a fee), sends, and throws `TxFailedError` if the transaction failed on-chain.
 */
export async function signAndSendChecked<T>(
  tx: Assembled<T>,
  beforeSend?: (tx: Assembled<T>) => Promise<void>
): Promise<Sent<T>> {
  const sim = tx.simulation as SorobanRpc.Api.SimulateTransactionResponse | undefined;
  if (sim && SorobanRpc.Api.isSimulationRestore(sim)) {
    throw new TxFailedError(
      "One or more on-chain Soroban entries are archived and require restoration before sending.",
      ""
    );
  }
  await tx.sign();
  if (beforeSend) await beforeSend(tx);
  const sent = await tx.send();
  const res = sent.getTransactionResponse;
  if (res && res.status === "FAILED") {
    const hash = sent.sendTransactionResponse?.hash ?? "";
    throw new TxFailedError(describeFailure(res.diagnosticEventsXdr as DiagnosticEvent[] | undefined, hash), hash);
  }
  return sent;
}
