import { execFileSync } from "child_process";
import { defineConfig } from "@caatinga/core";

function resolveIdentityAddress(alias: string, envOverride?: string): string {
  if (envOverride && envOverride.trim().length > 0) {
    return envOverride.trim();
  }
  return execFileSync("stellar", ["keys", "address", alias], {
    encoding: "utf8",
  }).trim();
}

function resolveZusdAssetContract(adminAddr: string, network: string, envOverride?: string): string {
  if (envOverride && envOverride.trim().length > 0) {
    return envOverride.trim();
  }
  return execFileSync(
    "stellar",
    ["contract", "id", "asset", "--asset", `ZUSD:${adminAddr}`, "--network", network],
    { encoding: "utf8" }
  ).trim();
}

function resolveAssetContract(asset: string, network: string): string {
  return execFileSync("stellar", ["contract", "id", "asset", "--asset", asset, "--network", network], {
    encoding: "utf8",
  }).trim();
}

/** Reflector External CEX & DEX oracle on Testnet (SEP-40, USD base, 14 decimals). ADR 0004. */
const REFLECTOR_TESTNET = "CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63";

const TESTNET_PASSPHRASE = "Test SDF Network ; September 2015";

const ADMIN_ADDRESS = resolveIdentityAddress("zekcap-admin", process.env.ZEKCAP_ADMIN_ADDRESS);
const ISSUER_ADDRESS = resolveIdentityAddress("zekcap-issuer", process.env.ZEKCAP_ISSUER_ADDRESS);
const ZUSD_SAC_TESTNET = resolveZusdAssetContract(
  ADMIN_ADDRESS,
  "testnet",
  process.env.ZEKCAP_ASSET_ID
);

// Synthetic tUSDC debt token and native XLM collateral for the XLM markets (ADR 0004).
const TUSDC_SAC_TESTNET = resolveAssetContract(`TUSDC:${ADMIN_ADDRESS}`, "testnet");
const XLM_SAC_TESTNET = resolveAssetContract("native", "testnet");

const xlmMarket = (maintenanceBps: number) => ({
  path: "./contracts/xlm-market",
  wasm: "./target/wasm32v1-none/release/xlm_market.wasm",
  dependsOn: ["creditController", "policyRegistry"],
  deployArgs: {
    admin: ADMIN_ADDRESS,
    controller: "${contracts.creditController.contractId}",
    policyRegistry: "${contracts.policyRegistry.contractId}",
    debtAsset: TUSDC_SAC_TESTNET,
    collateralAsset: XLM_SAC_TESTNET,
    oracle: REFLECTOR_TESTNET,
    maintenanceBps,
  },
});


// V3 debt assets (spec 5.1). Synthetic classic assets from the admin issuer, see scripts/bootstrap-v3-assets.ts.
const V3_ASSETS = {
  Usdc: resolveAssetContract(`TUSDC:${ADMIN_ADDRESS}`, "testnet"),
  Eurc: resolveAssetContract(`TEURC:${ADMIN_ADDRESS}`, "testnet"),
  Usdt0: resolveAssetContract(`TUSDT0:${ADMIN_ADDRESS}`, "testnet"),
  Eth: resolveAssetContract(`TETH:${ADMIN_ADDRESS}`, "testnet"),
} as const;
type V3Asset = keyof typeof V3_ASSETS;
const V3_KEYS = Object.keys(V3_ASSETS) as V3Asset[];

const v3Vault = (a: V3Asset) => ({
  path: "./contracts/lending-vault",
  wasm: "./target/wasm32v1-none/release/lending_vault.wasm",
  deployArgs: { admin: ADMIN_ADDRESS, asset: V3_ASSETS[a] },
});

const v3Market = (a: V3Asset) => ({
  path: "./contracts/lending-market-v3",
  wasm: "./target/wasm32v1-none/release/lending_market_v3.wasm",
  dependsOn: ["creditControllerV3", `vault${a}`, "oracleRouter", "tierPolicyRegistry"],
  deployArgs: {
    admin: ADMIN_ADDRESS,
    controller: "${contracts.creditControllerV3.contractId}",
    vault: "${contracts.vault" + a + ".contractId}",
    oracleRouter: "${contracts.oracleRouter.contractId}",
    tierRegistry: "${contracts.tierPolicyRegistry.contractId}",
    xlm: XLM_SAC_TESTNET,
    debt: V3_ASSETS[a],
    debtDecimals: 7,
    // 5% liquidation sale discount, 30 minute cure window after a price trigger.
    discountBps: 500,
    cureSeconds: 1800,
  },
});

export default defineConfig({
  project: "zekcap",
  defaultNetwork: "testnet",
  buildRoot: ".",
  contracts: {
    credentialRegistry: {
      path: "./contracts/credential-registry",
      wasm: "./target/wasm32v1-none/release/credential_registry.wasm",
      deployArgs: {
        admin: ADMIN_ADDRESS,
      },
    },
    policyRegistry: {
      path: "./contracts/policy-registry",
      wasm: "./target/wasm32v1-none/release/policy_registry.wasm",
      deployArgs: {
        admin: ADMIN_ADDRESS,
      },
    },
    zkVerifier: {
      path: "./contracts/zk-verifier",
      wasm: "./target/wasm32v1-none/release/zk_verifier.wasm",
      // Immutable: no admin, no upgrade entry point.
    },
    creditController: {
      path: "./contracts/credit-controller",
      wasm: "./target/wasm32v1-none/release/credit_controller.wasm",
      dependsOn: ["credentialRegistry", "policyRegistry", "zkVerifier"],
      deployArgs: {
        admin: ADMIN_ADDRESS,
        credentialRegistry: "${contracts.credentialRegistry.contractId}",
        policyRegistry: "${contracts.policyRegistry.contractId}",
        verifier: "${contracts.zkVerifier.contractId}",
      },
    },
    marketA: {
      path: "./contracts/lending-market",
      wasm: "./target/wasm32v1-none/release/lending_market.wasm",
      dependsOn: ["creditController", "policyRegistry"],
      deployArgs: {
        admin: ADMIN_ADDRESS,
        controller: "${contracts.creditController.contractId}",
        asset: ZUSD_SAC_TESTNET,
        policyRegistry: "${contracts.policyRegistry.contractId}",
      },
    },
    marketB: {
      path: "./contracts/lending-market",
      wasm: "./target/wasm32v1-none/release/lending_market.wasm",
      dependsOn: ["creditController", "policyRegistry"],
      deployArgs: {
        admin: ADMIN_ADDRESS,
        controller: "${contracts.creditController.contractId}",
        asset: ZUSD_SAC_TESTNET,
        policyRegistry: "${contracts.policyRegistry.contractId}",
      },
    },
    // Quartz tier: 150% XLM collateral, liquidation below 120%
    xlmMarketQ: xlmMarket(12000),
    // Onyx tier: 130% XLM collateral, liquidation below 104%
    xlmMarketO: xlmMarket(10400),
    // V3 (docs/adr/0005-v3-full-migration.md). The V1 contracts above stay deployed for old loans.
    assetRegistry: {
      path: "./contracts/asset-registry",
      wasm: "./target/wasm32v1-none/release/asset_registry.wasm",
      deployArgs: { admin: ADMIN_ADDRESS },
    },
    oracleRouter: {
      path: "./contracts/oracle-router",
      wasm: "./target/wasm32v1-none/release/oracle_router.wasm",
      dependsOn: ["assetRegistry"],
      deployArgs: {
        admin: ADMIN_ADDRESS,
        reflector: REFLECTOR_TESTNET,
        reflectorDecimals: 14,
        assetRegistry: "${contracts.assetRegistry.contractId}",
        xlmToken: XLM_SAC_TESTNET,
        xlmMaxAge: 900,
        maxSkew: 300,
      },
    },
    tierPolicyRegistry: {
      path: "./contracts/tier-policy-registry",
      wasm: "./target/wasm32v1-none/release/tier_policy_registry.wasm",
      deployArgs: { admin: ADMIN_ADDRESS },
    },
    zkVerifierV3: {
      path: "./contracts/zk-verifier-v3",
      wasm: "./target/wasm32v1-none/release/zk_verifier_v3.wasm",
      // Immutable: no admin, no upgrade entry point.
    },
    creditControllerV3: {
      path: "./contracts/credit-controller-v3",
      wasm: "./target/wasm32v1-none/release/credit_controller_v3.wasm",
      dependsOn: [
        "credentialRegistry",
        "tierPolicyRegistry",
        "zkVerifierV3",
        "oracleRouter",
        "assetRegistry",
        "creditController",
      ],
      deployArgs: {
        admin: ADMIN_ADDRESS,
        credentialRegistry: "${contracts.credentialRegistry.contractId}",
        tierRegistry: "${contracts.tierPolicyRegistry.contractId}",
        verifier: "${contracts.zkVerifierV3.contractId}",
        oracleRouter: "${contracts.oracleRouter.contractId}",
        assetRegistry: "${contracts.assetRegistry.contractId}",
        legacyController: "${contracts.creditController.contractId}",
      },
    },
    vaultUsdc: v3Vault("Usdc"),
    vaultEurc: v3Vault("Eurc"),
    vaultUsdt0: v3Vault("Usdt0"),
    vaultEth: v3Vault("Eth"),
    marketV3Usdc: v3Market("Usdc"),
    marketV3Eurc: v3Market("Eurc"),
    marketV3Usdt0: v3Market("Usdt0"),
    marketV3Eth: v3Market("Eth"),
  },
  networks: {
    testnet: {
      rpcUrl: "https://soroban-testnet.stellar.org",
      networkPassphrase: TESTNET_PASSPHRASE,
    },
  },
  frontend: {
    bindingsOutput: "./sdk/bindings",
  },
  postDeploy: [
    {
      // Derives both proof domains from the controller's own address on-chain. Idempotent.
      contract: "creditController",
      method: "init_domains",
      args: {
        network_passphrase: TESTNET_PASSPHRASE,
      },
      source: "zekcap-admin",
    },
    {
      contract: "credentialRegistry",
      method: "set_issuer",
      args: {
        issuer: ISSUER_ADDRESS,
        enabled: true,
      },
      source: "zekcap-admin",
    },
    {
      contract: "creditController",
      method: "register_market",
      args: {
        market: "\\${contracts.marketA.contractId}",
      },
      source: "zekcap-admin",
    },
    {
      contract: "creditController",
      method: "register_market",
      args: {
        market: "\\${contracts.marketB.contractId}",
      },
      source: "zekcap-admin",
    },
    {
      contract: "policyRegistry",
      method: "register_market_owner",
      args: {
        market: "\\${contracts.marketA.contractId}",
        owner: ADMIN_ADDRESS,
      },
      source: "zekcap-admin",
    },
    {
      contract: "policyRegistry",
      method: "register_market_owner",
      args: {
        market: "\\${contracts.marketB.contractId}",
        owner: ADMIN_ADDRESS,
      },
      source: "zekcap-admin",
    },
    {
      contract: "creditController",
      method: "register_market",
      args: {
        market: "\\${contracts.xlmMarketQ.contractId}",
      },
      source: "zekcap-admin",
    },
    {
      contract: "policyRegistry",
      method: "register_market_owner",
      args: {
        market: "\\${contracts.xlmMarketQ.contractId}",
        owner: ADMIN_ADDRESS,
      },
      source: "zekcap-admin",
    },
    {
      contract: "creditController",
      method: "register_market",
      args: {
        market: "\\${contracts.xlmMarketO.contractId}",
      },
      source: "zekcap-admin",
    },
    {
      contract: "policyRegistry",
      method: "register_market_owner",
      args: {
        market: "\\${contracts.xlmMarketO.contractId}",
        owner: ADMIN_ADDRESS,
      },
      source: "zekcap-admin",
    },
    {
      contract: "creditControllerV3",
      method: "init_domains",
      args: { network_passphrase: TESTNET_PASSPHRASE },
      source: "zekcap-admin",
    },
    ...V3_KEYS.flatMap((a) => [
      {
        contract: "creditControllerV3",
        method: "register_market",
        args: { market: "\\${contracts.marketV3" + a + ".contractId}", asset: "\\" + V3_ASSETS[a] },
        source: "zekcap-admin",
      },
      {
        contract: "vault" + a,
        method: "set_market",
        args: { market: "\\${contracts.marketV3" + a + ".contractId}" },
        source: "zekcap-admin",
      },
    ]),
  ],
  // Read back from the chain after every wire. `ctg wire` fails if a link is missing.
  postDeployRead: [
    {
      contract: "creditControllerV3",
      method: "get_proof_domain",
      source: "zekcap-deployer",
      expect: { matcher: "reachable" as const },
    },
    ...V3_KEYS.flatMap((a) => [
      {
        contract: "vault" + a,
        method: "market",
        source: "zekcap-deployer",
        expect: { matcher: "contains" as const, value: "${contracts.marketV3" + a + ".contractId}" },
      },
      {
        contract: "creditControllerV3",
        method: "get_market",
        args: { market: "\\\\${contracts.marketV3" + a + ".contractId}" },
        source: "zekcap-deployer",
        expect: { matcher: "contains" as const, value: V3_ASSETS[a] },
      },
      {
        contract: "marketV3" + a,
        method: "get_config",
        source: "zekcap-deployer",
        expect: { matcher: "contains" as const, value: "${contracts.creditControllerV3.contractId}" },
      },
    ]),
    {
      contract: "credentialRegistry",
      method: "is_issuer",
      args: { issuer: ISSUER_ADDRESS },
      source: "zekcap-deployer",
      expect: "true",
    },
    ...(
      [
        ["credential_registry", "credentialRegistry"],
        ["policy_registry", "policyRegistry"],
        ["verifier", "zkVerifier"],
      ] as const
    ).map(([method, dependency]) => ({
      contract: "creditController",
      method,
      source: "zekcap-deployer",
      expect: { matcher: "contains" as const, value: "${contracts." + dependency + ".contractId}" },
    })),
    {
      contract: "creditController",
      method: "get_proof_domain",
      source: "zekcap-deployer",
      expect: { matcher: "reachable" as const },
    },
    ...(["marketA", "marketB", "xlmMarketQ", "xlmMarketO"] as const).flatMap((market) => [
      {
        contract: market,
        method: "controller",
        source: "zekcap-deployer",
        expect: { matcher: "contains" as const, value: "${contracts.creditController.contractId}" },
      },
      {
        contract: market,
        method: "policy_registry",
        source: "zekcap-deployer",
        expect: { matcher: "contains" as const, value: "${contracts.policyRegistry.contractId}" },
      },
      {
        contract: "creditController",
        method: "is_market_enabled",
        args: { market: "\\\\${contracts." + market + ".contractId}" },
        source: "zekcap-deployer",
        expect: "true",
      },
      {
        contract: "policyRegistry",
        method: "get_market_owner",
        args: { market: "\\\\${contracts." + market + ".contractId}" },
        source: "zekcap-deployer",
        expect: { matcher: "contains" as const, value: ADMIN_ADDRESS },
      },
    ]),
  ],
  smoke: {
    reads: [
      {
        contract: "xlmMarketO",
        method: "get_pool",
        source: "zekcap-deployer",
      },
      {
        contract: "xlmMarketQ",
        method: "get_pool",
        source: "zekcap-deployer",
      },
      {
        contract: "credentialRegistry",
        method: "is_issuer",
        args: { issuer: ISSUER_ADDRESS },
        source: "zekcap-deployer",
        expect: "true",
      },
      {
        contract: "zkVerifier",
        method: "vk_metadata",
        source: "zekcap-deployer",
      },
      {
        contract: "creditController",
        method: "is_market_enabled",
        args: { market: "\\\\${contracts.marketA.contractId}" },
        source: "zekcap-deployer",
        expect: "true",
      },
      {
        contract: "creditController",
        method: "is_market_enabled",
        args: { market: "\\\\${contracts.marketB.contractId}" },
        source: "zekcap-deployer",
        expect: "true",
      },
      {
        contract: "marketA",
        method: "get_pool",
        source: "zekcap-deployer",
      },
      {
        contract: "marketB",
        method: "get_pool",
        source: "zekcap-deployer",
      },
    ],
  },
});
