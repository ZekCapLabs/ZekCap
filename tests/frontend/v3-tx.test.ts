import { afterEach, describe, expect, it, vi } from "vitest";
import { Address, Keypair, StrKey, xdr } from "@stellar/stellar-sdk";
import {
  extractSentTxHash,
  fetchV3LoanTxMap,
  fetchV3LoanTxPage,
  loanSlugKey,
  mergeLoanTxMaps,
  readRecordedLoanTxs,
  recordLoanTx,
} from "../../apps/web/lib/v3-tx";
import { V3_ASSETS, withTimeout, type LoanV3 } from "../../apps/web/lib/v3";
import { mergeSortedLoans } from "../../apps/web/lib/v3-account";
import type { DeploymentManifest } from "../../apps/web/lib/manifest";

afterEach(() => {
  vi.unstubAllGlobals();
});

function scAddr(id: string) {
  return { type: "Address", value: Address.fromString(id).toScVal().toXDR("base64") };
}

function scSym(name: string) {
  return { type: "Sym", value: xdr.ScVal.scvSymbol(name).toXDR("base64") };
}

function scU64(n: bigint) {
  return { type: "U64", value: xdr.ScVal.scvU64(xdr.Uint64.fromString(n.toString())).toXDR("base64") };
}

function dummyLoan(id: bigint, openedAt: number): LoanV3 {
  return {
    id,
    borrower: Keypair.random().publicKey(),
    tier_id: 0,
    policy_version: 1,
    principal: 100_0000000n,
    interest: 6500000n,
    premium: 0n,
    reserve: 0n,
    net_received: 100_0000000n,
    locked_xlm: 1420_0000000n,
    booked_usd: 100_000000n,
    collateral_bps: 15000,
    maintenance_bps: 12000,
    opened_at: BigInt(openedAt),
    due_at: BigInt(openedAt + 30 * 86400),
    settled_at: BigInt(openedAt + 60),
    state: 2,
  } as unknown as LoanV3;
}

describe("V3 loan transaction tracking", () => {
  it("extracts hashes across sendTransactionResponse, getTransactionResponse, and built tx", () => {
    expect(extractSentTxHash({ sendTransactionResponse: { hash: "aaa111" } })).toBe("aaa111");
    expect(extractSentTxHash({ getTransactionResponse: { txHash: "bbb222" } })).toBe("bbb222");
    expect(extractSentTxHash({ getTransactionResponse: { hash: "ccc333" } })).toBe("ccc333");
    expect(extractSentTxHash({}, { built: { hash: () => ({ toString: () => "ddd444" }) } })).toBe("ddd444");
    expect(extractSentTxHash({}, { built: { hash: () => Uint8Array.from([0xab, 0xcd, 0x01]) } })).toBe("abcd01");
    expect(extractSentTxHash({})).toBe("");
  });

  it("maps repay, add_collateral, resolve_default, and borrow hashes per loan from Horizon", async () => {
    const marketUsdcId = StrKey.encodeContract(Buffer.alloc(32, 11));
    const borrower = Keypair.random().publicKey();
    const manifest = {
      network: "testnet",
      contracts: {
        marketV3Usdc: { contractId: marketUsdcId },
      },
    } as unknown as DeploymentManifest;

    const usdc = V3_ASSETS[0];
    const loan9 = dummyLoan(9n, 1796456000);
    const loan8 = dummyLoan(8n, 1796455000);
    const loan7 = dummyLoan(7n, 1796454000);

    const ops = [
      {
        type: "invoke_host_function",
        function: "HostFunctionTypeHostFunctionTypeInvokeContract",
        transaction_hash: "repay_hash_9",
        transaction_successful: true,
        created_at: new Date(1796456090 * 1000).toISOString(),
        parameters: [scAddr(marketUsdcId), scSym("repay"), scAddr(borrower), scU64(9n)],
      },
      {
        type: "invoke_host_function",
        function: "HostFunctionTypeHostFunctionTypeInvokeContract",
        transaction_hash: "failed_repay_ignored",
        transaction_successful: false,
        created_at: new Date(1796456080 * 1000).toISOString(),
        parameters: [scAddr(marketUsdcId), scSym("repay"), scAddr(borrower), scU64(8n)],
      },
      {
        type: "invoke_host_function",
        function: "HostFunctionTypeHostFunctionTypeInvokeContract",
        transaction_hash: "add_collat_8",
        transaction_successful: true,
        created_at: new Date(1796455050 * 1000).toISOString(),
        parameters: [scAddr(marketUsdcId), scSym("add_collateral"), scU64(8n)],
      },
      {
        type: "invoke_host_function",
        function: "HostFunctionTypeHostFunctionTypeInvokeContract",
        transaction_hash: "borrow_hash_9",
        transaction_successful: true,
        created_at: new Date(1796456002 * 1000).toISOString(),
        parameters: [scAddr(marketUsdcId), scSym("borrow"), scAddr(borrower)],
      },
      {
        type: "invoke_host_function",
        function: "HostFunctionTypeHostFunctionTypeInvokeContract",
        transaction_hash: "borrow_hash_8",
        transaction_successful: true,
        created_at: new Date(1796455003 * 1000).toISOString(),
        parameters: [scAddr(marketUsdcId), scSym("borrow"), scAddr(borrower)],
      },
      {
        type: "invoke_host_function",
        function: "HostFunctionTypeHostFunctionTypeInvokeContract",
        transaction_hash: "borrow_hash_7",
        transaction_successful: true,
        created_at: new Date(1796454001 * 1000).toISOString(),
        parameters: [scAddr(marketUsdcId), scSym("borrow"), scAddr(borrower)],
      },
      {
        type: "invoke_host_function",
        function: "HostFunctionTypeHostFunctionTypeInvokeContract",
        transaction_hash: "resolve_hash_7",
        transaction_successful: true,
        created_at: new Date(1796454100 * 1000).toISOString(),
        parameters: [scAddr(marketUsdcId), scSym("resolve_default"), scAddr(borrower), scU64(7n)],
      },
    ];

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ _embedded: { records: ops } }), { status: 200 }))
    );

    const map = await fetchV3LoanTxMap(manifest, borrower, [
      { asset: usdc, loan: loan9 },
      { asset: usdc, loan: loan8 },
      { asset: usdc, loan: loan7 },
    ]);

    expect(map[loanSlugKey("tusdc", 9n)]?.repayTxHash).toBe("repay_hash_9");
    expect(map[loanSlugKey("tusdc", 9n)]?.borrowTxHash).toBe("borrow_hash_9");
    expect(map[loanSlugKey("tusdc", 8n)]?.repayTxHash).toBeUndefined();
    expect(map[loanSlugKey("tusdc", 8n)]?.lastTxHash).toBe("add_collat_8");
    expect(map[loanSlugKey("tusdc", 8n)]?.borrowTxHash).toBe("borrow_hash_8");
    expect(map[loanSlugKey("tusdc", 7n)]?.borrowTxHash).toBe("borrow_hash_7");
    expect(map[loanSlugKey("tusdc", 7n)]?.lastTxHash).toBe("resolve_hash_7");
  });

  it("persists local tx receipts in sessionStorage and merges before Horizon catches up", async () => {
    const store = new Map<string, string>();
    vi.stubGlobal("window", {
      sessionStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v),
      },
    });
    const borrower = Keypair.random().publicKey();
    recordLoanTx(borrower, "tusdc-10", "borrow", "local_hash_10");
    recordLoanTx(borrower, "tusdc-10", "borrow", "local_hash_10");

    const saved = readRecordedLoanTxs(borrower);
    expect(saved["tusdc-10"]).toHaveLength(1);
    expect(saved["tusdc-10"][0].txHash).toBe("local_hash_10");

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ _embedded: { records: [] } }), { status: 200 }))
    );
    const marketUsdcId = StrKey.encodeContract(Buffer.alloc(32, 12));
    const manifest = { network: "testnet", contracts: { marketV3Usdc: { contractId: marketUsdcId } } } as unknown as DeploymentManifest;
    const map = await fetchV3LoanTxMap(manifest, borrower, [{ asset: V3_ASSETS[0], loan: dummyLoan(10n, 1796457000) }]);
    expect(map["tusdc-10"]?.borrowTxHash).toBe("local_hash_10");
  });

  it("paginates Horizon operations via cursor, merges tx maps, deduplicates loans, and enforces timeouts", async () => {
    const marketUsdcId = StrKey.encodeContract(Buffer.alloc(32, 15));
    const borrower = Keypair.random().publicKey();
    const manifest = {
      network: "testnet",
      contracts: { marketV3Usdc: { contractId: marketUsdcId } },
    } as unknown as DeploymentManifest;
    const loan11 = dummyLoan(11n, 1796458000);
    const loan12 = dummyLoan(12n, 1796459000);

    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes("cursor=tok_p1")) {
        return new Response(
          JSON.stringify({
            _embedded: {
              records: [
                {
                  type: "invoke_host_function",
                  function: "HostFunctionTypeHostFunctionTypeInvokeContract",
                  transaction_hash: "borrow_hash_11",
                  transaction_successful: true,
                  created_at: new Date(1796458001 * 1000).toISOString(),
                  parameters: [scAddr(marketUsdcId), scSym("borrow"), scAddr(borrower)],
                },
              ],
            },
          }),
          { status: 200 }
        );
      }
      return new Response(
        JSON.stringify({
          _links: { next: { href: "https://horizon-testnet.stellar.org/accounts/X/operations?cursor=tok_p1&limit=1&order=desc" } },
          _embedded: {
            records: [
              {
                type: "invoke_host_function",
                function: "HostFunctionTypeHostFunctionTypeInvokeContract",
                transaction_hash: "repay_hash_12",
                transaction_successful: true,
                created_at: new Date(1796459050 * 1000).toISOString(),
                parameters: [scAddr(marketUsdcId), scSym("repay"), scAddr(borrower), scU64(12n)],
              },
            ],
          },
        }),
        { status: 200 }
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    const page1 = await fetchV3LoanTxPage(manifest, borrower, [{ asset: V3_ASSETS[0], loan: loan12 }], { limit: 1 });
    expect(page1.hasMore).toBe(true);
    expect(page1.nextCursor).toBe("tok_p1");
    expect(page1.map["tusdc-12"]?.repayTxHash).toBe("repay_hash_12");

    const page2 = await fetchV3LoanTxPage(manifest, borrower, [{ asset: V3_ASSETS[0], loan: loan11 }], {
      limit: 1,
      cursor: page1.nextCursor,
    });
    expect(page2.hasMore).toBe(false);
    const mergedTx = mergeLoanTxMaps(page1.map, page2.map);
    expect(mergedTx["tusdc-12"]?.repayTxHash).toBe("repay_hash_12");
    expect(mergedTx["tusdc-11"]?.borrowTxHash).toBe("borrow_hash_11");

    const mergedLoans = mergeSortedLoans(
      [{ asset: V3_ASSETS[0], loan: loan11, health: null }],
      [
        { asset: V3_ASSETS[0], loan: loan11, health: null },
        { asset: V3_ASSETS[0], loan: loan12, health: null },
      ]
    );
    expect(mergedLoans.map((r) => r.loan.id)).toEqual([12n, 11n]);

    await expect(withTimeout(new Promise(() => {}), 20, "Test RPC")).rejects.toThrow("Test RPC timed out");
  });
});
