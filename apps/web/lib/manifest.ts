export interface ContractDeploymentInfo {
  contractId: string;
  wasmHash: string;
  deployTxHash: string | null;
  dependsOn: string[];
}

export interface DeploymentManifest {
  network: string;
  networkPassphrase: string;
  rpcUrl: string;
  protocolVersion: number;
  deployedAt: string;
  deployDurationMs: number;
  asset: {
    code: string;
    issuer: string;
    sacContractId: string;
    decimals: number;
  };
  domains: {
    creditDomainHex: string;
    proofDomainHex: string;
    circuitVersion: number;
  };
  circuit: {
    name: string;
    r1csSha256: string;
    vkSha256: string;
    wasmSha256: string;
    zkeySha256: string;
  };
  contracts: {
    credentialRegistry: ContractDeploymentInfo;
    policyRegistry: ContractDeploymentInfo;
    zkVerifier: ContractDeploymentInfo;
    creditController: ContractDeploymentInfo;
    marketA: ContractDeploymentInfo;
    marketB: ContractDeploymentInfo;
    [k: string]: ContractDeploymentInfo;
  };
  localWasmChecksums: Record<string, string>;
  caatingaStatusRaw: string;
}

export interface CircuitArtifactManifest {
  circuitName: string;
  circuitVersion: number;
  curve: string;
  protocol: string;
  merkleDepth: number;
  nonLinearConstraints: number;
  nPublic: number;
  artifacts: {
    wasm: { path: string; bytes: number; sha256: string };
    zkey: { path: string; bytes: number; sha256: string };
    verificationKey: { path: string; bytes: number; sha256: string };
    r1cs?: { path?: string; bytes: number; sha256: string };
  };
}

let manifestPromise: Promise<DeploymentManifest> | null = null;

export async function loadDeploymentManifest(forceRefresh = false): Promise<DeploymentManifest> {
  if (!manifestPromise || forceRefresh) {
    manifestPromise = fetch("/deployments/manifest.json", { cache: "no-store" }).then(async (res) => {
      if (!res.ok) {
        throw new Error(`Failed to load /deployments/manifest.json (HTTP ${res.status})`);
      }
      return (await res.json()) as DeploymentManifest;
    });
  }
  return manifestPromise;
}

export async function loadCircuitArtifactManifest(): Promise<CircuitArtifactManifest> {
  const res = await fetch("/artifacts/manifest.json", { cache: "no-store" });
  if (!res.ok) {
    throw new Error(`Failed to load /artifacts/manifest.json (HTTP ${res.status})`);
  }
  return (await res.json()) as CircuitArtifactManifest;
}

export async function loadDemoEvidence(): Promise<Record<string, unknown> | null> {
  try {
    const res = await fetch("/deployments/demo-evidence.json", { cache: "no-store" });
    if (!res.ok) return null;
    return (await res.json()) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export interface RejectionCase {
  description: string;
  market: string;
  onChain: {
    txHash: string;
    ledger: number;
    status: string;
    error: { code: number; name: string };
  };
}

export async function loadRejectionCases(): Promise<Record<string, RejectionCase> | null> {
  try {
    const res = await fetch("/deployments/rejection-evidence.json", { cache: "no-store" });
    if (!res.ok) return null;
    return ((await res.json()) as { cases: Record<string, RejectionCase> }).cases;
  } catch {
    return null;
  }
}

export async function loadCaatingaArtifacts(): Promise<Record<string, unknown> | null> {
  try {
    const res = await fetch("/deployments/caatinga.artifacts.json", { cache: "no-store" });
    if (!res.ok) return null;
    return (await res.json()) as Record<string, unknown>;
  } catch {
    return null;
  }
}
