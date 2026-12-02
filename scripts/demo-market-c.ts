import { randomBytes } from "crypto";
import { execFileSync } from "child_process";
import { mkdirSync, readFileSync, writeFileSync } from "fs";
import { resolve } from "path";
import { Keypair, rpc as SorobanRpc } from "@stellar/stellar-sdk";
import { basicNodeSigner } from "@stellar/stellar-sdk/contract";
import { hexToBytes } from "../sdk/credentials/codec.js";
import {
  proveCreditAuthorizationV1,
  type ProvingPolicyParams,
} from "../sdk/prover/index.js";
import type { LocalBorrowerCredential } from "../apps/issuer/src/roster.js";
import { Client as PolicyRegistryClient } from "../sdk/bindings/policyRegistry/src/index.js";
import { Client as CreditControllerClient } from "../sdk/bindings/creditController/src/index.js";
import { Client as LendingMarketClient } from "../sdk/bindings/marketA/src/index.js";

const RPC_URL = "https://soroban-testnet.stellar.org";
const HORIZON_URL = "https://horizon-testnet.stellar.org";
const WASM_PATH = resolve("circuits/artifacts/credit_authorization.wasm");
const ZKEY_PATH = resolve("circuits/artifacts/credit_authorization_final.zkey");
const VKEY_PATH = resolve("circuits/artifacts/verification_key.json");
const MARKET_WASM_PATH = resolve("target/wasm32v1-none/release/lending_market.wasm");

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

async function getLatestLedgerEpoch(): Promise<{ ledgerSeq: number; epoch: bigint }> {
  const res = await fetch(`${HORIZON_URL}/ledgers?order=desc&limit=1`);
  const json = (await res.json()) as {
    _embedded: { records: { sequence: number; closed_at: string }[] };
  };
  const rec = json._embedded.records[0];
  const ts = Math.floor(new Date(rec.closed_at).getTime() / 1000);
  return {
    ledgerSeq: rec.sequence,
    epoch: BigInt(Math.floor(ts / 86400)),
  };
}

function randomNonce(): bigint {
  return BigInt("0x" + randomBytes(8).toString("hex")) + 10_000n;
}

function extractTxHash(sent: {
  sendTransactionResponse?: { hash?: string };
  getTransactionResponse?: { txHash?: string; ledger?: number };
}) {
  return {
    txHash: sent.sendTransactionResponse?.hash ?? sent.getTransactionResponse?.txHash ?? null,
    ledger: sent.getTransactionResponse?.ledger ?? null,
  };
}

async function main() {
  const manifest = JSON.parse(readFileSync(resolve("deployments/testnet/manifest.json"), "utf8"));
  const cred = JSON.parse(
    readFileSync(resolve(".local/demo-borrower-credential.json"), "utf8")
  ) as LocalBorrowerCredential;

  const passphrase: string = manifest.networkPassphrase;
  const controllerId: string = manifest.contracts.creditController.contractId;
  const polRegId: string = manifest.contracts.policyRegistry.contractId;
  const assetId: string = manifest.asset.sacContractId;

  const kpAdmin = getSecretKeypair("zekcap-admin");
  const kpLp = getSecretKeypair("zekcap-lp");
  const kpBorrower = getSecretKeypair("zekcap-borrower");
  const adminAddr = kpAdmin.publicKey();
  const lpAddr = kpLp.publicKey();
  const borrowerAddr = kpBorrower.publicKey();

  let wasmHash = "";
  let marketCId = (process.env.REUSE_MARKET_C ?? "").trim();
  if (!marketCId) {
    console.log("[market-c] Ensuring lending_market.wasm is uploaded on Stellar Testnet...");
    wasmHash = execFileSync(
      "stellar",
      [
        "contract",
        "upload",
        "--wasm",
        MARKET_WASM_PATH,
        "--source-account",
        "zekcap-admin",
        "--network",
        "testnet",
      ],
      { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }
    ).trim();

    const deploySalt = randomBytes(32).toString("hex");
    console.log(`[market-c] Deploying independent Market C contract (wasmHash=${wasmHash})...`);
    marketCId = execFileSync(
      "stellar",
      [
        "contract",
        "deploy",
        "--wasm-hash",
        wasmHash,
        "--salt",
        deploySalt,
        "--source-account",
        "zekcap-admin",
        "--network",
        "testnet",
        "--",
        "--admin",
        adminAddr,
        "--controller",
        controllerId,
        "--asset",
        assetId,
        "--policy_registry",
        polRegId,
      ],
      { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }
    ).trim();
    console.log(`[market-c] Deployed live Market C contractId=${marketCId}`);
  } else {
    console.log(`[market-c] Resuming existing live Market C contractId=${marketCId}`);
    wasmHash = JSON.parse(readFileSync(resolve("caatinga.artifacts.json"), "utf8"))
      .networks.testnet.contracts.marketA.wasmHash;
  }

  const common = { rpcUrl: RPC_URL, networkPassphrase: passphrase };
  const ctrlAdmin = new CreditControllerClient({
    ...common,
    contractId: controllerId,
    publicKey: adminAddr,
    signTransaction: makeSigner(kpAdmin, passphrase),
  });
  const polAdmin = new PolicyRegistryClient({
    ...common,
    contractId: polRegId,
    publicKey: adminAddr,
    signTransaction: makeSigner(kpAdmin, passphrase),
  });
  const mcLp = new LendingMarketClient({
    ...common,
    contractId: marketCId,
    publicKey: lpAddr,
    signTransaction: makeSigner(kpLp, passphrase),
  });
  const mcBorrower = new LendingMarketClient({
    ...common,
    contractId: marketCId,
    publicKey: borrowerAddr,
    signTransaction: makeSigner(kpBorrower, passphrase),
  });

  const alreadyEnabled = (
    await (await ctrlAdmin.is_market_enabled({ market: marketCId })).simulate()
  ).result;
  let regSent: Awaited<ReturnType<Awaited<ReturnType<typeof ctrlAdmin.register_market>>["signAndSend"]>> | null = null;
  if (!alreadyEnabled) {
    console.log("[market-c] Registering Market C inside existing CreditController...");
    regSent = await (await ctrlAdmin.register_market({ market: marketCId })).signAndSend();
  }
  const enabledAfterReg = (
    await (await ctrlAdmin.is_market_enabled({ market: marketCId })).simulate()
  ).result;
  if (!enabledAfterReg) {
    throw new Error("Expected CreditController.is_market_enabled(marketC) === true");
  }

  const terms = {
    min_income: 30_000_000_000n,
    max_dti_bps: 3000,
    min_assets: 150_000_000_000n,
    collateral_bps: 14000,
    apr_bps: 600,
    duration_seconds: 7_776_000n,
    max_principal: 100_000_000_000n,
  };
  let activePolicy = (
    await (await polAdmin.get_active_policy({ market: marketCId })).simulate()
  ).result;
  let pubSent: Awaited<ReturnType<Awaited<ReturnType<typeof polAdmin.publish_policy>>["signAndSend"]>> | null = null;
  let actSent: Awaited<ReturnType<Awaited<ReturnType<typeof polAdmin.activate_policy>>["signAndSend"]>> | null = null;
  if (!activePolicy.isOk()) {
    console.log("[market-c] Publishing & activating Policy V1 for Market C...");
    pubSent = await (
      await polAdmin.publish_policy({ market: marketCId, terms })
    ).signAndSend();
    const published = pubSent.result.unwrap();
    actSent = await (
      await polAdmin.activate_policy({ market: marketCId, version: published.version })
    ).signAndSend();
    activePolicy = (
      await (await polAdmin.get_active_policy({ market: marketCId })).simulate()
    ).result;
  }
  const published = activePolicy.unwrap();

  const poolBefore = (await (await mcLp.get_pool()).simulate()).result.unwrap();
  let depSent: Awaited<ReturnType<Awaited<ReturnType<typeof mcLp.deposit>>["signAndSend"]>> | null = null;
  if (poolBefore.available_liquidity < 10_000_000_000n) {
    console.log("[market-c] LP depositing 1,000 ZUSD liquidity into Market C...");
    depSent = await (
      await mcLp.deposit({ lp: lpAddr, amount: 10_000_000_000n, min_shares: 0n })
    ).signAndSend();
  }

  const { epoch } = await getLatestLedgerEpoch();
  const policyC: ProvingPolicyParams = {
    marketAddress: marketCId,
    version: BigInt(published.version),
    minIncome: published.min_income,
    maxDtiBps: BigInt(published.max_dti_bps),
    minAssets: published.min_assets,
    collateralBps: BigInt(published.collateral_bps),
    aprBps: BigInt(published.apr_bps),
    durationSeconds: published.duration_seconds,
    maxPrincipal: published.max_principal,
  };
  const pr = await proveCreditAuthorizationV1(
    {
      credential: cred,
      creditDomain: BigInt("0x" + manifest.domains.creditDomainHex),
      borrowerAddress: borrowerAddr,
      policy: policyC,
      amount: 5_000_000_000n, // 500 ZUSD
      nonce: randomNonce(),
      epoch,
    },
    { wasm: WASM_PATH, zkey: ZKEY_PATH, vkey: VKEY_PATH, singleThread: true }
  );

  const proof = {
    a: Buffer.from(hexToBytes(pr.sorobanProof.a)),
    b: Buffer.from(hexToBytes(pr.sorobanProof.b)),
    c: Buffer.from(hexToBytes(pr.sorobanProof.c)),
  };
  const signals = {
    root: Buffer.from(hexToBytes(pr.sorobanSignalsHex[0])),
    credit_id: Buffer.from(hexToBytes(pr.sorobanSignalsHex[1])),
    allowance: BigInt(pr.publicSignals[2]),
    policy_hash: Buffer.from(hexToBytes(pr.sorobanSignalsHex[3])),
    amount: BigInt(pr.publicSignals[4]),
    market_binding: Buffer.from(hexToBytes(pr.sorobanSignalsHex[5])),
    borrower_binding: Buffer.from(hexToBytes(pr.sorobanSignalsHex[6])),
    nonce: Buffer.from(hexToBytes(pr.sorobanSignalsHex[7])),
    nullifier: Buffer.from(hexToBytes(pr.sorobanSignalsHex[8])),
    epoch: BigInt(pr.publicSignals[9]),
    domain: Buffer.from(hexToBytes(pr.sorobanSignalsHex[10])),
    owner: Buffer.from(hexToBytes(pr.sorobanSignalsHex[11])),
  };

  console.log("[market-c] Borrowing 500 ZUSD on live Market C with Groth16 proof...");
  const borrowSent = await (
    await mcBorrower.borrow({
      borrower: borrowerAddr,
      amount: 5_000_000_000n,
      max_collateral: 10_000_000_000n,
      max_interest: 2_000_000_000n,
      proof,
      signals,
    })
  ).signAndSend();
  const loanC = borrowSent.result.unwrap();

  const expMarketC = (
    await (
      await ctrlAdmin.get_market_exposure({
        market: marketCId,
        credit_id: signals.credit_id,
      })
    ).simulate()
  ).result;
  const expGlobal = (
    await (await ctrlAdmin.get_exposure({ credit_id: signals.credit_id })).simulate()
  ).result;
  if (expMarketC !== 5_000_000_000n || expGlobal < 5_000_000_000n) {
    throw new Error(
      `Unexpected Market C exposure after borrow: market=${expMarketC}, global=${expGlobal}`
    );
  }

  console.log("[market-c] Repaying Market C loan & withdrawing LP principal + interest...");
  const repaySent = await (
    await mcBorrower.repay({ borrower: borrowerAddr, loan_id: loanC.id })
  ).signAndSend();
  const shares = (await (await mcLp.get_shares({ lp: lpAddr })).simulate()).result;
  const wdSent = await (
    await mcLp.withdraw({ lp: lpAddr, shares, min_amount: 0n })
  ).signAndSend();

  const expMarketCAfter = (
    await (
      await ctrlAdmin.get_market_exposure({
        market: marketCId,
        credit_id: signals.credit_id,
      })
    ).simulate()
  ).result;
  if (expMarketCAfter !== 0n) {
    throw new Error(`Expected Market C exposure 0 after repay, got ${expMarketCAfter}`);
  }

  console.log("[market-c] Disabling Market C after lifecycle proof so core UI pools remain clean...");
  const disSent = await (await ctrlAdmin.disable_market({ market: marketCId })).signAndSend();

  const latest = await new SorobanRpc.Server(RPC_URL).getLatestLedger();
  const report = {
    network: "testnet",
    executedAt: new Date().toISOString(),
    latestLedger: latest.sequence,
    existingControllerId: controllerId,
    existingPolicyRegistryId: polRegId,
    marketCContractId: marketCId,
    marketCWasmHash: wasmHash,
    policyVersion: published.version,
    policyHash: Buffer.from(published.hash).toString("hex"),
    provingTimeMs: Math.round(pr.provingTimeMs),
    loanId: loanC.id.toString(),
    principal: loanC.principal.toString(),
    collateral: loanC.collateral.toString(),
    interest: loanC.interest.toString(),
    marketCExposureDuringLoan: expMarketC.toString(),
    marketCExposureAfterRepay: expMarketCAfter.toString(),
    txs: {
      registerMarket: regSent ? extractTxHash(regSent) : { status: "already_registered_prior_step" },
      publishPolicy: pubSent ? extractTxHash(pubSent) : { status: "already_published_prior_step" },
      activatePolicy: actSent ? extractTxHash(actSent) : { status: "already_activated_prior_step" },
      lpDeposit: depSent ? extractTxHash(depSent) : { status: "already_deposited_prior_step" },
      borrow500MarketC: extractTxHash(borrowSent),
      repay500MarketC: extractTxHash(repaySent),
      lpWithdraw: extractTxHash(wdSent),
      disableMarketAfterDemo: extractTxHash(disSent),
    },
  };

  mkdirSync(resolve("deployments/testnet"), { recursive: true });
  mkdirSync(resolve("apps/web/public/deployments"), { recursive: true });
  const json = JSON.stringify(report, null, 2);
  writeFileSync(resolve("deployments/testnet/market-c-evidence.json"), json);
  writeFileSync(resolve("apps/web/public/deployments/market-c-evidence.json"), json);
  console.log("[market-c] Live Testnet Market C pluggability proof COMPLETE!");
  console.log(json);
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
