import { mkdirSync, writeFileSync } from "fs";
import { dirname } from "path";
import { createHash } from "crypto";
import { StrKey } from "@stellar/stellar-sdk";
import {
  BN254_FP,
  BN254_R,
  CIRCUIT_VERSION_V1_NUM,
  addressBinding,
  computeCreditDomain,
  computeCreditId,
  computeEmptyLeaf,
  computeLeaf,
  computeMerkleNode,
  computeNullifier,
  computePolicyHash,
  computeProofDomain,
  computeSecretCommitment,
  hex32FromScalar,
} from "../sdk/credentials/codec.js";

function syntheticContractId(label: string): string {
  const hash = createHash("sha256").update(label).digest();
  return StrKey.encodeContract(hash);
}

const TESTNET_PASSPHRASE = "Test SDF Network ; September 2015";
const STANDALONE_PASSPHRASE = "Standalone Network ; February 2017";

async function main() {
  const controllerAddr1 = syntheticContractId("zekcap:controller:v1:testnet");
  const controllerAddr2 = syntheticContractId("zekcap:controller:v2:standalone");
  const marketAAddr = syntheticContractId("zekcap:market:A");
  const marketBAddr = syntheticContractId("zekcap:market:B");
  const verifierAddr = "CCRCXMH5RJ6UOIQ37H6JDGZVBKUPNTN7YUVI3EOIJ2MB6ICZJP73H52W";

  const addresses = [
    { label: "deployer_g", address: "GD3UG2MEPEDGEVLA3RP55GLXCANHQE2BADZSTMH5MBSPGZGLAOQ77U7Q" },
    { label: "admin_g", address: "GBRRV3R77DS6YNJN7VHEEZLYQHRD2WMAPIA7YZHRJALSENSUKEPZEEDM" },
    { label: "issuer_g", address: "GDG5KGISDQJBU7EJ2VFEP4GODRAIM73AJDJKK2IQOZGYQLCSMS4CASP3" },
    { label: "lp_g", address: "GDGMJXUPJJYNU6PS6NLHRTT3VKEZSPWBNKA7R7CPU247CXTP2WWGSRKW" },
    { label: "borrower_g", address: "GCJZBTIZUSGWNILYYULSZ76GPJYVS4INLOBH2HBKUHGV5JWKWRWMGGZK" },
    { label: "verifier_c", address: verifierAddr },
    { label: "controller_c", address: controllerAddr1 },
    { label: "market_a_c", address: marketAAddr },
    { label: "market_b_c", address: marketBAddr },
  ];

  const addressVectors = await Promise.all(
    addresses.map(async (item) => ({
      ...item,
      bindingHex: hex32FromScalar(await addressBinding(item.address)),
      bindingDec: (await addressBinding(item.address)).toString(),
    }))
  );

  const domains = [
    {
      label: "testnet_v1",
      passphrase: TESTNET_PASSPHRASE,
      controller: controllerAddr1,
      circuitVersion: Number(CIRCUIT_VERSION_V1_NUM),
      creditDomainHex: hex32FromScalar(
        await computeCreditDomain(TESTNET_PASSPHRASE, controllerAddr1)
      ),
      proofDomainHex: hex32FromScalar(
        await computeProofDomain(CIRCUIT_VERSION_V1_NUM, TESTNET_PASSPHRASE, controllerAddr1)
      ),
    },
    {
      label: "standalone_v1",
      passphrase: STANDALONE_PASSPHRASE,
      controller: controllerAddr2,
      circuitVersion: Number(CIRCUIT_VERSION_V1_NUM),
      creditDomainHex: hex32FromScalar(
        await computeCreditDomain(STANDALONE_PASSPHRASE, controllerAddr2)
      ),
      proofDomainHex: hex32FromScalar(
        await computeProofDomain(
          CIRCUIT_VERSION_V1_NUM,
          STANDALONE_PASSPHRASE,
          controllerAddr2
        )
      ),
    },
  ];

  const emptyLeafHex = hex32FromScalar(await computeEmptyLeaf());

  const secretSmall = 9876543210123456789n;
  const secretLarge = BN254_R - 42n;
  const salt1 = 111222333444555666777n;
  const salt2 = BN254_R - 777n;

  const secretCommitment1 = await computeSecretCommitment(secretSmall);
  const secretCommitment2 = await computeSecretCommitment(secretLarge);

  // Realistic 7-decimal SAC amounts + boundary u64 values
  const leafCases = [
    {
      label: "demo_borrower_v1",
      secretCommitmentHex: hex32FromScalar(secretCommitment1),
      saltHex: hex32FromScalar(salt1),
      income: "80000000000", // 8,000 * 10^7
      monthlyDebt: "9600000000", // 960 * 10^7 (12% DTI)
      assets: "500000000000", // 50,000 * 10^7
      allowance: "100000000000", // 10,000 * 10^7
      expiryEpoch: "21000",
      schemaVersion: "2",
      ownerHex: hex32FromScalar(await addressBinding("GCJZBTIZUSGWNILYYULSZ76GPJYVS4INLOBH2HBKUHGV5JWKWRWMGGZK")),
    },
    {
      label: "edge_u64_max",
      secretCommitmentHex: hex32FromScalar(secretCommitment2),
      saltHex: hex32FromScalar(salt2),
      income: "18446744073709551615", // 2^64 - 1
      monthlyDebt: "0",
      assets: "0",
      allowance: "18446744073709551615",
      expiryEpoch: "18446744073709551615",
      schemaVersion: "2",
      // Unbound demo passport (ADR 0003)
      ownerHex: hex32FromScalar(0n),
    },
  ];

  const leafVectors = await Promise.all(
    leafCases.map(async (c) => {
      const h = await computeLeaf({
        secretCommitment: BigInt("0x" + c.secretCommitmentHex),
        salt: BigInt("0x" + c.saltHex),
        income: BigInt(c.income),
        monthlyDebt: BigInt(c.monthlyDebt),
        assets: BigInt(c.assets),
        allowance: BigInt(c.allowance),
        expiryEpoch: BigInt(c.expiryEpoch),
        owner: BigInt("0x" + c.ownerHex),
        schemaVersion: BigInt(c.schemaVersion),
      });
      return {
        ...c,
        leafHex: hex32FromScalar(h),
        leafDec: h.toString(),
      };
    })
  );

  const merkleLeft = BigInt("0x" + leafVectors[0].leafHex);
  const merkleRight = BigInt("0x" + emptyLeafHex);
  const merkleParent = await computeMerkleNode(merkleLeft, merkleRight);

  const marketABinding = BigInt("0x" + addressVectors.find((x) => x.label === "market_a_c")!.bindingHex);
  const marketBBinding = BigInt("0x" + addressVectors.find((x) => x.label === "market_b_c")!.bindingHex);
  const borrowerBinding = BigInt("0x" + addressVectors.find((x) => x.label === "borrower_g")!.bindingHex);
  const domV1 = BigInt("0x" + domains[0].proofDomainHex);
  const credDomV1 = BigInt("0x" + domains[0].creditDomainHex);

  const policyInputs = [
    {
      label: "market_a_conservative_v1",
      marketAddress: marketAAddr,
      marketBindingHex: hex32FromScalar(marketABinding),
      version: 1,
      minIncome: "50000000000",
      maxDtiBps: 2000,
      minAssets: "200000000000",
      collateralBps: 13000,
      aprBps: 500,
      durationSeconds: "7776000", // 90 days
      maxPrincipal: "100000000000",
    },
    {
      label: "market_b_flexible_v1",
      marketAddress: marketBAddr,
      marketBindingHex: hex32FromScalar(marketBBinding),
      version: 1,
      minIncome: "25000000000",
      maxDtiBps: 3500,
      minAssets: "100000000000",
      collateralBps: 15000,
      aprBps: 800,
      durationSeconds: "15552000", // 180 days
      maxPrincipal: "100000000000",
    },
    {
      label: "market_b_strict_v2",
      marketAddress: marketBAddr,
      marketBindingHex: hex32FromScalar(marketBBinding),
      version: 2,
      minIncome: "90000000000", // rejects demo borrower's 8,000 income
      maxDtiBps: 2500,
      minAssets: "250000000000",
      collateralBps: 14000,
      aprBps: 700,
      durationSeconds: "15552000",
      maxPrincipal: "100000000000",
    },
  ];

  const policyVectors = await Promise.all(
    policyInputs.map(async (p) => {
      const h = await computePolicyHash({
        marketBinding: BigInt("0x" + p.marketBindingHex),
        version: BigInt(p.version),
        minIncome: BigInt(p.minIncome),
        maxDtiBps: BigInt(p.maxDtiBps),
        minAssets: BigInt(p.minAssets),
        collateralBps: BigInt(p.collateralBps),
        aprBps: BigInt(p.aprBps),
        durationSeconds: BigInt(p.durationSeconds),
        maxPrincipal: BigInt(p.maxPrincipal),
      });
      return {
        ...p,
        policyHashHex: hex32FromScalar(h),
        policyHashDec: h.toString(),
      };
    })
  );

  const creditId1 = await computeCreditId(secretSmall, credDomV1);
  const creditId2 = await computeCreditId(secretLarge, credDomV1);

  const nonce1 = 42424242n;
  const nonce2 = 42424243n;
  const epoch = 20788n;
  const policyHashA = BigInt("0x" + policyVectors[0].policyHashHex);
  const policyHashB = BigInt("0x" + policyVectors[1].policyHashHex);

  const nullifier1 = await computeNullifier({
    subjectSecret: secretSmall,
    domain: domV1,
    marketBinding: marketABinding,
    nonce: nonce1,
    borrowerBinding,
    amount: 30000000000n,
    policyHash: policyHashA,
    epoch,
  });

  const nullifier2 = await computeNullifier({
    subjectSecret: secretSmall,
    domain: domV1,
    marketBinding: marketBBinding,
    nonce: nonce2,
    borrowerBinding,
    amount: 25000000000n,
    policyHash: policyHashB,
    epoch,
  });

  const vectors = {
    constants: {
      bn254RDec: BN254_R.toString(),
      bn254FpDec: BN254_FP.toString(),
      emptyLeafHex,
    },
    addresses: addressVectors,
    domains,
    commitments: [
      {
        label: "secret_small",
        secretHex: hex32FromScalar(secretSmall),
        commitmentHex: hex32FromScalar(secretCommitment1),
      },
      {
        label: "secret_large",
        secretHex: hex32FromScalar(secretLarge),
        commitmentHex: hex32FromScalar(secretCommitment2),
      },
    ],
    leaves: leafVectors,
    merklePair: {
      leftHex: leafVectors[0].leafHex,
      rightHex: emptyLeafHex,
      parentHex: hex32FromScalar(merkleParent),
    },
    creditIds: [
      {
        label: "credit_id_1",
        secretHex: hex32FromScalar(secretSmall),
        creditDomainHex: domains[0].creditDomainHex,
        creditIdHex: hex32FromScalar(creditId1),
      },
      {
        label: "credit_id_2",
        secretHex: hex32FromScalar(secretLarge),
        creditDomainHex: domains[0].creditDomainHex,
        creditIdHex: hex32FromScalar(creditId2),
      },
    ],
    policies: policyVectors,
    nullifiers: [
      {
        label: "borrow_3000_market_a",
        secretHex: hex32FromScalar(secretSmall),
        domainHex: domains[0].proofDomainHex,
        marketBindingHex: policyVectors[0].marketBindingHex,
        nonceHex: hex32FromScalar(nonce1),
        borrowerBindingHex: hex32FromScalar(borrowerBinding),
        amount: "30000000000",
        policyHashHex: policyVectors[0].policyHashHex,
        epoch: epoch.toString(),
        nullifierHex: hex32FromScalar(nullifier1),
      },
      {
        label: "borrow_2500_market_b",
        secretHex: hex32FromScalar(secretSmall),
        domainHex: domains[0].proofDomainHex,
        marketBindingHex: policyVectors[1].marketBindingHex,
        nonceHex: hex32FromScalar(nonce2),
        borrowerBindingHex: hex32FromScalar(borrowerBinding),
        amount: "25000000000",
        policyHashHex: policyVectors[1].policyHashHex,
        epoch: epoch.toString(),
        nullifierHex: hex32FromScalar(nullifier2),
      },
    ],
  };

  writeFileSync("tests/encoding/golden-vectors.json", JSON.stringify(vectors, null, 2));

  // Emit Rust test file inside crates/zekcap-sdk/tests/golden_vectors.rs
  const hexLit = (h: string) => `hex32("${h}")`;
  const rust = `// AUTO-GENERATED BY scripts/gen-golden-vectors.ts — DO NOT HAND-EDIT
use soroban_sdk::{Address, BytesN, Env, String};
use zekcap_protocol_types::{is_canonical_bn254_fr, PolicyTerms, PublicSignals, ZekCapError};
use zekcap_sdk::{
    address_binding, compute_credit_id, compute_leaf, compute_merkle_node, compute_nullifier,
    compute_policy_hash, compute_secret_commitment, credit_domain, empty_leaf, proof_domain,
    SCHEMA_VERSION,
};

fn hex32(h: &str) -> [u8; 32] {
    assert_eq!(h.len(), 64);
    let mut out = [0u8; 32];
    let b = h.as_bytes();
    for i in 0..32 {
        let hi = (b[i * 2] as char).to_digit(16).unwrap() as u8;
        let lo = (b[i * 2 + 1] as char).to_digit(16).unwrap() as u8;
        out[i] = (hi << 4) | lo;
    }
    out
}

#[test]
fn golden_address_bindings_match_ts_across_g_and_c_accounts() {
    let env = Env::default();
    let cases: [(&str, [u8; 32]); ${vectors.addresses.length}] = [
${vectors.addresses.map((a) => `        ("${a.address}", ${hexLit(a.bindingHex)}),`).join("\n")}
    ];
    for (addr_str, expected) in cases {
        let addr = Address::from_string(&String::from_str(&env, addr_str));
        let got = address_binding(&env, &addr);
        assert_eq!(got.to_array(), expected, "mismatch for address {addr_str}");
        assert!(is_canonical_bn254_fr(&got));
    }
}

#[test]
fn golden_domains_and_empty_leaf_match_ts() {
    let env = Env::default();
    assert_eq!(empty_leaf(&env).to_array(), ${hexLit(emptyLeafHex)});
${vectors.domains
  .map(
    (d) => `    {
        let ctrl = Address::from_string(&String::from_str(&env, "${d.controller}"));
        assert_eq!(
            credit_domain(&env, b"${d.passphrase}", &ctrl).to_array(),
            ${hexLit(d.creditDomainHex)}
        );
        assert_eq!(
            proof_domain(&env, ${d.circuitVersion}u32, b"${d.passphrase}", &ctrl).to_array(),
            ${hexLit(d.proofDomainHex)}
        );
    }`
  )
  .join("\n")}
}

#[test]
fn golden_poseidon_commitments_leaves_merkle_credit_ids_policies_and_nullifiers() {
    let env = Env::default();

${vectors.commitments
  .map(
    (c) => `    {
        let sec = BytesN::from_array(&env, &${hexLit(c.secretHex)});
        let got = compute_secret_commitment(&env, &sec).unwrap();
        assert_eq!(got.to_array(), ${hexLit(c.commitmentHex)}, "${c.label}");
    }`
  )
  .join("\n")}

${vectors.leaves
  .map(
    (l) => `    {
        let com = BytesN::from_array(&env, &${hexLit(l.secretCommitmentHex)});
        let salt = BytesN::from_array(&env, &${hexLit(l.saltHex)});
        let owner = BytesN::from_array(&env, &${hexLit(l.ownerHex)});
        let got = compute_leaf(
            &env,
            &com,
            &salt,
            ${l.income}i128,
            ${l.monthlyDebt}i128,
            ${l.assets}i128,
            ${l.allowance}i128,
            ${l.expiryEpoch}u64,
            SCHEMA_VERSION,
            &owner,
        )
        .unwrap();
        assert_eq!(got.to_array(), ${hexLit(l.leafHex)}, "${l.label}");
    }`
  )
  .join("\n")}

    {
        let l = BytesN::from_array(&env, &${hexLit(vectors.merklePair.leftHex)});
        let r = BytesN::from_array(&env, &${hexLit(vectors.merklePair.rightHex)});
        let got = compute_merkle_node(&env, &l, &r).unwrap();
        assert_eq!(got.to_array(), ${hexLit(vectors.merklePair.parentHex)});
    }

${vectors.creditIds
  .map(
    (c) => `    {
        let sec = BytesN::from_array(&env, &${hexLit(c.secretHex)});
        let dom = BytesN::from_array(&env, &${hexLit(c.creditDomainHex)});
        let got = compute_credit_id(&env, &sec, &dom).unwrap();
        assert_eq!(got.to_array(), ${hexLit(c.creditIdHex)}, "${c.label}");
    }`
  )
  .join("\n")}

${vectors.policies
  .map(
    (p) => `    {
        let m_addr = Address::from_string(&String::from_str(&env, "${p.marketAddress}"));
        let m_bind = address_binding(&env, &m_addr);
        assert_eq!(m_bind.to_array(), ${hexLit(p.marketBindingHex)});
        let terms = PolicyTerms {
            min_income: ${p.minIncome}i128,
            max_dti_bps: ${p.maxDtiBps}u32,
            min_assets: ${p.minAssets}i128,
            collateral_bps: ${p.collateralBps}u32,
            apr_bps: ${p.aprBps}u32,
            duration_seconds: ${p.durationSeconds}u64,
            max_principal: ${p.maxPrincipal}i128,
        };
        let got = compute_policy_hash(&env, &m_bind, ${p.version}u32, &terms).unwrap();
        assert_eq!(got.to_array(), ${hexLit(p.policyHashHex)}, "${p.label}");
    }`
  )
  .join("\n")}

${vectors.nullifiers
  .map(
    (n) => `    {
        let got = compute_nullifier(
            &env,
            &BytesN::from_array(&env, &${hexLit(n.secretHex)}),
            &BytesN::from_array(&env, &${hexLit(n.domainHex)}),
            &BytesN::from_array(&env, &${hexLit(n.marketBindingHex)}),
            &BytesN::from_array(&env, &${hexLit(n.nonceHex)}),
            &BytesN::from_array(&env, &${hexLit(n.borrowerBindingHex)}),
            ${n.amount}i128,
            &BytesN::from_array(&env, &${hexLit(n.policyHashHex)}),
            ${n.epoch}u64,
        )
        .unwrap();
        assert_eq!(got.to_array(), ${hexLit(n.nullifierHex)}, "${n.label}");
    }`
  )
  .join("\n")}
}

#[test]
fn rejects_non_canonical_scalars_and_malformed_public_signals() {
    let env = Env::default();
    let r_exact = BytesN::from_array(
        &env,
        &hex32("30644e72e131a029b85045b68181585d2833e84879b9709143e1f593f0000001"),
    );
    assert!(!is_canonical_bn254_fr(&r_exact));
    assert_eq!(
        compute_secret_commitment(&env, &r_exact),
        Err(ZekCapError::InvalidEncoding)
    );

    let zero = BytesN::from_array(&env, &[0u8; 32]);
    let mut bad_signals = PublicSignals {
        root: zero.clone(),
        credit_id: zero.clone(),
        allowance: 100,
        policy_hash: zero.clone(),
        amount: 50,
        market_binding: zero.clone(),
        borrower_binding: zero.clone(),
        nonce: zero.clone(),
        nullifier: r_exact.clone(),
        epoch: 1,
        domain: zero.clone(),
        owner: zero,
    };
    assert_eq!(bad_signals.to_raw_signals(&env), Err(ZekCapError::InvalidEncoding));

    bad_signals.nullifier = BytesN::from_array(&env, &[1u8; 32]);
    bad_signals.amount = 0;
    assert_eq!(bad_signals.to_raw_signals(&env), Err(ZekCapError::InvalidAmount));

    bad_signals.amount = 50;
    let raw = bad_signals.to_raw_signals(&env).unwrap();
    assert_eq!(raw.len(), 12);
}
`;
  mkdirSync(dirname("crates/zekcap-sdk/tests/golden_vectors.rs"), { recursive: true });
  writeFileSync("crates/zekcap-sdk/tests/golden_vectors.rs", rust);
  console.log("Generated tests/encoding/golden-vectors.json and crates/zekcap-sdk/tests/golden_vectors.rs");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
