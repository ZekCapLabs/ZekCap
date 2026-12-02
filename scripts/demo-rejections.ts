import { randomBytes } from "crypto";
import { execFileSync } from "child_process";
import { mkdirSync, readFileSync, writeFileSync } from "fs";
import { resolve } from "path";
import { Address, Keypair, nativeToScVal, rpc, xdr } from "@stellar/stellar-sdk";
import { basicNodeSigner } from "@stellar/stellar-sdk/contract";
import { BN254_R, hexToBytes } from "../sdk/credentials/codec.js";
import { proveCreditAuthorizationV1, type ProvingPolicyParams } from "../sdk/prover/index.js";
import type { LocalBorrowerCredential } from "../apps/issuer/src/roster.js";
import { Client as PolicyRegistryClient } from "../sdk/bindings/policyRegistry/src/index.js";
import { Client as ZkVerifierClient } from "../sdk/bindings/zkVerifier/src/index.js";
import { Client as CreditControllerClient } from "../sdk/bindings/creditController/src/index.js";
import { Client as LendingMarketClient } from "../sdk/bindings/marketA/src/index.js";
import { buildTamperedTransaction, expectSimulatedError, submitExpectingFailure } from "./lib/rejections.js";

const ZUSD = 10_000_000n;
const EXPECTED_PASSPHRASE = "Test SDF Network ; September 2015";

function keypair(alias: string): Keypair {
  return Keypair.fromSecret(
    execFileSync("stellar", ["keys", "secret", alias], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim()
  );
}

async function main() {
  const manifest = JSON.parse(readFileSync(resolve("deployments/testnet/manifest.json"), "utf8"));
  const cred = JSON.parse(
    readFileSync(resolve(".local/demo-borrower-credential.json"), "utf8")
  ) as LocalBorrowerCredential;
  // The LP wallet has its own bound passport (ADR 0003) and plays the thief below.
  const lpCred = JSON.parse(
    readFileSync(resolve(".local/demo-lp-credential.json"), "utf8")
  ) as LocalBorrowerCredential;
  const server = new rpc.Server(manifest.rpcUrl);
  const net = await server.getNetwork();
  if (net.passphrase !== EXPECTED_PASSPHRASE || manifest.networkPassphrase !== net.passphrase) {
    throw new Error(`Refusing to run on network "${net.passphrase}"`);
  }

  const borrower = keypair("zekcap-borrower");
  const lp = keypair("zekcap-lp");
  const admin = keypair("zekcap-admin");
  const optsFor = (kp: Keypair, contractId: string) => ({
    rpcUrl: manifest.rpcUrl as string,
    networkPassphrase: net.passphrase,
    contractId,
    publicKey: kp.publicKey(),
    signTransaction: basicNodeSigner(kp, net.passphrase).signTransaction,
  });
  const ids = {
    A: manifest.contracts.marketA.contractId as string,
    B: manifest.contracts.marketB.contractId as string,
  };
  type MarketKey = keyof typeof ids;
  const market = (kp: Keypair, m: MarketKey) => new LendingMarketClient(optsFor(kp, ids[m]));
  const controllerId = manifest.contracts.creditController.contractId as string;
  const ctrl = new CreditControllerClient(optsFor(borrower, controllerId));
  const policies = new PolicyRegistryClient(optsFor(admin, manifest.contracts.policyRegistry.contractId));
  const verifier = new ZkVerifierClient(optsFor(borrower, manifest.contracts.zkVerifier.contractId));

  const ledger = await server.getLatestLedger();
  const epoch = BigInt(Math.floor(Number(ledger.closeTime) / 86400));
  const creditDomain = BigInt("0x" + manifest.domains.creditDomainHex);

  const activePolicy = async (m: MarketKey) => {
    const p = (await policies.get_active_policy({ market: ids[m] })).result.unwrap();
    const params: ProvingPolicyParams = {
      marketAddress: ids[m],
      version: BigInt(p.version),
      minIncome: p.min_income,
      maxDtiBps: BigInt(p.max_dti_bps),
      minAssets: p.min_assets,
      collateralBps: BigInt(p.collateral_bps),
      aprBps: BigInt(p.apr_bps),
      durationSeconds: BigInt(p.duration_seconds),
      maxPrincipal: p.max_principal,
    };
    return params;
  };

  /** Generates a valid proof and the matching `borrow` arguments. */
  const prepare = async (
    who: Keypair,
    policy: ProvingPolicyParams,
    amountZusd: bigint,
    credential: LocalBorrowerCredential = cred
  ) => {
    const amount = amountZusd * ZUSD;
    const res = await proveCreditAuthorizationV1(
      {
        credential,
        creditDomain,
        borrowerAddress: who.publicKey(),
        policy,
        amount,
        nonce: BigInt("0x" + randomBytes(8).toString("hex")) + 10_000n,
        epoch,
      },
      {
        wasm: resolve("circuits/artifacts/credit_authorization.wasm"),
        zkey: resolve("circuits/artifacts/credit_authorization_final.zkey"),
        vkey: resolve("circuits/artifacts/verification_key.json"),
        singleThread: true,
      }
    );
    const b = (hex: string) => Buffer.from(hexToBytes(hex));
    const s = res.sorobanSignalsHex;
    return {
      args: {
        borrower: who.publicKey(),
        amount,
        max_collateral: amount * 3n,
        max_interest: amount,
        proof: {
          a: b(res.sorobanProof.a),
          b: b(res.sorobanProof.b),
          c: b(res.sorobanProof.c),
        },
        signals: {
          root: b(s[0]),
          credit_id: b(s[1]),
          allowance: BigInt(res.publicSignals[2]),
          policy_hash: b(s[3]),
          amount: BigInt(res.publicSignals[4]),
          market_binding: b(s[5]),
          borrower_binding: b(s[6]),
          nonce: b(s[7]),
          nullifier: b(s[8]),
          epoch: BigInt(res.publicSignals[9]),
          domain: b(s[10]),
          owner: b(s[11]),
        },
      },
      rawSignals: s.map(b),
    };
  };
  type BorrowArgs = Awaited<ReturnType<typeof prepare>>["args"];

  const snapshot = async (m: MarketKey, who: Keypair, creditId: Buffer, nullifier: Buffer) => {
    const c = market(who, m);
    const pool = (await c.get_pool()).result.unwrap();
    return {
      globalExposure: (await ctrl.get_exposure({ credit_id: creditId })).result.toString(),
      marketExposure: (
        await ctrl.get_market_exposure({ market: ids[m], credit_id: creditId })
      ).result.toString(),
      nullifierUsed: (await ctrl.is_nullifier_used({ nullifier })).result,
      nextLoanId: (await c.next_loan_id()).result.toString(),
      availableLiquidity: pool.available_liquidity.toString(),
      outstandingPrincipal: pool.outstanding_principal.toString(),
      lockedCollateral: pool.locked_collateral_total.toString(),
    };
  };

  const evidence: {
    network: string;
    executedAt: string;
    epoch: string;
    method: string;
    cases: Record<string, unknown>;
    supporting: Record<string, unknown>;
  } = {
    network: "testnet",
    executedAt: new Date().toISOString(),
    epoch: epoch.toString(),
    method:
      "Each case first simulates a legitimate borrow (control), then submits the same call with attack arguments, reusing the control footprint and auth tree. Every transaction below was executed by validators and has status FAILED.",
    cases: {},
    supporting: {},
  };

  const reject = async (
    name: string,
    description: string,
    expectedCode: number,
    m: MarketKey,
    who: Keypair,
    control: BorrowArgs,
    attack: BorrowArgs,
    extraReadOnly: xdr.LedgerKey[] = []
  ) => {
    const client = market(who, m);
    const controlTx = await client.borrow(control);
    const controlSim = controlTx.simulation;
    if (!controlSim || !rpc.Api.isSimulationSuccess(controlSim)) {
      throw new Error(`${name}: control borrow does not simulate successfully`);
    }
    const simulated = expectSimulatedError((await client.borrow(attack)).simulation, expectedCode);
    const args = client.spec.funcArgsToScVals("borrow", attack);
    const controlInvocations = controlSim.result!.auth[0].rootInvocation.subInvocations;
    const controlArgs = (i: number) => {
      const fn = controlInvocations[i].function;
      if (fn.type !== "sorobanAuthorizedFunctionTypeContractFn") throw new Error("auth shape");
      return fn.contractFn.args;
    };
    // Collateral scales linearly with principal for the same policy.
    const controlCollateral = controlTx.result.unwrap().collateral;
    const collateral = (controlCollateral * attack.amount) / control.amount;
    const signalsVal = args[5];
    const scAddress = (a: string) => Address.fromString(a).toScVal();
    const i128 = (v: bigint) => nativeToScVal(v, { type: "i128" });
    const subInvocationArgs: xdr.ScVal[][] = [
      [scAddress(ids[m]), scAddress(attack.borrower), i128(attack.amount), signalsVal],
      [controlArgs(1)[0], controlArgs(1)[1], i128(collateral)],
    ];

    const before = await snapshot(m, who, attack.signals.credit_id, attack.signals.nullifier);
    const tx = await buildTamperedTransaction({
      server,
      signer: who,
      networkPassphrase: net.passphrase,
      contractId: ids[m],
      method: "borrow",
      control: controlSim,
      args,
      subInvocationArgs,
      nullifier: {
        control: control.signals.nullifier.toString("hex"),
        attack: attack.signals.nullifier.toString("hex"),
      },
      extraReadOnly,
    });
    const onChain = await submitExpectingFailure(server, tx, expectedCode);
    const after = await snapshot(m, who, attack.signals.credit_id, attack.signals.nullifier);
    const stateUnchanged = JSON.stringify(before) === JSON.stringify(after);
    if (!stateUnchanged) throw new Error(`${name}: rejected transaction changed protocol state`);
    evidence.cases[name] = {
      description,
      market: m,
      contractId: ids[m],
      submitter: who.publicKey(),
      expectedError: simulated.name,
      controlSimulationAccepted: true,
      simulation: simulated,
      onChain,
      stateUnchanged,
      state: before,
    };
    console.log(
      `[reject] ${name}: FAILED on-chain with #${onChain.error.code} ${onChain.error.name} (${onChain.txHash}, ledger ${onChain.ledger})`
    );
  };

  const send = async (label: string, tx: { signAndSend: () => Promise<{ sendTransactionResponse?: { hash: string }; getTransactionResponse?: object }> }) => {
    const sent = await tx.signAndSend();
    const res = sent.getTransactionResponse as { ledger?: number; status?: string } | undefined;
    if (res?.status !== "SUCCESS") throw new Error(`${label}: status ${res?.status}`);
    const info = { txHash: sent.sendTransactionResponse?.hash, ledger: res.ledger };
    console.log(`[setup] ${label}: ${info.txHash}`);
    evidence.supporting[label] = info;
  };

  // Repeat runs start from zero exposure.
  for (const m of ["A", "B"] as const) {
    const c = market(borrower, m);
    const nextId = (await c.next_loan_id()).result;
    for (let id = 1n; id < nextId; id++) {
      const loan = (await c.get_loan({ loan_id: id })).result;
      if (loan.isOk()) {
        const l = loan.unwrap();
        if (l.borrower === borrower.publicKey() && Number(l.status) === 0) {
          await send(`cleanupRepay${m}${id}`, await c.repay({ borrower: borrower.publicKey(), loan_id: id }));
        }
      }
    }
  }

  const policyA = await activePolicy("A");
  const policyB = await activePolicy("B");
  const originalB = (await policies.get_active_policy({ market: ids.B })).result.unwrap();
  const termsOf = (p: typeof originalB) => ({
    min_income: p.min_income,
    max_dti_bps: p.max_dti_bps,
    min_assets: p.min_assets,
    collateral_bps: p.collateral_bps,
    apr_bps: p.apr_bps,
    duration_seconds: p.duration_seconds,
    max_principal: p.max_principal,
  });

  const valid500 = (await prepare(borrower, policyA, 500n)).args;
  await reject(
    "corruptedProof",
    "Valid public signals with Groth16 points A and C swapped.",
    5,
    "A",
    borrower,
    valid500,
    { ...valid500, proof: { ...valid500.proof, a: valid500.proof.c, c: valid500.proof.a } }
  );

  const aliased = BigInt("0x" + valid500.signals.nullifier.toString("hex")) + BN254_R;
  await reject(
    "nonCanonicalNullifier",
    "Nullifier replaced with nullifier + r, the same BN254 field element in different bytes.",
    6,
    "A",
    borrower,
    valid500,
    {
      ...valid500,
      signals: {
        ...valid500.signals,
        nullifier: Buffer.from(aliased.toString(16).padStart(64, "0"), "hex"),
      },
    }
  );

  const lpOwn = (await prepare(lp, policyA, 500n, lpCred)).args;
  const borrowerFrozenKey = xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: Address.fromString(controllerId).toScAddress(),
      key: xdr.ScVal.scvVec([
        xdr.ScVal.scvSymbol("Frozen"),
        xdr.ScVal.scvBytes(valid500.signals.credit_id),
      ]),
      durability: xdr.ContractDataDurability.persistent,
    })
  );
  await reject(
    "stolenProof",
    "Another account submits the borrower's valid, unused proof as its own.",
    5,
    "A",
    lp,
    lpOwn,
    { ...valid500, borrower: lp.publicKey() },
    [borrowerFrozenKey]
  );

  // The thief holds the borrower's passport file and proves for his own wallet. The proof is
  // valid, but the passport's owner is the borrower and the thief's wallet is not linked.
  const stolen = await prepare(lp, policyA, 500n, cred);
  const stolenIsValid = (
    await verifier.verify({ proof: stolen.args.proof, pub_signals: stolen.rawSignals })
  ).result.unwrap();
  if (stolenIsValid !== true) throw new Error("The stolen-passport proof must be cryptographically valid");
  await reject(
    "stolenPassport",
    "Another account holds the borrower's passport file and proves for its own wallet. The proof is valid, but that wallet is neither the passport's owner nor linked to it.",
    23,
    "A",
    lp,
    lpOwn,
    stolen.args,
    // The controller looks up Frozen(credit_id) and LinkedWallet(owner, wallet); control never did.
    [
      borrowerFrozenKey,
      xdr.LedgerKey.contractData(
        new xdr.LedgerKeyContractData({
          contract: Address.fromString(controllerId).toScAddress(),
          key: xdr.ScVal.scvVec([
            xdr.ScVal.scvSymbol("LinkedWallet"),
            xdr.ScVal.scvMap([
              new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("owner"), val: xdr.ScVal.scvBytes(stolen.args.signals.owner) }),
              new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("wallet"), val: Address.fromString(lp.publicKey()).toScVal() }),
            ]),
          ]),
          durability: xdr.ContractDataDurability.persistent,
        })
      ),
    ]
  );

  // The owner links the same wallet (both sign); it can then borrow on the passport. Unlinking
  // stops new loans again.
  const ctrlAs = (kp: Keypair) => new CreditControllerClient(optsFor(kp, controllerId));
  const linkTx = await ctrlAs(lp).link_wallet({ owner: borrower.publicKey(), wallet: lp.publicKey() });
  await linkTx.signAuthEntries({
    address: borrower.publicKey(),
    signAuthEntry: basicNodeSigner(borrower, net.passphrase).signAuthEntry,
  });
  await send("linkLpToBorrowerPassport", linkTx);
  const linkedLoan = (await prepare(lp, policyA, 300n, cred)).args;
  await send("linkedWalletBorrow300A", await market(lp, "A").borrow(linkedLoan));
  const linkedLoanId = BigInt((await market(lp, "A").next_loan_id()).result) - 1n;
  await send(
    "linkedWalletRepay300A",
    await market(lp, "A").repay({ borrower: lp.publicKey(), loan_id: linkedLoanId })
  );
  await send(
    "unlinkLpFromBorrowerPassport",
    await ctrlAs(borrower).unlink_wallet({
      by: borrower.publicKey(),
      owner: borrower.publicKey(),
      wallet: lp.publicKey(),
    })
  );

  const loan3000 = (await prepare(borrower, policyA, 3000n)).args;
  await send("borrow3000A", await market(borrower, "A").borrow(loan3000));
  await reject(
    "replayedProof",
    "The proof that opened the 3,000 ZUSD loan on Market A is submitted again.",
    10,
    "A",
    borrower,
    (await prepare(borrower, policyA, 3000n)).args,
    loan3000
  );

  const loan2500 = (await prepare(borrower, policyB, 2500n)).args;
  await send("borrow2500B", await market(borrower, "B").borrow(loan2500));
  const over = await prepare(borrower, policyB, 5000n);
  const verifierAccepts = (
    await verifier.verify({ proof: over.args.proof, pub_signals: over.rawSignals })
  ).result.unwrap();
  if (verifierAccepts !== true) throw new Error("5,000 ZUSD proof must be cryptographically valid");
  await reject(
    "sharedAllowanceExceeded",
    "Valid 5,000 ZUSD proof on Market B while 3,000 (A) + 2,500 (B) of the 10,000 allowance is in use. The verifier accepts the proof, the controller rejects the loan.",
    11,
    "B",
    borrower,
    (await prepare(borrower, policyB, 100n)).args,
    over.args
  );

  const beforeUpgrade = (await prepare(borrower, policyB, 100n)).args;
  const publishAndActivate = async (label: string, terms: ReturnType<typeof termsOf>) => {
    const pub = await policies.publish_policy({ market: ids.B, terms });
    const version = pub.result.unwrap().version;
    await send(`${label}Publish`, pub);
    await send(`${label}Activate`, await policies.activate_policy({ market: ids.B, version }));
    return version;
  };
  const strictVersion = await publishAndActivate("stricterPolicyB", {
    ...termsOf(originalB),
    min_income: 7000n * ZUSD,
    max_dti_bps: 2500,
  });
  try {
    await reject(
      "staleProofAfterPolicyUpgrade",
      `Valid, unused proof for policy version ${originalB.version} submitted after version ${strictVersion} became active.`,
      9,
      "B",
      borrower,
      (await prepare(borrower, await activePolicy("B"), 100n)).args,
      beforeUpgrade
    );
    const loanId = BigInt((await market(borrower, "B").next_loan_id()).result) - 1n;
    const active = (await market(borrower, "B").get_loan({ loan_id: loanId })).result.unwrap();
    await send(
      "repayLoanOpenedBeforePolicyUpgrade",
      await market(borrower, "B").repay({ borrower: borrower.publicKey(), loan_id: loanId })
    );
    evidence.supporting.loanPolicyVersionAtRepay = {
      loanPolicyVersion: active.policy_version,
      activePolicyVersion: strictVersion,
      interest: active.interest.toString(),
    };
  } finally {
    await publishAndActivate("restoredPolicyB", termsOf(originalB));
  }

  const loanA = BigInt((await market(borrower, "A").next_loan_id()).result) - 1n;
  await send(
    "repay3000A",
    await market(borrower, "A").repay({ borrower: borrower.publicKey(), loan_id: loanA })
  );
  const finalExposure = (await ctrl.get_exposure({ credit_id: loan3000.signals.credit_id })).result;
  if (finalExposure !== 0n) throw new Error(`Final exposure is ${finalExposure}, expected 0`);
  evidence.supporting.finalExposure = finalExposure.toString();

  const json = JSON.stringify(evidence, null, 2) + "\n";
  for (const dir of ["deployments/testnet", "apps/web/public/deployments"]) {
    mkdirSync(resolve(dir), { recursive: true });
    writeFileSync(resolve(dir, "rejection-evidence.json"), json);
  }
  console.log(`[reject] ${Object.keys(evidence.cases).length} rejected transactions recorded.`);
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
