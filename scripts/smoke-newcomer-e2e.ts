/**
 * Walks the site like a first-time visitor: a brand-new random wallet, no local files, no CLI keys.
 * Friendbot, ZUSD purchase, demo passport, proof, borrow and repay all happen on live Testnet.
 * `--mobile` runs at 375 px and fails on horizontal overflow.
 */
import type { ChildProcess } from "child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join, resolve } from "path";
import { Keypair } from "@stellar/stellar-sdk";
import { basicNodeSigner } from "@stellar/stellar-sdk/contract";
import { Client as LendingMarketClient } from "../sdk/bindings/marketA/src/index.js";
import {
  CdpSession,
  findBrowserExecutable,
  findFreePort,
  killProcessTree,
  spawnHeadlessBrowser,
  spawnNextStart,
  waitForHttpReady,
} from "./lib/cdp-browser.js";
import { clickButtonByText, installWalletBridge, waitForExpr } from "./lib/wallet-bridge.js";

const PASSPHRASE = "Test SDF Network ; September 2015";

function flag(name: string): string | null {
  const i = process.argv.indexOf(name);
  return i !== -1 && i + 1 < process.argv.length ? process.argv[i + 1] : null;
}

const text = (s: string) => `document.body.innerText.includes(${JSON.stringify(s)})`;
const enabledButton = (s: string) =>
  `[...document.querySelectorAll("button")].some((b) => !b.disabled && b.innerText.includes(${JSON.stringify(s)}))`;
const enabledButtonElement = (s: string) =>
  `[...document.querySelectorAll("button")].find((b) => !b.disabled && b.innerText.includes(${JSON.stringify(s)}))`;

async function repayLeftovers(kp: Keypair) {
  const manifest = JSON.parse(readFileSync(resolve("deployments/testnet/manifest.json"), "utf8"));
  const market = new LendingMarketClient({
    rpcUrl: manifest.rpcUrl,
    networkPassphrase: PASSPHRASE,
    contractId: manifest.contracts.marketA.contractId,
    publicKey: kp.publicKey(),
    signTransaction: basicNodeSigner(kp, PASSPHRASE).signTransaction,
  });
  const next = (await market.next_loan_id()).result;
  for (let id = next - 1n; id > 0n && id > next - 20n; id--) {
    const loan = (await market.get_loan({ loan_id: id })).result;
    if (loan.isErr()) continue;
    const { borrower, status } = loan.unwrap();
    if (borrower !== kp.publicKey() || Number(status) !== 0) continue;
    (await (await market.repay({ borrower, loan_id: id })).signAndSend()).result.unwrap();
    console.log(`[cleanup] repaid loan #${id}`);
  }
}

async function main() {
  const mobile = process.argv.includes("--mobile");
  const shots = flag("--shots");
  let baseUrl = flag("--url")?.replace(/\/$/, "") ?? "";
  let next: ChildProcess | null = null;
  let browser: ChildProcess | null = null;
  let cdp: CdpSession | null = null;
  let visitor: Keypair | null = null;
  let borrowed = false;
  const profile = mkdtempSync(join(tmpdir(), "zekcap-newcomer-"));
  const started = Date.now();
  const log = (msg: string) =>
    console.log(`[newcomer +${Math.round((Date.now() - started) / 1000)}s] ${msg}`);

  try {
    if (!baseUrl) {
      if (!existsSync(resolve("apps/web/.next/BUILD_ID"))) throw new Error("Build apps/web first.");
      const port = await findFreePort();
      baseUrl = `http://127.0.0.1:${port}`;
      next = spawnNextStart(port);
      await waitForHttpReady(baseUrl, 25_000);
    }
    const exe = findBrowserExecutable();
    if (!exe) throw new Error("No Chromium/Chrome/Edge browser executable found.");
    const cdpPort = await findFreePort();
    browser = spawnHeadlessBrowser(exe, cdpPort, profile);
    await waitForHttpReady(`http://127.0.0.1:${cdpPort}/json/version`, 15_000);
    const targets = (await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json()) as {
      type: string;
      webSocketDebuggerUrl: string;
    }[];
    const session = await CdpSession.connect(targets.find((t) => t.type === "page")!.webSocketDebuggerUrl);
    cdp = session;
    await session.send("Emulation.setDeviceMetricsOverride", {
      width: mobile ? 375 : 1440,
      height: mobile ? 812 : 900,
      deviceScaleFactor: 1,
      mobile,
    });
    visitor = Keypair.random();
    const address = visitor.publicKey();
    const signed = await installWalletBridge(session, visitor, PASSPHRASE);

    const checkpoint = async (name: string) => {
      const { scroll, width } = await session.evaluate<{ scroll: number; width: number }>(
        "({ scroll: document.documentElement.scrollWidth, width: window.innerWidth })"
      );
      if (mobile && scroll > width) throw new Error(`${name}: horizontal overflow ${scroll} > ${width}`);
      if (shots) {
        const shot = (await session.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true })) as { data: string };
        writeFileSync(join(shots, `${mobile ? "m" : "d"}-${name}.png`), Buffer.from(shot.data, "base64"));
      }
    };
    // DOM clicks also work on clipped elements, so check that a person could see the control.
    const requireReachable = async (what: string, element: string) => {
      const box = await session.evaluate<{ left: number; right: number; width: number } | null>(
        `(() => { const el = ${element}; if (!el) return null; el.scrollIntoView({ block: "center", inline: "nearest" }); const r = el.getBoundingClientRect(); let left = r.left, right = r.right; for (let p = el.parentElement; p; p = p.parentElement) { if (getComputedStyle(p).overflowX !== "visible") { const c = p.getBoundingClientRect(); left = Math.max(left, c.left); right = Math.min(right, c.right); } } const scrolled = [...document.querySelectorAll("*")].some((e) => e.scrollLeft > 0 && e.contains(el)); return { left: scrolled ? -1 : left, right, width: window.innerWidth, full: r.width }; })()`
      );
      if (!box || box.left < 0 || box.right > box.width || box.right <= box.left) {
        throw new Error(`"${what}" is not reachable on screen: ${JSON.stringify(box)}`);
      }
    };
    const press = async (label: string, done: string, what: string, timeout = 60_000) => {
      await waitForExpr(session, enabledButton(label), `button "${label}"`, 40_000);
      await requireReachable(label, enabledButtonElement(label));
      await clickButtonByText(session, label);
      await waitForExpr(session, done, what, timeout);
      log(what);
    };

    await session.send("Page.navigate", { url: `${baseUrl}/passport` });
    await waitForExpr(session, text("Try it on Testnet"), "quickstart rendered");
    await checkpoint("1-empty");

    const short = `${address.slice(0, 5)}...${address.slice(-4)}`;
    // The site reconnects an already authorized wallet on its own, with or without a click.
    await waitForExpr(session, `${text(short)} || ${enabledButton("Connect wallet")}`, "wallet step ready");
    await session.evaluate(`${enabledButtonElement("Connect wallet")}?.click()`);
    await waitForExpr(session, text(short), "new wallet connected");
    await press("Get test XLM", text("Account exists on Testnet"), "Friendbot funded the account");
    await press("Get 10,000 ZUSD", text("Bought in"), "bought ZUSD with one signature");
    const signaturesAfterPurchase: number = signed.length;
    if (signaturesAfterPurchase !== 1) {
      throw new Error(`Expected one signature for the purchase, got ${signaturesAfterPurchase}`);
    }
    await press("Use demo passport", text("Active & Unexpired on Testnet"), "demo passport is in the active root");
    await checkpoint("2-ready");

    const storage = await session.evaluate<number>("localStorage.length + sessionStorage.length");
    if (storage !== 0) throw new Error("Passport leaked into browser storage");

    await session.evaluate(`[...document.querySelectorAll("a")].find((a) => a.innerText.includes("Continue to borrow")).click()`);
    await waitForExpr(session, text("Prove & Borrow"), "borrow page");
    await press("1. Generate ZK Proof", text("Client Proof Ready"), "proof generated in the browser", 60_000);
    await checkpoint("3-proof");
    borrowed = true;
    await press("2. Sign & Borrow on Testnet", text("Borrowed 3,000 ZUSD from Market A"), "borrowed 3,000 ZUSD", 90_000);
    await checkpoint("4-borrowed");

    if (!mobile) {
      await session.evaluate(`[...document.querySelectorAll('a[href="/portfolio"]')][0]?.click()`);
    } else {
      await requireReachable("menu button", `document.querySelector('button[aria-label="Toggle navigation"]')`);
      await session.evaluate(`document.querySelector('button[aria-label="Toggle navigation"]').click()`);
      await waitForExpr(session, `[...document.querySelectorAll('a[href="/portfolio"]')].some((a) => a.offsetParent)`, "menu");
      await session.evaluate(`[...document.querySelectorAll('a[href="/portfolio"]')].find((a) => a.offsetParent).click()`);
    }
    await waitForExpr(session, enabledButton("Repay Full Debt"), "active loan in portfolio", 60_000);
    await checkpoint("5-portfolio");
    await press("Repay Full Debt", text("Repaid Market A Loan"), "loan repaid, collateral returned", 90_000);
    await checkpoint("6-repaid");

    if (signed.length !== 3) throw new Error(`Expected 3 signatures in total, got ${signed.length}`);
    for (const hash of signed) {
      const res = await fetch(`https://horizon-testnet.stellar.org/transactions/${hash}`);
      const tx = (await res.json()) as { successful?: boolean };
      if (tx.successful !== true) throw new Error(`Transaction ${hash} is not successful on Testnet`);
    }
    if (session.errors.length > 0) throw new Error(`Browser errors:\n${session.errors.join("\n")}`);
    log(`PASSED${mobile ? " at 375 px" : ""}: ${signed.length} signatures, transactions ${signed.map((h) => h.slice(0, 8)).join(", ")}`);
  } finally {
    // The wallet key exists only in this process. An unpaid loan would lock pool liquidity for 90 days.
    if (visitor && borrowed) await repayLeftovers(visitor).catch((e) => console.error("[cleanup]", e));
    cdp?.close();
    killProcessTree(browser);
    killProcessTree(next);
    try {
      rmSync(profile, { recursive: true, force: true });
    } catch {
      // Ignore locked temp dir on immediate Windows exit
    }
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
