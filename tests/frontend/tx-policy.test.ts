import { readFileSync } from "fs";
import { join } from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  Account,
  Address,
  Asset,
  FeeBumpTransaction,
  Keypair,
  Networks,
  Operation,
  StrKey,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import {
  __setAdaptersForTests,
  connectWallet,
  makeGuardedWalletSigner,
  type WalletAdapter,
} from "../../apps/web/lib/wallet";
import { __resetSessionForTests } from "../../apps/web/lib/wallet/session";
import { buildTestZusdOperations } from "../../apps/web/lib/demo-access";
import {
  __setSigningPolicyForTests,
  assertTransactionPolicy,
  policyFromDeploymentFiles,
  type SigningPolicy,
} from "../../apps/web/lib/wallet/policy";

// Pre-sign policy: the signer refuses any transaction that is not one of ZekCap's own flows,
// before the wallet is ever asked. Mock wallets only; not a real-wallet check.
const PASS = Networks.TESTNET;
const NOW = 1_800_000_000;

const contractId = (n: number) => StrKey.encodeContract(Buffer.alloc(32, n));
const MARKET = contractId(1);
const DEBT_SAC = contractId(2);
const XLM_SAC = Asset.native().contractId(PASS);
const ROGUE = contractId(9);
const ISSUER = Keypair.random().publicKey();

const policy: SigningPolicy = {
  contracts: new Set([MARKET, DEBT_SAC, XLM_SAC]),
  issuers: new Set([ISSUER]),
  maxFeeStroops: 100_000_000n,
  maxValiditySec: 600,
};

function inv(contract: string, fn: string, subs: xdr.SorobanAuthorizedInvocation[] = []) {
  return new xdr.SorobanAuthorizedInvocation({
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
      new xdr.InvokeContractArgs({
        contractAddress: new Address(contract).toScAddress(),
        functionName: fn,
        args: [],
      })
    ),
    subInvocations: subs,
  });
}

function sourceAuth(root: xdr.SorobanAuthorizedInvocation) {
  return new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
    rootInvocation: root,
  });
}

interface BuildOpts {
  source?: string;
  fee?: string;
  timeout?: number;
  ops?: xdr.Operation[];
}

function build(signer: string, o: BuildOpts = {}) {
  const b = new TransactionBuilder(new Account(o.source ?? signer, "1"), {
    fee: o.fee ?? "100",
    networkPassphrase: PASS,
    timebounds: o.timeout === 0 ? { minTime: 0, maxTime: 0 } : { minTime: 0, maxTime: NOW + (o.timeout ?? 300) },
  });
  const ops = o.ops ?? [
    Operation.invokeContractFunction({
      contract: MARKET,
      function: "borrow",
      args: [],
      auth: [sourceAuth(inv(MARKET, "borrow", [inv(XLM_SAC, "transfer")]))],
    }),
  ];
  for (const op of ops) b.addOperation(op);
  return b.build();
}

const check = (txXdr: string, signer: string) => assertTransactionPolicy(txXdr, PASS, signer, policy, NOW);

describe("assertTransactionPolicy", () => {
  const signer = Keypair.random().publicKey();
  const other = Keypair.random().publicKey();

  it("accepts a ZekCap contract call whose auth tree only touches known contracts", () => {
    expect(() => check(build(signer).toXDR(), signer)).not.toThrow();
  });

  it("refuses a call to a contract that is not in the deployment", () => {
    const tx = build(signer, {
      ops: [Operation.invokeContractFunction({ contract: ROGUE, function: "drain", args: [] })],
    });
    expect(() => check(tx.toXDR(), signer)).toThrow(/not part of this ZekCap deployment/);
  });

  it("refuses an auth entry that authorizes an unknown contract deeper in the tree", () => {
    const tx = build(signer, {
      ops: [
        Operation.invokeContractFunction({
          contract: MARKET,
          function: "borrow",
          args: [],
          auth: [sourceAuth(inv(MARKET, "borrow", [inv(ROGUE, "transfer")]))],
        }),
      ],
    });
    expect(() => check(tx.toXDR(), signer)).toThrow(/not part of this ZekCap deployment/);
  });

  it("refuses an auth entry whose root is an unknown contract", () => {
    const tx = build(signer, {
      ops: [
        Operation.invokeContractFunction({
          contract: MARKET,
          function: "borrow",
          args: [],
          auth: [sourceAuth(inv(ROGUE, "transfer"))],
        }),
      ],
    });
    expect(() => check(tx.toXDR(), signer)).toThrow(/not part of this ZekCap deployment/);
  });

  it("refuses contract deployment and wasm upload", () => {
    const tx = build(signer, { ops: [Operation.uploadContractWasm({ wasm: Buffer.from([0, 97, 115, 109]) })] });
    expect(() => check(tx.toXDR(), signer)).toThrow(/only signs contract calls/);
  });

  it("allows restoring archived Soroban entries and extending their TTL (fee only)", () => {
    for (const op of [Operation.restoreFootprint({}), Operation.extendFootprintTtl({ extendTo: 1000 })]) {
      expect(() => check(build(signer, { ops: [op] }).toXDR(), signer)).not.toThrow();
    }
  });

  it("refuses a transaction whose source is another account", () => {
    expect(() => check(build(signer, { source: other }).toXDR(), signer)).toThrow(/source account/);
  });

  it("refuses an operation with another source account", () => {
    const op = Operation.invokeContractFunction({ contract: MARKET, function: "repay", args: [], source: other } as never);
    expect(() => check(build(signer, { ops: [op] }).toXDR(), signer)).toThrow(/source account/);
  });

  it("refuses a fee above the cap", () => {
    expect(() => check(build(signer, { fee: "100000001" }).toXDR(), signer)).toThrow(/fee/i);
  });

  it("refuses a transaction without an expiry", () => {
    expect(() => check(build(signer, { timeout: 0 }).toXDR(), signer)).toThrow(/expiry/);
  });

  it("refuses a transaction valid for longer than the cap", () => {
    expect(() => check(build(signer, { timeout: 3_600 }).toXDR(), signer)).toThrow(/expiry/);
  });

  it("refuses payments, merges and account option changes", () => {
    const bad = [
      Operation.payment({ destination: other, asset: Asset.native(), amount: "1" }),
      Operation.accountMerge({ destination: other }),
      Operation.setOptions({ masterWeight: 0 }),
      Operation.manageData({ name: "x", value: "y" }),
      Operation.createAccount({ destination: other, startingBalance: "1" }),
    ];
    for (const op of bad) {
      expect(() => check(build(signer, { ops: [op] }).toXDR(), signer)).toThrow(/not allowed/);
    }
  });

  it("allows buying a deployment asset with XLM to the signer's own account", () => {
    const asset = new Asset("TUSDC", ISSUER);
    const tx = build(signer, {
      ops: [
        Operation.changeTrust({ asset }),
        Operation.pathPaymentStrictReceive({
          sendAsset: Asset.native(),
          sendMax: "10",
          destination: signer,
          destAsset: asset,
          destAmount: "1",
          path: [],
        }),
      ],
    });
    expect(() => check(tx.toXDR(), signer)).not.toThrow();
  });

  it("refuses a path payment that delivers to another account", () => {
    const tx = build(signer, {
      ops: [
        Operation.pathPaymentStrictReceive({
          sendAsset: Asset.native(),
          sendMax: "10",
          destination: other,
          destAsset: new Asset("TUSDC", ISSUER),
          destAmount: "1",
          path: [],
        }),
      ],
    });
    expect(() => check(tx.toXDR(), signer)).toThrow(/own account/);
  });

  it("refuses a path payment that spends anything but XLM or buys a foreign asset", () => {
    const foreign = new Asset("SCAM", other);
    const spendsToken = Operation.pathPaymentStrictReceive({
      sendAsset: new Asset("TUSDC", ISSUER),
      sendMax: "10",
      destination: signer,
      destAsset: Asset.native(),
      destAmount: "1",
      path: [],
    });
    const buysForeign = Operation.pathPaymentStrictReceive({
      sendAsset: Asset.native(),
      sendMax: "10",
      destination: signer,
      destAsset: foreign,
      destAmount: "1",
      path: [],
    });
    expect(() => check(build(signer, { ops: [spendsToken] }).toXDR(), signer)).toThrow(/not allowed/);
    expect(() => check(build(signer, { ops: [buysForeign] }).toXDR(), signer)).toThrow(/not allowed/);
  });

  it("refuses a trustline to an issuer outside the deployment", () => {
    const tx = build(signer, { ops: [Operation.changeTrust({ asset: new Asset("SCAM", other) })] });
    expect(() => check(tx.toXDR(), signer)).toThrow(/not allowed/);
  });

  it("refuses fee-bump envelopes", () => {
    const kp = Keypair.random();
    const inner = build(kp.publicKey());
    inner.sign(kp);
    const bump = TransactionBuilder.buildFeeBumpTransaction(kp, "200", inner, PASS);
    expect(bump).toBeInstanceOf(FeeBumpTransaction);
    expect(() => check(bump.toXDR(), kp.publicKey())).toThrow(/fee-bump/);
  });

  it("refuses an unparseable payload", () => {
    expect(() => check("AAAA", signer)).toThrow(/parse/);
  });
});

describe("policyFromDeploymentFiles", () => {
  it("collects every contract and issuer id from the deployment files and adds the native XLM SAC", () => {
    const p = policyFromDeploymentFiles(
      [
        { contracts: { marketA: { contractId: MARKET } }, asset: { issuer: ISSUER, sacContractId: DEBT_SAC } },
        { markets: [{ contract: "x", note: "not an id" }] },
        null,
      ],
      PASS
    );
    expect([...p.contracts].sort()).toEqual([MARKET, DEBT_SAC, XLM_SAC].sort());
    expect([...p.issuers]).toEqual([ISSUER]);
  });
});

describe("makeGuardedWalletSigner with the policy", () => {
  beforeEach(() => {
    __resetSessionForTests();
    __setSigningPolicyForTests(policy);
    vi.spyOn(Date, "now").mockReturnValue(NOW * 1000);
  });
  afterEach(() => {
    __setAdaptersForTests(null);
    __setSigningPolicyForTests(null);
    vi.restoreAllMocks();
  });

  it("never opens the wallet for a transaction outside the policy", async () => {
    const kp = Keypair.random();
    const sign = vi.fn(async (x: string) => ({ signedTxXdr: x }));
    const adapter: WalletAdapter = {
      id: "lobstr",
      name: "MockWallet",
      icon: "",
      url: "https://example.test",
      kind: "extension",
      capabilities: { networkQuery: true, signAuthEntry: false, changeEvents: false, mobile: false },
      isAvailable: async () => true,
      connect: async () => ({ address: kp.publicKey() }),
      restore: async () => null,
      getNetworkPassphrase: async () => PASS,
      signTransaction: sign,
      disconnect: async () => undefined,
    };
    __setAdaptersForTests([adapter]);
    await connectWallet("lobstr", PASS);
    const drain = build(kp.publicKey(), {
      ops: [Operation.payment({ destination: Keypair.random().publicKey(), asset: Asset.native(), amount: "9999" })],
    });
    await expect(makeGuardedWalletSigner(kp.publicKey(), PASS)(drain.toXDR())).rejects.toMatchObject({ code: "blocked" });
    expect(sign).not.toHaveBeenCalled();
  });
});

describe("policy built from the real deployment files", () => {
  const files = ["manifest", "xlm-markets", "tusdc"].map((f) =>
    JSON.parse(readFileSync(join(__dirname, "../../apps/web/public/deployments", `${f}.json`), "utf8"))
  );
  const real = policyFromDeploymentFiles(files, PASS);
  const manifest = files[0] as {
    asset: { code: string; issuer: string; sacContractId: string };
    contracts: Record<string, { contractId: string }>;
    v3Assets: { sacContractId: string }[];
  };

  it("covers every contract the app signs calls to, and every SAC its auth trees touch", () => {
    for (const c of Object.values(manifest.contracts)) expect(real.contracts.has(c.contractId)).toBe(true);
    for (const a of manifest.v3Assets) expect(real.contracts.has(a.sacContractId)).toBe(true);
    expect(real.contracts.has(manifest.asset.sacContractId)).toBe(true);
    expect(real.contracts.has(files[2].sacContractId)).toBe(true);
    expect(real.contracts.has(XLM_SAC)).toBe(true);
    expect(real.issuers.has(manifest.asset.issuer)).toBe(true);
  });

  it("accepts the app's own test-ZUSD purchase", () => {
    const signer = Keypair.random().publicKey();
    for (const hasTrustline of [false, true]) {
      const b = new TransactionBuilder(new Account(signer, "1"), {
        fee: "100",
        networkPassphrase: PASS,
        timebounds: { minTime: 0, maxTime: NOW + 180 },
      });
      for (const op of buildTestZusdOperations(manifest.asset, signer, hasTrustline)) b.addOperation(op);
      expect(() => assertTransactionPolicy(b.build().toXDR(), PASS, signer, real, NOW)).not.toThrow();
    }
  });
});
