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
  waitForCdpPageWsUrl,
  waitForHttpReady,
} from "./lib/cdp-browser.js";

// V3 pages. Texts are chosen so they render without a wallet or live RPC data.
const ROUTES_TO_CHECK = [
  { path: "/", mustMatch: "Build credit" },
  { path: "/onboarding", mustMatch: "Set up borrowing" },
  { path: "/dashboard", mustMatch: "Overview" },
  { path: "/dashboard/borrow", mustMatch: "Take a loan" },
  { path: "/dashboard/history", mustMatch: "Activity" },
  { path: "/vaults", mustMatch: "Fund a vault" },
  { path: "/vaults/tusdc", mustMatch: "tUSDC vault" },
  { path: "/profile", mustMatch: "Passport and credit history" },
  { path: "/borrow/xlm", mustMatch: "Keep your XLM. Borrow tUSDC." },
  { path: "/portfolio", mustMatch: "My loans" },
  { path: "/security-lab", mustMatch: "Security Lab" },
  { path: "/demo", mustMatch: "Security Lab" },
  { path: "/protocol", mustMatch: "Caatinga" },
  { path: "/explorer", mustMatch: "Caatinga" },
];

// V1 routes kept as redirects in apps/web/next.config.ts.
const LEGACY_REDIRECTS = [
  { path: "/passport", to: "/profile" },
  { path: "/proof", to: "/profile#proof" },
  { path: "/loans", to: "/dashboard" },
  { path: "/borrow", to: "/dashboard/borrow" },
  { path: "/markets", to: "/vaults" },
  { path: "/markets/A", to: "/vaults" },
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
    for (const r of LEGACY_REDIRECTS) {
      const res = await fetch(`${baseUrl}${r.path}`, { redirect: "manual", signal: AbortSignal.timeout(5000) });
      const location = res.headers.get("location") ?? "";
      if (res.status < 300 || res.status >= 400 || new URL(location, baseUrl).href !== `${baseUrl}${r.to}`) {
        throw new Error(`Legacy route ${r.path} should redirect to ${r.to}, got HTTP ${res.status} -> "${location}"`);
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
      `[smoke-web] Verified HTTP 200 across all ${ROUTES_TO_CHECK.length} routes, ${LEGACY_REDIRECTS.length} legacy redirects and static JSON/3D artifacts.`
    );

    const browserExe = findBrowserExecutable();
    if (!browserExe) {
      throw new Error("No Chromium/Chrome/Edge browser executable found for DOM smoke test.");
    }

    const cdpPort = await findFreePort();
    browserProc = spawnHeadlessBrowser(browserExe, cdpPort, userDataDir);
    const pageWsUrl = await waitForCdpPageWsUrl(cdpPort, 15_000);

    cdp = await CdpSession.connect(pageWsUrl);
    await cdp.send("Page.navigate", { url: `${baseUrl}/` });
    await new Promise((res) => setTimeout(res, 500));
    await cdp.evaluate(`window.localStorage.setItem("zekcap_guide_seen_v1", "1")`);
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

    // Phone layout: the page must not overflow 375 px and navigation remains visible/within viewport.
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 375, height: 812, deviceScaleFactor: 1, mobile: true });
    for (const r of ROUTES_TO_CHECK) {
      await cdp.send("Page.navigate", { url: `${baseUrl}${r.path}` });
      let box: { right: number; scroll: number } | null = null;
      for (let attempt = 0; attempt < 80 && !box; attempt++) {
        box = await cdp.evaluate<{ right: number; scroll: number } | null>(
          `(() => {
            if (location.pathname !== ${JSON.stringify(r.path)} || document.readyState !== "complete") return null;
            if (!document.body.innerText.includes(${JSON.stringify(r.mustMatch)})) return null;
            const nav = [...document.querySelectorAll('nav.v10-mobile-dock, select#mobileNav, header.topbar, header.landingnav')]
              .find((el) => el.getBoundingClientRect().width > 0);
            if (!nav) return null;
            const rBox = nav.getBoundingClientRect();
            return { right: rBox.right, scroll: document.documentElement.scrollWidth };
          })()`
        );
        if (!box) await new Promise((res) => setTimeout(res, 250));
      }
      if (!box || box.right > 375 || box.scroll > 375) {
        const diag = await cdp.evaluate<string>(
          `JSON.stringify({ path: location.pathname, ready: document.readyState, text: (document.body?.innerText || "").slice(0, 120), scroll: document.documentElement.scrollWidth, navs: [...document.querySelectorAll('nav.v10-mobile-dock, select#mobileNav, header.topbar, header.landingnav')].map(e => ({ tag: e.tagName, cls: e.className, w: e.getBoundingClientRect().width, r: e.getBoundingClientRect().right })) })`
        );
        throw new Error(`Phone layout broken on ${r.path}: ${JSON.stringify(box)} diag=${diag}`);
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
