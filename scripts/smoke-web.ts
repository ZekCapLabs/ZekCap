import type { ChildProcess } from "child_process";
import { existsSync, mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join, resolve } from "path";
import {
  CdpSession,
  findBrowserExecutable,
  findFreePort,
  killProcessTree,
  spawnHeadlessBrowser,
  spawnNextStart,
  waitForHttpReady,
} from "./lib/cdp-browser.js";

const ROUTES_TO_CHECK = [
  { path: "/", mustMatch: "ZekCap" },
  { path: "/passport", mustMatch: "Get ready to borrow" },
  { path: "/markets", mustMatch: "Pool of lender A" },
  { path: "/markets/A", mustMatch: "Pool of lender A" },
  { path: "/markets/B", mustMatch: "Pool of lender B" },
  { path: "/borrow", mustMatch: "Prove that I qualify" },
  { path: "/portfolio", mustMatch: "My loans" },
  { path: "/loans", mustMatch: "Repay a loan" },
  { path: "/proof", mustMatch: "ZK Proof Workbench" },
  { path: "/security-lab", mustMatch: "Security Lab" },
  { path: "/demo", mustMatch: "Security Lab" },
  { path: "/protocol", mustMatch: "Caatinga" },
  { path: "/explorer", mustMatch: "Caatinga" },
];

async function main() {
  const buildIdPath = resolve("apps/web/.next/BUILD_ID");
  if (!existsSync(buildIdPath)) {
    throw new Error("apps/web/.next build missing. Run `npm --prefix apps/web run build` first.");
  }

  const webPort = await findFreePort();
  const baseUrl = `http://127.0.0.1:${webPort}`;
  let nextProc: ChildProcess | null = null;
  let browserProc: ChildProcess | null = null;
  let cdp: CdpSession | null = null;
  const userDataDir = mkdtempSync(join(tmpdir(), "zekcap-smoke-"));

  try {
    nextProc = spawnNextStart(webPort);
    await waitForHttpReady(baseUrl, 25_000);
    console.log(`[smoke-web] Next.js production server ready at ${baseUrl}`);

    for (const r of ROUTES_TO_CHECK) {
      const res = await fetch(`${baseUrl}${r.path}`, { signal: AbortSignal.timeout(5000) });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} on ${r.path}`);
      }
      const html = await res.text();
      if (!html.includes("ZekCap")) {
        throw new Error(`Route ${r.path} rendered without ZekCap shell.`);
      }
    }
    for (const asset of [
      "/deployments/manifest.json",
      "/deployments/demo-evidence.json",
      "/deployments/rejection-evidence.json",
      "/deployments/demo-passports.json",
      "/artifacts/manifest.json",
      "/artifacts/verification_key.json",
      "/models/manifest.json",
      "/models/m1_pure_crystal.glb",
    ]) {
      const res = await fetch(`${baseUrl}${asset}`, { signal: AbortSignal.timeout(5000) });
      if (!res.ok) throw new Error(`Missing static asset ${asset} (HTTP ${res.status})`);
    }
    console.log(
      `[smoke-web] Verified HTTP 200 across all ${ROUTES_TO_CHECK.length} routes and static JSON/3D artifacts.`
    );

    const browserExe = findBrowserExecutable();
    if (!browserExe) {
      throw new Error("No Chromium/Chrome/Edge browser executable found for DOM smoke test.");
    }

    const cdpPort = await findFreePort();
    browserProc = spawnHeadlessBrowser(browserExe, cdpPort, userDataDir);
    await waitForHttpReady(`http://127.0.0.1:${cdpPort}/json/version`, 15_000);
    const listRes = await fetch(`http://127.0.0.1:${cdpPort}/json/list`, {
      signal: AbortSignal.timeout(5000),
    });
    const targets = (await listRes.json()) as { type: string; webSocketDebuggerUrl?: string }[];
    const pageTarget = targets.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
    if (!pageTarget?.webSocketDebuggerUrl) {
      throw new Error("No CDP page target found in headless Chromium.");
    }

    cdp = await CdpSession.connect(pageTarget.webSocketDebuggerUrl);
    for (const r of ROUTES_TO_CHECK) {
      await cdp.send("Page.navigate", { url: `${baseUrl}${r.path}` });
      let bodyText = "";
      // Pages read live Testnet state, so allow for a slow public RPC.
      for (let attempt = 0; attempt < 160; attempt++) {
        bodyText = await cdp.evaluate<string>("document.body ? document.body.innerText : ''");
        if (bodyText && bodyText.includes(r.mustMatch)) break;
        await new Promise((res) => setTimeout(res, 250));
      }
      if (!bodyText.includes(r.mustMatch)) {
        throw new Error(`DOM check failed on ${r.path}: expected "${r.mustMatch}", got "${bodyText.slice(0, 120)}"`);
      }
    }

    // Phone layout: the page must not be wider than the screen and the menu must be reachable.
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 375, height: 812, deviceScaleFactor: 1, mobile: true });
    for (const r of ROUTES_TO_CHECK) {
      await cdp.send("Page.navigate", { url: `${baseUrl}${r.path}` });
      let box: { right: number; scroll: number } | null = null;
      for (let attempt = 0; attempt < 80 && !box; attempt++) {
        box = await cdp.evaluate<{ right: number; scroll: number } | null>(
          `(() => { const b = document.querySelector('button[aria-label="Toggle navigation"]'); return b && document.body.innerText.includes(${JSON.stringify(r.mustMatch)}) ? { right: b.getBoundingClientRect().right, scroll: document.documentElement.scrollWidth } : null; })()`
        );
        if (!box) await new Promise((res) => setTimeout(res, 250));
      }
      if (!box || box.right > 375 || box.scroll > 375) {
        throw new Error(`Phone layout broken on ${r.path}: ${JSON.stringify(box)}`);
      }
    }
    console.log("[smoke-web] Phone layout (375 px) fits on all routes.");

    if (cdp.errors.length > 0) {
      throw new Error(`Browser console/runtime errors encountered:\n${cdp.errors.join("\n")}`);
    }
    console.log(
      `[smoke-web] Headless Chromium DOM & console smoke PASSED across all ${ROUTES_TO_CHECK.length} routes (0 errors).`
    );
  } finally {
    cdp?.close();
    killProcessTree(browserProc);
    killProcessTree(nextProc);
    try {
      rmSync(userDataDir, { recursive: true, force: true });
    } catch {
      // Ignore locked temp dir on immediate Windows exit
    }
  }
}

main().catch((err) => {
  console.error(err);
  if (process.env.GITHUB_ACTIONS) {
    // Workflow logs need a login, annotations do not.
    const message = String(err).replaceAll("%", "%25").replaceAll("\n", "%0A");
    console.log(`::error title=smoke-web::${message}`);
  }
  process.exit(1);
});
