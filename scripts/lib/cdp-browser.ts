import { spawn, spawnSync, type ChildProcess } from "child_process";
import { existsSync, readdirSync } from "fs";
import { createServer } from "net";
import { join, resolve } from "path";

export function findFreePort(): Promise<number> {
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

export function findBrowserExecutable(): string | null {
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

export function killProcessTree(proc: ChildProcess | null) {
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

export async function waitForHttpReady(url: string, timeoutMs = 25_000): Promise<void> {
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

/**
 * Waits for headless Chromium's DevTools endpoint and resolves the first `page` target WS URL.
 * Headless Chrome can expose `/json/version` briefly before the initial tab registers in `/json/list`.
 */
export async function waitForCdpPageWsUrl(cdpPort: number, timeoutMs = 15_000): Promise<string> {
  await waitForHttpReady(`http://127.0.0.1:${cdpPort}/json/version`, timeoutMs);
  const start = Date.now();
  let triedCreate = false;
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`http://127.0.0.1:${cdpPort}/json/list`, {
        signal: AbortSignal.timeout(3000),
      });
      if (res.ok) {
        const targets = (await res.json()) as { type: string; webSocketDebuggerUrl?: string }[];
        const page = targets.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
        if (page?.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
        if (!triedCreate && Date.now() - start > 1500) {
          triedCreate = true;
          await fetch(`http://127.0.0.1:${cdpPort}/json/new?about:blank`, {
            method: "PUT",
            signal: AbortSignal.timeout(3000),
          }).catch(() => {});
        }
      }
    } catch {
      // Retry until page target is registered
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error("No CDP page target found in headless Chromium.");
}

export function spawnNextStart(port: number): ChildProcess {
  const nextCli = resolve("apps/web/node_modules/next/dist/bin/next");
  const proc = spawn(process.execPath, [nextCli, "start", "-H", "127.0.0.1", "-p", String(port)], {
    cwd: resolve("apps/web"),
    stdio: ["ignore", "pipe", "pipe"],
  });
  // Drain stdout/stderr asynchronously to prevent Windows ~4KB pipe deadlock
  proc.stdout?.on("data", () => {});
  proc.stderr?.on("data", () => {});
  return proc;
}

export function spawnHeadlessBrowser(browserExe: string, cdpPort: number, userDataDir: string): ChildProcess {
  const proc = spawn(
    browserExe,
    [
      "--headless=new",
      "--enable-webgl",
      "--use-gl=angle",
      "--use-angle=swiftshader",
      "--enable-unsafe-swiftshader",
      "--ignore-gpu-blocklist",
      "--no-sandbox",
      `--remote-debugging-port=${cdpPort}`,
      `--user-data-dir=${userDataDir}`,
      "about:blank",
    ],
    { stdio: ["ignore", "pipe", "pipe"] }
  );
  proc.stdout?.on("data", () => {});
  proc.stderr?.on("data", () => {});
  return proc;
}

export class CdpSession {
  private ws: WebSocket;
  private nextId = 1;
  private pending = new Map<
    number,
    {
      resolve: (v: Record<string, unknown>) => void;
      reject: (e: Error) => void;
      timer: NodeJS.Timeout;
    }
  >();
  private eventHandlers = new Map<string, (params: Record<string, unknown>) => void | Promise<void>>();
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
      if (msg.method) {
        const h = this.eventHandlers.get(msg.method);
        if (h) void h(msg.params ?? {});
      }
    });
  }

  onEvent(method: string, handler: (params: Record<string, unknown>) => void | Promise<void>) {
    this.eventHandlers.set(method, handler);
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
    return new Promise<Record<string, unknown>>((resolvePromise, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP timeout on ${method}`));
      }, timeoutMs);
      this.pending.set(id, {
        timer,
        resolve: (v) => {
          clearTimeout(timer);
          resolvePromise(v);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async evaluate<T>(expression: string, timeoutMs = 20_000): Promise<T> {
    const res = await this.send(
      "Runtime.evaluate",
      {
        expression,
        returnByValue: true,
        awaitPromise: true,
      },
      timeoutMs
    );
    const ex = res.exceptionDetails as { text?: string } | undefined;
    if (ex) {
      throw new Error(`Browser evaluate exception: ${ex.text ?? "unknown"}`);
    }
    const result = res.result as { value?: T } | undefined;
    return result?.value as T;
  }

  close() {
    for (const p of this.pending.values()) clearTimeout(p.timer);
    this.pending.clear();
    try {
      this.ws.close();
    } catch {
      // Ignore close error
    }
  }
}
