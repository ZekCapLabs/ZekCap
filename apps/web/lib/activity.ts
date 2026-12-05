import { Address, scValToNative, xdr } from "@stellar/stellar-sdk";
import type { DeploymentManifest } from "./manifest";
import { shortenHash } from "./amounts";

export interface HorizonOperationRecord {
  id: string;
  type: string;
  transaction_hash: string;
  transaction_successful: boolean;
  created_at: string;
  function?: string;
  parameters?: { type?: string; value?: string }[];
  asset_balance_changes?: {
    asset_type?: string;
    asset_code?: string;
    asset_issuer?: string;
    type?: string;
    from?: string;
    to?: string;
    amount?: string;
  }[];
  buying_asset_code?: string;
  buying_asset_issuer?: string;
  selling_asset_code?: string;
  selling_asset_issuer?: string;
  asset_code?: string;
  asset_issuer?: string;
  amount?: string;
}

export interface WalletActivityTransfer {
  direction: "in" | "out";
  counterparty: string;
  amountFormatted: string;
  assetCode: string;
}

export interface WalletActivityItem {
  id: string;
  txHash: string;
  createdAt: string;
  successful: boolean;
  targetLabel: string;
  actionCode: string;
  actionLabel: string;
  transfers: WalletActivityTransfer[];
}

const ACTION_LABELS: Record<string, string> = {
  borrow: "Borrow loan",
  repay: "Repay loan",
  settle_default: "Settle default",
  deposit: "LP Deposit",
  withdraw: "LP Withdraw",
  link_wallet: "Link wallet",
  unlink_wallet: "Unlink wallet",
  publish_policy: "Publish policy",
  activate_policy: "Activate policy",
  publish_root: "Publish root",
  buy_zusd: "Buy collateral ZUSD",
  zusd_trustline: "Add ZUSD trustline",
};

function decodeScAddress(param?: { type?: string; value?: string }): string | null {
  if (!param?.value || param.type !== "Address") return null;
  try {
    return Address.fromScVal(xdr.ScVal.fromXDR(param.value, "base64")).toString();
  } catch {
    return null;
  }
}

function decodeScSym(param?: { type?: string; value?: string }): string | null {
  if (!param?.value || param.type !== "Sym") return null;
  try {
    const val = scValToNative(xdr.ScVal.fromXDR(param.value, "base64"));
    return typeof val === "string" ? val : null;
  } catch {
    return null;
  }
}

function formatHorizonAmount(raw: string): string {
  const num = Number(raw);
  if (!Number.isFinite(num)) return raw;
  return new Intl.NumberFormat("en-US", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(num);
}

function resolveContractLabels(manifest: DeploymentManifest): Map<string, string> {
  const map = new Map<string, string>();
  const c = manifest.contracts;
  if (c.marketA?.contractId) map.set(c.marketA.contractId, "Pool A");
  if (c.marketB?.contractId) map.set(c.marketB.contractId, "Pool B");
  if (c.creditController?.contractId) map.set(c.creditController.contractId, "CreditController");
  if (c.credentialRegistry?.contractId) map.set(c.credentialRegistry.contractId, "CredentialRegistry");
  if (c.policyRegistry?.contractId) map.set(c.policyRegistry.contractId, "PolicyRegistry");
  if (c.zkVerifier?.contractId) map.set(c.zkVerifier.contractId, "ZKVerifier");
  if (manifest.asset?.sacContractId) map.set(manifest.asset.sacContractId, manifest.asset.code);
  return map;
}

/** Pure parser converting Horizon account operations into human-readable ZekCap protocol events. */
export function parseHorizonOperations(
  records: readonly HorizonOperationRecord[],
  manifest: DeploymentManifest,
  walletAddress: string
): WalletActivityItem[] {
  const contractLabels = resolveContractLabels(manifest);
  const items: WalletActivityItem[] = [];

  for (const op of records) {
    if (
      op.type === "invoke_host_function" &&
      op.function === "HostFunctionTypeHostFunctionTypeInvokeContract"
    ) {
      const contractId = decodeScAddress(op.parameters?.[0]);
      const fnName = decodeScSym(op.parameters?.[1]);
      if (!contractId || !fnName) continue;

      const targetLabel = contractLabels.get(contractId);
      if (!targetLabel) continue;

      const transfers: WalletActivityTransfer[] = [];
      for (const ch of op.asset_balance_changes ?? []) {
        if (ch.type !== "transfer" || !ch.amount || !ch.asset_code) continue;
        if (ch.from !== walletAddress && ch.to !== walletAddress) continue;
        const isIncoming = ch.to === walletAddress;
        const other = isIncoming ? ch.from : ch.to;
        const counterparty = other
          ? contractLabels.get(other) ?? shortenHash(other, 5, 4)
          : targetLabel;
        transfers.push({
          direction: isIncoming ? "in" : "out",
          counterparty,
          amountFormatted: formatHorizonAmount(ch.amount),
          assetCode: ch.asset_code,
        });
      }

      items.push({
        id: op.id,
        txHash: op.transaction_hash,
        createdAt: op.created_at,
        successful: Boolean(op.transaction_successful),
        targetLabel,
        actionCode: fnName,
        actionLabel: ACTION_LABELS[fnName] ?? fnName,
        transfers,
      });
      continue;
    }

    const isZusdBuy =
      (op.type === "manage_buy_offer" ||
        op.type === "path_payment_strict_receive" ||
        op.type === "path_payment_strict_send") &&
      ((op.buying_asset_code === manifest.asset.code &&
        op.buying_asset_issuer === manifest.asset.issuer) ||
        (op.asset_code === manifest.asset.code && op.asset_issuer === manifest.asset.issuer));

    if (isZusdBuy) {
      items.push({
        id: op.id,
        txHash: op.transaction_hash,
        createdAt: op.created_at,
        successful: Boolean(op.transaction_successful),
        targetLabel: "Stellar DEX",
        actionCode: "buy_zusd",
        actionLabel: ACTION_LABELS.buy_zusd,
        transfers: op.amount
          ? [
              {
                direction: "in",
                counterparty: "Offer",
                amountFormatted: formatHorizonAmount(op.amount),
                assetCode: manifest.asset.code,
              },
            ]
          : [],
      });
      continue;
    }

    if (
      op.type === "change_trust" &&
      op.asset_code === manifest.asset.code &&
      op.asset_issuer === manifest.asset.issuer
    ) {
      items.push({
        id: op.id,
        txHash: op.transaction_hash,
        createdAt: op.created_at,
        successful: Boolean(op.transaction_successful),
        targetLabel: manifest.asset.code,
        actionCode: "zusd_trustline",
        actionLabel: ACTION_LABELS.zusd_trustline,
        transfers: [],
      });
    }
  }

  return items;
}

export interface WalletActivityPage {
  items: WalletActivityItem[];
  nextCursor: string | null;
  hasMore: boolean;
}

export async function fetchWalletProtocolHistoryPage(
  manifest: DeploymentManifest,
  walletAddress: string,
  opts?: { horizonUrl?: string; limit?: number; cursor?: string | null }
): Promise<WalletActivityPage> {
  const horizonUrl =
    opts?.horizonUrl ??
    (manifest.network === "mainnet"
      ? "https://horizon.stellar.org"
      : "https://horizon-testnet.stellar.org");
  const limit = opts?.limit ?? 25;
  const cursorPart = opts?.cursor ? `&cursor=${encodeURIComponent(opts.cursor)}` : "";
  const res = await fetch(
    `${horizonUrl}/accounts/${encodeURIComponent(walletAddress)}/operations?order=desc&limit=${limit}&include_failed=true${cursorPart}`,
    { cache: "no-store", signal: AbortSignal.timeout(10_000) }
  );
  if (res.status === 404) return { items: [], nextCursor: null, hasMore: false };
  if (!res.ok) {
    throw new Error(`Horizon operation lookup failed (HTTP ${res.status}).`);
  }
  const json = (await res.json()) as {
    _links?: { next?: { href?: string } };
    _embedded?: { records?: (HorizonOperationRecord & { paging_token?: string })[] };
  };
  const records = json._embedded?.records ?? [];
  let nextCursor: string | null = null;
  if (json._links?.next?.href) {
    try {
      nextCursor = new URL(json._links.next.href).searchParams.get("cursor");
    } catch {
      nextCursor = null;
    }
  }
  if (!nextCursor && records.length > 0) {
    nextCursor = records[records.length - 1]?.paging_token ?? null;
  }
  return {
    items: parseHorizonOperations(records, manifest, walletAddress),
    nextCursor,
    hasMore: Boolean(nextCursor && records.length >= limit),
  };
}

export async function fetchWalletProtocolHistory(
  manifest: DeploymentManifest,
  walletAddress: string,
  opts?: { horizonUrl?: string; limit?: number }
): Promise<WalletActivityItem[]> {
  const { items } = await fetchWalletProtocolHistoryPage(manifest, walletAddress, {
    horizonUrl: opts?.horizonUrl,
    limit: opts?.limit ?? 50,
  });
  return items;
}
