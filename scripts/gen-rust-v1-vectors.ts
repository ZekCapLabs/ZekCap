import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { dirname, join, resolve } from "path";
import { createHash } from "crypto";
import { Address as StellarAddress, StrKey, xdr } from "@stellar/stellar-sdk";
import {
  BN254_R,
  computeCreditDomain,
  hex32FromScalar,
} from "../sdk/credentials/codec.js";
import {
  createBorrowerCommitmentPayload,
  exportCurrentEnvelopes,
  issueOrRenewCredential,
  recombineEnvelopeWithSecret,
} from "../apps/issuer/src/roster.js";
import { proveCreditAuthorizationV1, type ProvingPolicyParams } from "../sdk/prover/index.js";

const WASM_PATH = resolve("circuits/artifacts/credit_authorization.wasm");
const ZKEY_PATH = resolve("circuits/artifacts/credit_authorization_final.zkey");
const VKEY_PATH = resolve("circuits/artifacts/verification_key.json");
const TESTNET_PASSPHRASE = "Test SDF Network ; September 2015";

const MARKET_A_ADDR = StrKey.encodeContract(createHash("sha256").update("zekcap:market:A").digest());
const MARKET_B_ADDR = StrKey.encodeContract(createHash("sha256").update("zekcap:market:B").digest());
const CONTROLLER_ADDR = StrKey.encodeContract(
  createHash("sha256").update("zekcap:controller:v1:testnet").digest()
);
const ISSUER_ADDR = "GDG5KGISDQJBU7EJ2VFEP4GODRAIM73AJDJKK2IQOZGYQLCSMS4CASP3";
const BORROWER_ADDR = "GCJZBTIZUSGWNILYYULSZ76GPJYVS4INLOBH2HBKUHGV5JWKWRWMGGZK";
const BORROWER_C_ADDR = StrKey.encodeContract(createHash("sha256").update("zekcap:borrower:contract").digest());

const EPOCH = 20788n; // ledger timestamp 20788 * 86400 = 1796083200
const EXPIRY_EPOCH = 21000n;

const POLICY_A_V1: ProvingPolicyParams = {
  marketAddress: MARKET_A_ADDR,
  version: 1n,
  minIncome: 50_000_000_000n,
  maxDtiBps: 2000n,
  minAssets: 200_000_000_000n,
  collateralBps: 13000n,
  aprBps: 500n,
  durationSeconds: 7_776_000n, // 90d
  maxPrincipal: 100_000_000_000n,
};

const POLICY_B_V1: ProvingPolicyParams = {
  marketAddress: MARKET_B_ADDR,
  version: 1n,
  minIncome: 25_000_000_000n,
  maxDtiBps: 3500n,
  minAssets: 100_000_000_000n,
  collateralBps: 15000n,
  aprBps: 800n,
  durationSeconds: 15_552_000n, // 180d
  maxPrincipal: 100_000_000_000n,
};

// Note: assert valid address parsing once
StellarAddress.fromString(BORROWER_ADDR);
xdr.ScVal.scvAddress(StellarAddress.fromString(CONTROLLER_ADDR).toScAddress());

function hexByteLit(hex: string): string {
  const bytes = hex.match(/../g);
  if (!bytes) throw new Error("empty hex");
  return `[${bytes.map((b) => "0x" + b).join(", ")}]`;
}

async function main() {
  const tmpDir = mkdtempSync(join(tmpdir(), "zekcap-v1-vec-"));
  try {
    const creditDomain = await computeCreditDomain(TESTNET_PASSPHRASE, CONTROLLER_ADDR);

    // Use fixed deterministic issuer payload via createBorrowerCommitmentPayload
    const rosterPath = join(tmpDir, "roster.json");
    const attrs = {
      income: "80000000000", // 8,000 * 10^7
      monthlyDebt: "9600000000", // 960 * 10^7 (12% DTI)
      assets: "500000000000", // 50,000 * 10^7
      allowance: "100000000000", // 10,000 * 10^7
      expiryEpoch: EXPIRY_EPOCH.toString(),
    };
    const init = await createBorrowerCommitmentPayload("demo-borrower-1");
    const initC = await createBorrowerCommitmentPayload("demo-borrower-c");
    await issueOrRenewCredential(rosterPath, ISSUER_ADDR, {
      ...init.issuerRequest,
      ...attrs,
      ownerAddress: BORROWER_ADDR,
    });
    await issueOrRenewCredential(rosterPath, ISSUER_ADDR, {
      ...initC.issuerRequest,
      ...attrs,
      ownerAddress: BORROWER_C_ADDR,
    });
    const { envelopes } = await exportCurrentEnvelopes(rosterPath, ["demo-borrower-1", "demo-borrower-c"]);
    // Main wallet: BORROWER_ADDR
    const cred = await recombineEnvelopeWithSecret(envelopes[0], init.localSecret.subjectSecretHex);
    // Main wallet: BORROWER_C_ADDR, same root
    const credC = await recombineEnvelopeWithSecret(envelopes[1], initC.localSecret.subjectSecretHex);

    const proveOpts = {
      wasm: WASM_PATH,
      zkey: ZKEY_PATH,
      vkey: VKEY_PATH,
      singleThread: true,
    };

    const pBorrow3000A = await proveCreditAuthorizationV1(
      {
        credential: cred,
        creditDomain,
        borrowerAddress: BORROWER_ADDR,
        policy: POLICY_A_V1,
        amount: 30_000_000_000n,
        nonce: 101n,
        epoch: EPOCH,
      },
      proveOpts
    );

    const pBorrow2500B = await proveCreditAuthorizationV1(
      {
        credential: cred,
        creditDomain,
        borrowerAddress: BORROWER_ADDR,
        policy: POLICY_B_V1,
        amount: 25_000_000_000n,
        nonce: 102n,
        epoch: EPOCH,
      },
      proveOpts
    );

    const pBorrow5000B = await proveCreditAuthorizationV1(
      {
        credential: cred,
        creditDomain,
        borrowerAddress: BORROWER_ADDR,
        policy: POLICY_B_V1,
        amount: 50_000_000_000n,
        nonce: 103n,
        epoch: EPOCH,
      },
      proveOpts
    );

    const pBorrow5000BFresh = await proveCreditAuthorizationV1(
      {
        credential: cred,
        creditDomain,
        borrowerAddress: BORROWER_ADDR,
        policy: POLICY_B_V1,
        amount: 50_000_000_000n,
        nonce: 104n,
        epoch: EPOCH,
      },
      proveOpts
    );

    const pBorrowC3000A = await proveCreditAuthorizationV1(
      {
        credential: credC,
        creditDomain,
        borrowerAddress: BORROWER_C_ADDR,
        policy: POLICY_A_V1,
        amount: 30_000_000_000n,
        nonce: 105n,
        epoch: EPOCH,
      },
      proveOpts
    );

    const pBorrowC2500B = await proveCreditAuthorizationV1(
      {
        credential: credC,
        creditDomain,
        borrowerAddress: BORROWER_C_ADDR,
        policy: POLICY_B_V1,
        amount: 25_000_000_000n,
        nonce: 106n,
        epoch: EPOCH,
      },
      proveOpts
    );

    const pBorrowC5000B = await proveCreditAuthorizationV1(
      {
        credential: credC,
        creditDomain,
        borrowerAddress: BORROWER_C_ADDR,
        policy: POLICY_B_V1,
        amount: 50_000_000_000n,
        nonce: 107n,
        epoch: EPOCH,
      },
      proveOpts
    );

    const pBorrowC5000BFresh = await proveCreditAuthorizationV1(
      {
        credential: credC,
        creditDomain,
        borrowerAddress: BORROWER_C_ADDR,
        policy: POLICY_B_V1,
        amount: 50_000_000_000n,
        nonce: 108n,
        epoch: EPOCH,
      },
      proveOpts
    );

    // Wallet C borrowing on the passport whose main wallet is G: valid only after link_wallet.
    const pLinkedC3000A = await proveCreditAuthorizationV1(
      {
        credential: cred,
        creditDomain,
        borrowerAddress: BORROWER_C_ADDR,
        policy: POLICY_A_V1,
        amount: 30_000_000_000n,
        nonce: 109n,
        epoch: EPOCH,
      },
      proveOpts
    );

    const vectors = {
      passphrase: TESTNET_PASSPHRASE,
      epoch: Number(EPOCH),
      timestamp: Number(EPOCH * 86400n),
      expiryEpoch: Number(EXPIRY_EPOCH),
      addresses: {
        issuer: ISSUER_ADDR,
        borrower: BORROWER_ADDR,
        borrowerContract: BORROWER_C_ADDR,
        controller: CONTROLLER_ADDR,
        marketA: MARKET_A_ADDR,
        marketB: MARKET_B_ADDR,
      },
      rootHex: cred.envelope.rootHex,
      creditDomainHex: hex32FromScalar(creditDomain),
      creditIdHex: pBorrow3000A.sorobanSignalsHex[1],
      allowance: cred.envelope.attributes.allowance,
      proofs: {
        borrow3000A: {
          sorobanProof: pBorrow3000A.sorobanProof,
          signalsHex: pBorrow3000A.sorobanSignalsHex,
          amount: "30000000000",
        },
        borrow2500B: {
          sorobanProof: pBorrow2500B.sorobanProof,
          signalsHex: pBorrow2500B.sorobanSignalsHex,
          amount: "25000000000",
        },
        borrow5000B: {
          sorobanProof: pBorrow5000B.sorobanProof,
          signalsHex: pBorrow5000B.sorobanSignalsHex,
          amount: "50000000000",
        },
        borrow5000BFresh: {
          sorobanProof: pBorrow5000BFresh.sorobanProof,
          signalsHex: pBorrow5000BFresh.sorobanSignalsHex,
          amount: "50000000000",
        },
        borrowC3000A: {
          sorobanProof: pBorrowC3000A.sorobanProof,
          signalsHex: pBorrowC3000A.sorobanSignalsHex,
          amount: "30000000000",
        },
        borrowC2500B: {
          sorobanProof: pBorrowC2500B.sorobanProof,
          signalsHex: pBorrowC2500B.sorobanSignalsHex,
          amount: "25000000000",
        },
        borrowC5000B: {
          sorobanProof: pBorrowC5000B.sorobanProof,
          signalsHex: pBorrowC5000B.sorobanSignalsHex,
          amount: "50000000000",
        },
        borrowC5000BFresh: {
          sorobanProof: pBorrowC5000BFresh.sorobanProof,
          signalsHex: pBorrowC5000BFresh.sorobanSignalsHex,
          amount: "50000000000",
        },
        borrowLinkedC3000A: {
          sorobanProof: pLinkedC3000A.sorobanProof,
          signalsHex: pLinkedC3000A.sorobanSignalsHex,
          amount: "30000000000",
        },
      },
      nonCanonicalSignal3PlusRHex: hex32FromScalar(BigInt("0x" + pBorrow3000A.sorobanSignalsHex[7])).replace(/.$/, "x"),
      rPlusNonceHex: (BigInt("0x" + pBorrow3000A.sorobanSignalsHex[7]) + BN254_R)
        .toString(16)
        .padStart(64, "0"),
    };

    mkdirSync(resolve("tests/fixtures"), { recursive: true });
    writeFileSync(resolve("tests/fixtures/v1_proof_vectors.json"), JSON.stringify(vectors, null, 2));

    const emitProofStruct = (
      fnName: string,
      p: { sorobanProof: { a: string; b: string; c: string }; signalsHex: string[]; amount: string }
    ) => `pub fn ${fnName}(env: &Env) -> (Groth16Proof, PublicSignals, Vec<BytesN<32>>) {
    let a = BytesN::from_array(env, &${hexByteLit(p.sorobanProof.a)});
    let b = BytesN::from_array(env, &${hexByteLit(p.sorobanProof.b)});
    let c = BytesN::from_array(env, &${hexByteLit(p.sorobanProof.c)});
    let proof = Groth16Proof { a, b, c };
    let raw_arr: [[u8; 32]; 12] = [
${p.signalsHex.map((s) => `        ${hexByteLit(s)},`).join("\n")}
    ];
    let mut raw = Vec::new(env);
    for item in raw_arr {
        raw.push_back(BytesN::from_array(env, &item));
    }
    let signals = PublicSignals {
        root: raw.get(0).unwrap(),
        credit_id: raw.get(1).unwrap(),
        allowance: ${vectors.allowance}i128,
        policy_hash: raw.get(3).unwrap(),
        amount: ${p.amount}i128,
        market_binding: raw.get(5).unwrap(),
        borrower_binding: raw.get(6).unwrap(),
        nonce: raw.get(7).unwrap(),
        nullifier: raw.get(8).unwrap(),
        epoch: ${vectors.epoch}u64,
        domain: raw.get(10).unwrap(),
        owner: raw.get(11).unwrap(),
    };
    (proof, signals, raw)
}`;

    const rustLib = `// AUTO-GENERATED BY scripts/gen-rust-v1-vectors.ts — DO NOT HAND-EDIT
#![no_std]

pub mod v3;

use soroban_sdk::{Address, BytesN, Env, String, Vec};
use zekcap_protocol_types::{Groth16Proof, PolicyTerms, PublicSignals};

pub const DEMO_PASSPHRASE: &[u8] = b"${TESTNET_PASSPHRASE}";

/// Gives the test ledger the Testnet network id, which CreditController::init_domains checks.
pub fn use_testnet_network_id(env: &soroban_sdk::Env) {
    use soroban_sdk::testutils::Ledger as _;
    let id: [u8; 32] = env
        .crypto()
        .sha256(&soroban_sdk::Bytes::from_slice(env, DEMO_PASSPHRASE))
        .to_array();
    env.ledger().with_mut(|li| li.network_id = id);
}

pub fn demo_passphrase(env: &soroban_sdk::Env) -> soroban_sdk::String {
    soroban_sdk::String::from_bytes(env, DEMO_PASSPHRASE)
}

pub const DEMO_EPOCH: u64 = ${vectors.epoch};
pub const DEMO_LEDGER_TS: u64 = ${vectors.timestamp};
pub const DEMO_EXPIRY_EPOCH: u64 = ${vectors.expiryEpoch};
pub const DEMO_ALLOWANCE: i128 = ${vectors.allowance};
pub const R_PLUS_NONCE_HEX: [u8; 32] = ${hexByteLit(vectors.rPlusNonceHex)};

pub fn canonical_addresses(env: &Env) -> (Address, Address, Address, Address, Address) {
    (
        Address::from_string(&String::from_str(env, "${ISSUER_ADDR}")),
        Address::from_string(&String::from_str(env, "${BORROWER_ADDR}")),
        Address::from_string(&String::from_str(env, "${CONTROLLER_ADDR}")),
        Address::from_string(&String::from_str(env, "${MARKET_A_ADDR}")),
        Address::from_string(&String::from_str(env, "${MARKET_B_ADDR}")),
    )
}

pub fn borrower_contract_address(env: &Env) -> Address {
    Address::from_string(&String::from_str(env, "${BORROWER_C_ADDR}"))
}

pub fn policy_a_v1_terms() -> PolicyTerms {
    PolicyTerms {
        min_income: 50_000_000_000,
        max_dti_bps: 2000,
        min_assets: 200_000_000_000,
        collateral_bps: 13000,
        apr_bps: 500,
        duration_seconds: 7_776_000,
        max_principal: 100_000_000_000,
    }
}

pub fn policy_b_v1_terms() -> PolicyTerms {
    PolicyTerms {
        min_income: 25_000_000_000,
        max_dti_bps: 3500,
        min_assets: 100_000_000_000,
        collateral_bps: 15000,
        apr_bps: 800,
        duration_seconds: 15_552_000,
        max_principal: 100_000_000_000,
    }
}

${emitProofStruct("vector_borrow_3000_a", vectors.proofs.borrow3000A)}

${emitProofStruct("vector_borrow_2500_b", vectors.proofs.borrow2500B)}

${emitProofStruct("vector_borrow_5000_b", vectors.proofs.borrow5000B)}

${emitProofStruct("vector_borrow_5000_b_fresh", vectors.proofs.borrow5000BFresh)}

${emitProofStruct("vector_borrow_c_3000_a", vectors.proofs.borrowC3000A)}

${emitProofStruct("vector_borrow_c_2500_b", vectors.proofs.borrowC2500B)}

${emitProofStruct("vector_borrow_c_5000_b", vectors.proofs.borrowC5000B)}

${emitProofStruct("vector_borrow_c_5000_b_fresh", vectors.proofs.borrowC5000BFresh)}

/// Wallet C on the passport whose main wallet is G. Refused with WalletNotLinked until G links C.
${emitProofStruct("vector_borrow_linked_c_3000_a", vectors.proofs.borrowLinkedC3000A)}
`;

    mkdirSync(dirname("crates/test-utils/src/lib.rs"), { recursive: true });
    writeFileSync(
      resolve("crates/test-utils/Cargo.toml"),
      `[package]
name = "zekcap-test-utils"
version.workspace = true
edition.workspace = true
license.workspace = true

[dependencies]
soroban-sdk = { workspace = true }
zekcap-protocol-types = { workspace = true }
`
    );
    writeFileSync(resolve("crates/test-utils/src/lib.rs"), rustLib);

    console.log("Generated crates/test-utils and tests/fixtures/v1_proof_vectors.json cleanly.");
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
