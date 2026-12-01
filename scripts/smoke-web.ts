import { spawn, spawnSync, type ChildProcess } from "child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "fs";
import { createServer } from "net";
import { tmpdir } from "os";
import { join, resolve } from "path";

const ROUTES_TO_CHECK = [
  { path: "/", mustMatch: "ZekCap" },
  { path: "/passport", mustMatch: "Passport" },
  { path: "/markets", mustMatch: "Market A" },
  { path: "/markets/A", mustMatch: "Market A" },
  { path: "/markets/B", mustMatch: "Market B" },
  { path: "/borrow", mustMatch: "Prove" },
  { path: "/portfolio", mustMatch: "Portfolio" },
  { path: "/loans", mustMatch: "Portfolio" },
  { path: "/proof", mustMatch: "ZK Proof Workbench" },
  { path: "/security-lab", mustMatch: "Security Lab" },
  { path: "/demo", mustMatch: "Security Lab" },
  { path: "/protocol", mustMatch: "Caatinga" },
  { path: "/explorer", mustMatch: "Caatinga" },
];

function findFreePort(): Promise<number> {
  return new Promise((resPromise, rej) => {
    const srv = createServer();
    srv.unref();
    srv.on("error", rej);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      if (!addr || typeof addr === "string") {
        srv.close();
        rej(new Error("Failed to acquire ephemeral TCP port."));
        return;
      }
      const { port } = addr;
      srv.close(() => resPromise(port));
    });
  });
}

function findBrowserExecutable(): string | null {
  if (process.env.CHROME_BIN && existsSync(process.env.CHROME_BIN)) {
    return process.env.CHROME_BIN;
  }

  const localPw = join(process.env.LOCALAPPDATA || "", "ms-playwright");
  if (existsSync(localPw)) {
    const dirs = readdirSync(localPw)
      .filter((d) => d.startsWith("chromium-"))
      .sort()
      .reverse();
    for (const d of dirs) {
      const winBin = join(localPw, d, "chrome-win64", "chrome.exe");
      if (existsSync(winBin)) return winBin;
      const win32Bin = join(localPw, d, "chrome-win", "chrome.exe");
      if (existsSync(win32Bin)) return win32Bin;
      const linBin = join(localPw, d, "chrome-linux", "chrome");
      if (existsSync(linBin)) return linBin;
    }
  }

  const candidates = [
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ];
  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  return null;
}

function killProcessTree(proc: ChildProcess | null) {
  if (!proc || proc.pid == null) return;
  try {
    if (process.platform === "win32") {
      spawnSync("taskkill", ["/PID", String(proc.pid), "/T", "/F"], {
        stdio: "ignore",
        timeout: 5000,
      });
    } else {
      proc.kill("SIGKILL");
    }
  } catch {
    // Best-effort cleanup
  }
}

async function waitForHttpReady(url: string, timeoutMs = 25_000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(2000) });
      if (res.ok) return;
    } catch {
      // Retry until ready
    }
    await new Promise((r) => setTimeout(r, 350));
  }
  throw new Error(`Timed out waiting for ${url} after ${timeoutMs}ms`);
}

class CdpSession {
  private ws: WebSocket;
  private nextId = 1;
  private pending = new Map<
    number,
    { resolve: (v: Record<string, unknown>) => void; reject: (e: Error) => void }
  >();
  public readonly errors: string[] = [];

  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.addEventListener("message", (evt) => {
      const msg = JSON.parse(String(evt.data)) as {
        id?: number;
        result?: Record<string, unknown>;
        error?: { message: string };
        method?: string;
        params?: Record<string, unknown>;
      };
      if (typeof msg.id === "number") {
        const p = this.pending.get(msg.id);
        if (p) {
          this.pending.delete(msg.id);
          if (msg.error) p.reject(new Error(msg.error.message));
          else p.resolve(msg.result ?? {});
        }
        return;
      }
      if (msg.method === "Runtime.exceptionThrown") {
        const det = msg.params?.exceptionDetails as { text?: string } | undefined;
        this.errors.push(`RuntimeException: ${det?.text || "unknown"}`);
      } else if (msg.method === "Runtime.consoleAPICalled") {
        if (msg.params?.type === "error") {
          const args = (msg.params?.args as { value?: string; description?: string }[] | undefined) ?? [];
          const txt = args.map((a) => a.value ?? a.description ?? "").join(" ");
          this.errors.push(`ConsoleError: ${txt}`);
        }
      }
    });
  }

  static async connect(wsUrl: string, timeoutMs = 10_000): Promise<CdpSession> {
    const ws = new WebSocket(wsUrl);
    await new Promise<void>((res, rej) => {
      const t = setTimeout(() => rej(new Error("CDP WebSocket connect timeout")), timeoutMs);
      ws.addEventListener("open", () => {
        clearTimeout(t);
        res();
      });
      ws.addEventListener("error", () => {
        clearTimeout(t);
        rej(new Error("CDP WebSocket connection error"));
      });
    });
    const session = new CdpSession(ws);
    await session.send("Page.enable");
    await session.send("Runtime.enable");
    return session;
  }

  send(method: string, params: Record<string, unknown> = {}, timeoutMs = 15_000) {
    const id = this.nextId++;
    return new Promise<Record<string, unknown>>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP timeout on ${method}`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (v) => {
          clearTimeout(timer);
          resolve(v);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async evaluate<T>(expression: string): Promise<T> {
    const res = await this.send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    const result = res.result as { value?: T } | undefined;
    return result?.value as T;
  }

  close() {
    try {
      this.ws.close();
    } catch {
      // Ignore close error
    }
  }
}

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
    const nextCli = resolve("apps/web/node_modules/next/dist/bin/next");
    nextProc = spawn(process.execPath, [nextCli, "start", "-H", "127.0.0.1", "-p", String(webPort)], {
      cwd: resolve("apps/web"),
      stdio: ["ignore", "pipe", "pipe"],
    });
    // Drain stdout/stderr asynchronously to prevent Windows ~4KB pipe deadlock
    nextProc.stdout?.on("data", () => {});
    nextProc.stderr?.on("data", () => {});

    await waitForHttpReady(baseUrl, 25_000);
    console.log(`[smoke-web] Next.js production server ready at ${baseUrl}`);

    // HTTP verification across all routes & static manifests/artifacts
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
      "/artifacts/manifest.json",
      "/artifacts/verification_key.json",
    ]) {
      const res = await fetch(`${baseUrl}${asset}`, { signal: AbortSignal.timeout(5000) });
      if (!res.ok) throw new Error(`Missing static asset ${asset} (HTTP ${res.status})`);
    }
    console.log(`[smoke-web] Verified HTTP 200 across all ${ROUTES_TO_CHECK.length} routes and static JSON artifacts.`);

    const browserExe = findBrowserExecutable();
    if (!browserExe) {
      if (process.env.CI) {
        console.log("[smoke-web] No headless Chromium executable installed in CI environment; HTTP smoke passed.");
        return;
      }
      throw new Error("No Chromium/Chrome/Edge browser executable found for DOM smoke test.");
    }

    const cdpPort = await findFreePort();
    browserProc = spawn(
      browserExe,
      [
        "--headless=new",
        "--disable-gpu",
        "--no-sandbox",
        `--remote-debugging-port=${cdpPort}`,
        `--user-data-dir=${userDataDir}`,
        "about:blank",
      ],
      { stdio: ["ignore", "pipe", "pipe"] }
    );
    browserProc.stdout?.on("data", () => {});
    browserProc.stderr?.on("data", () => {});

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
      // Wait for React hydration and dynamic route rendering
      let bodyText = "";
      for (let attempt = 0; attempt < 25; attempt++) {
        bodyText = await cdp.evaluate<string>("document.body ? document.body.innerText : ''");
        if (bodyText && bodyText.includes(r.mustMatch)) break;
        await new Promise((res) => setTimeout(res, 250));
      }
      if (!bodyText.includes(r.mustMatch)) {
        throw new Error(`DOM check failed on ${r.path}: expected "${r.mustMatch}", got "${bodyText.slice(0, 120)}"`);
      }
    }

    if (cdp.errors.length > 0) {
      throw new Error(`Browser console/runtime errors encountered:\n${cdp.errors.join("\n")}`);
    }
    console.log(`[smoke-web] Headless Chromium DOM & console smoke PASSED across all ${ROUTES_TO_CHECK.length} routes (0 errors).`);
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
  process.exit(1);
});
