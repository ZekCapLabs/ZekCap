// Generates real CreditAuthorizationV3 proofs for the Rust suites and writes
// crates/test-utils/src/v3.rs plus tests/fixtures/v3_proof_vectors.json.
// Scenario (spec 14 adapted to V3): A 3000 tUSDC Quartz, B 2500 tEURC Onyx, X 5000 tUSDC with an
// understated prior-risk bound (valid proof, controller must refuse), Y 5000 tEURC after A repaid.
import { mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join, resolve } from "path";
import { createHash } from "crypto";
import { StrKey } from "@stellar/stellar-sdk";
import { computeCreditDomain, hex32FromScalar } from "../sdk/credentials/codec.js";
import { RISK_FLAG_IDENTITY, RISK_FLAG_INCOME_VERIFIED, RISK_FLAG_NO_DELINQUENCY } from "../sdk/credentials/v3.js";
import { TIERS } from "../sdk/credentials/v3-tiers.js";
import {
  createBorrowerCommitmentPayload,
  issueOrRenewCredential,
  recombineEnvelopeWithSecret,
} from "../apps/issuer/src/roster.js";
import { proveCreditAuthorizationV3, type ProveV3Result } from "../sdk/prover/v3.js";

const ART = "circuits/artifacts-v3";
const OPTS = {
  wasm: resolve(`${ART}/credit_authorization_v3.wasm`),
  zkey: resolve(`${ART}/credit_authorization_v3_final.zkey`),
  vkey: resolve(`${ART}/verification_key.json`),
  singleThread: true,
};
const PASSPHRASE = "Test SDF Network ; September 2015";
const seedC = (s: string) => StrKey.encodeContract(createHash("sha256").update(s).digest());
const LEGACY = seedC("zekcap:controller:v1:testnet");
const MARKET_USDC = seedC("zekcap:v3:market:tusdc");
const MARKET_EURC = seedC("zekcap:v3:market:teurc");
const ISSUER = "GDG5KGISDQJBU7EJ2VFEP4GODRAIM73AJDJKK2IQOZGYQLCSMS4CASP3";
// A contract-type address so test SACs can hold balances without account entries.
const BORROWER = seedC("zekcap:v3:borrower");
const EPOCH = 20800n;
const TS = EPOCH * 86_400n + 3_600n;
const QUOTE_EXPIRY = TS + 600n;
const UNIT = 10_000_000n;
const USD = 1_000_000n;
const DAY = 86_400n;

interface Scenario {
  name: string;
  market: string;
  tier: number;
  principal: bigint;
  duration: bigint;
  requestUsd: bigint;
  priorRiskUsd: bigint;
  historyVersion: bigint;
  nonce: bigint;
}

const SCENARIOS: Scenario[] = [
  { name: "A", market: MARKET_USDC, tier: 0, principal: 3_000n * UNIT, duration: 90n * DAY, requestUsd: 3_100n * USD, priorRiskUsd: 0n, historyVersion: 0n, nonce: 301n },
  { name: "B", market: MARKET_EURC, tier: 1, principal: 2_500n * UNIT, duration: 180n * DAY, requestUsd: 2_700n * USD, priorRiskUsd: 3_100n * USD, historyVersion: 1n, nonce: 302n },
  { name: "X", market: MARKET_USDC, tier: 0, principal: 5_000n * UNIT, duration: 30n * DAY, requestUsd: 5_100n * USD, priorRiskUsd: 4_900n * USD, historyVersion: 2n, nonce: 303n },
  { name: "Y", market: MARKET_EURC, tier: 1, principal: 5_000n * UNIT, duration: 30n * DAY, requestUsd: 5_100n * USD, priorRiskUsd: 2_700n * USD, historyVersion: 3n, nonce: 304n },
];

const hex = (v: bigint | string) => hex32FromScalar(BigInt(v));
const rsTerms = (i: number) => {
  const t = TIERS[i].terms;
  return `TierTerms { collateral_bps: ${t.collateralBps}, reserve_bps: ${t.reserveBps}, maintenance_bps: ${t.maintenanceBps}, apr_bps: ${t.aprBps}, guarantee_apr_bps: ${t.guaranteeAprBps}, min_income: ${t.minIncome}, max_dti_bps: ${t.maxDtiBps}, min_liquid: ${t.minLiquid}, min_net_assets: ${t.minNetAssets}, min_relationship_days: ${t.minRelationshipDays}, required_flags: ${t.requiredFlags}, max_risk_ratio_bps: ${t.maxRiskRatioBps}, haircut_bps: ${t.haircutBps}, max_loan_usd: ${t.maxLoanUsd}, min_duration: ${t.minDuration}, max_duration: ${t.maxDuration}, min_volume_usd: ${t.minVolumeUsd}, min_count: ${t.minCount}, history_rule_version: ${t.historyRuleVersion} }`;
};

async function main() {
  const dir = mkdtempSync(join(tmpdir(), "zekcap-v3-vec-"));
  try {
    const creditDomain = await computeCreditDomain(PASSPHRASE, LEGACY);
    const init = await createBorrowerCommitmentPayload("v3-demo-borrower");
    const { envelope } = await issueOrRenewCredential(join(dir, "roster.json"), ISSUER, {
      ...init.issuerRequest,
      income: (8_000n * USD).toString(),
      monthlyDebt: (960n * USD).toString(),
      assets: (50_000n * USD).toString(),
      allowance: (10_000n * USD).toString(),
      expiryEpoch: (EPOCH + 200n).toString(),
      ownerAddress: BORROWER,
      v3: {
        totalAssets: (80_000n * USD).toString(),
        liabilities: (10_000n * USD).toString(),
        relationshipStartEpoch: (EPOCH - 400n).toString(),
        issuanceEpoch: (EPOCH - 1n).toString(),
        riskFlags: (RISK_FLAG_IDENTITY | RISK_FLAG_INCOME_VERIFIED | RISK_FLAG_NO_DELINQUENCY).toString(),
      },
    });
    const cred = await recombineEnvelopeWithSecret(envelope, init.localSecret.subjectSecretHex);

    const out: Record<string, ProveV3Result> = {};
    for (const s of SCENARIOS) {
      out[s.name] = await proveCreditAuthorizationV3(
        {
          credential: cred,
          creditDomain,
          borrowerAddress: BORROWER,
          marketAddress: s.market,
          tierId: BigInt(s.tier),
          policyVersion: 1n,
          terms: TIERS[s.tier].terms,
          principal: s.principal,
          requestUsd: s.requestUsd,
          priorRiskUsd: s.priorRiskUsd,
          duration: s.duration,
          quoteExpiry: QUOTE_EXPIRY,
          nonce: s.nonce,
          epoch: EPOCH,
          historyVersion: s.historyVersion,
        },
        OPTS
      );
      console.log(`[v3] ${s.name}: proved in ${out[s.name].provingTimeMs.toFixed(0)} ms`);
    }

    writeFileSync(
      resolve("tests/fixtures/v3_proof_vectors.json"),
      JSON.stringify(
        {
          note: "Synthetic demo passport; contains no secret.",
          passphrase: PASSPHRASE,
          epoch: EPOCH.toString(),
          ledgerTimestamp: TS.toString(),
          legacyController: LEGACY,
          markets: { tusdc: MARKET_USDC, teurc: MARKET_EURC },
          borrower: BORROWER,
          creditDomainHex: hex(creditDomain),
          rootHex: envelope.rootHex,
          scenarios: Object.fromEntries(
            SCENARIOS.map((s) => [s.name, { ...s, principal: s.principal.toString(), duration: s.duration.toString(), requestUsd: s.requestUsd.toString(), priorRiskUsd: s.priorRiskUsd.toString(), historyVersion: s.historyVersion.toString(), nonce: s.nonce.toString(), publicSignals: out[s.name].publicSignals, proof: out[s.name].sorobanProof }])
          ),
        },
        null,
        2
      )
    );

    const proofFn = (n: string) => {
      const p = out[n].sorobanProof as unknown as { a: string; b: string; c: string };
      return `pub fn proof_${n.toLowerCase()}(env: &Env) -> Groth16Proof {
    Groth16Proof { a: BytesN::from_array(env, &hx::<64>("${p.a.replace(/^0x/, "")}")), b: BytesN::from_array(env, &hx::<128>("${p.b.replace(/^0x/, "")}")), c: BytesN::from_array(env, &hx::<64>("${p.c.replace(/^0x/, "")}")) }
}`;
    };
    const sigFn = (n: string) => {
      const ps = out[n].publicSignals;
      const s = SCENARIOS.find((x) => x.name === n)!;
      const b = (i: number) => `BytesN::from_array(env, &hx::<32>("${hex(ps[i])}"))`;
      return `pub fn signals_${n.toLowerCase()}(env: &Env) -> PublicSignalsV3 {
    PublicSignalsV3 {
        root: ${b(0)},
        credit_id: ${b(1)},
        owner: ${b(2)},
        allowance_usd: ${ps[3]},
        policy_hash: ${b(4)},
        tier_id: ${ps[5]},
        market_binding: ${b(6)},
        borrower_binding: ${b(7)},
        principal: ${ps[8]},
        request_usd: ${ps[9]},
        prior_risk_usd: ${ps[10]},
        duration: ${ps[11]},
        quote_expiry: ${ps[12]},
        nonce: ${b(13)},
        nullifier: ${b(14)},
        epoch: ${ps[15]},
        domain: ${b(16)},
        history_version: ${ps[17]},
    }
}
pub fn request_${n.toLowerCase()}() -> BorrowRequest {
    BorrowRequest { tier_id: ${s.tier}, principal: ${s.principal}, duration: ${s.duration}, max_xlm: i128::MAX, max_interest: i128::MAX, max_premium: i128::MAX, min_net: 0, quote_expiry: ${QUOTE_EXPIRY} }
}`;
    };

    const rs = `// AUTO-GENERATED BY scripts/gen-rust-v3-vectors.ts. Do not edit by hand.
//! Real CreditAuthorizationV3 proofs for one synthetic passport (see tests/fixtures/v3_proof_vectors.json).
use soroban_sdk::{Address, BytesN, Env, String};
use zekcap_protocol_types::v3::{BorrowRequest, PublicSignalsV3, TierTerms};
use zekcap_protocol_types::Groth16Proof;

pub const V3_EPOCH: u64 = ${EPOCH};
pub const V3_LEDGER_TS: u64 = ${TS};
pub const V3_QUOTE_EXPIRY: u64 = ${QUOTE_EXPIRY};
pub const V3_ROOT_HEX: &str = "${envelope.rootHex}";
pub const V3_CREDIT_DOMAIN_HEX: &str = "${hex(creditDomain)}";
pub const V3_MARKET_TUSDC: &str = "${MARKET_USDC}";
pub const V3_MARKET_TEURC: &str = "${MARKET_EURC}";
pub const V3_BORROWER: &str = "${BORROWER}";

pub fn hx<const N: usize>(s: &str) -> [u8; N] {
    let b = s.as_bytes();
    assert_eq!(b.len(), N * 2);
    let mut out = [0u8; N];
    let d = |c: u8| match c {
        b'0'..=b'9' => c - b'0',
        b'a'..=b'f' => c - b'a' + 10,
        b'A'..=b'F' => c - b'A' + 10,
        _ => panic!("bad hex"),
    };
    for i in 0..N {
        out[i] = (d(b[2 * i]) << 4) | d(b[2 * i + 1]);
    }
    out
}

pub fn bytes32(env: &Env, s: &str) -> BytesN<32> {
    BytesN::from_array(env, &hx::<32>(s))
}

pub fn addr(env: &Env, s: &str) -> Address {
    Address::from_string(&String::from_str(env, s))
}

/// Tier terms identical to sdk/credentials/v3-tiers.ts.
pub fn tier_terms(tier: u32) -> TierTerms {
    match tier {
${TIERS.map((_, i) => `        ${i} => ${rsTerms(i)},`).join("\n")}
        _ => panic!("tier"),
    }
}

${["A", "B", "X", "Y"].map((n) => `${proofFn(n)}\n${sigFn(n)}`).join("\n\n")}
`;
    writeFileSync(resolve("crates/test-utils/src/v3.rs"), rs);
    console.log("[v3] wrote crates/test-utils/src/v3.rs and tests/fixtures/v3_proof_vectors.json");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  }
);
