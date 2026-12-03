/**
 * First-time visitor on the XLM-collateral market (ADR 0004): a brand-new random wallet gets
 * Friendbot XLM, loads a demo passport, adds the tUSDC trustline, proves, locks XLM, receives
 * tUSDC, buys the interest on the order book and repays to get the XLM back. Live Testnet.
 */
import type { ChildProcess } from "child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join, resolve } from "path";
import { Keypair } from "@stellar/stellar-sdk";
import { basicNodeSigner } from "@stellar/stellar-sdk/contract";
import { Client as XlmMarketClient } from "../sdk/bindings/xlmMarketQ/src/index.js";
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
import { clickButtonByText, installWalletBridge, waitForExpr } from "./lib/wallet-bridge.js";

const PASSPHRASE = "Test SDF Network ; September 2015";
const text = (s: string) => `document.body.innerText.includes(${JSON.stringify(s)})`;
const enabledButton = (s: string) =>
  `[...document.querySelectorAll("button")].some((b) => !b.disabled && b.innerText.includes(${JSON.stringify(s)}))`;
const enabledButtonElement = (s: string) =>
  `[...document.querySelectorAll("button")].find((b) => !b.disabled && b.innerText.includes(${JSON.stringify(s)}))`;
const clickLink = (s: string) =>
  `[...document.querySelectorAll("a")].find((a) => a.innerText.includes(${JSON.stringify(s)})).click()`;

async function repayLeftovers(kp: Keypair) {
  const manifest = JSON.parse(readFileSync(resolve("deployments/testnet/manifest.json"), "utf8"));
  const market = new XlmMarketClient({
    rpcUrl: manifest.rpcUrl,
    networkPassphrase: PASSPHRASE,
    contractId: manifest.contracts.xlmMarketQ.contractId,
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
    console.log(`[cleanup] repaid XLM loan #${id}`);
  }
}

async function main() {
  const urlFlag = process.argv.indexOf("--url");
  let baseUrl = urlFlag !== -1 ? process.argv[urlFlag + 1].replace(/\/$/, "") : "";
  let next: ChildProcess | null = null;
  let browser: ChildProcess | null = null;
  let cdp: CdpSession | null = null;
  let visitor: Keypair | null = null;
  let borrowed = false;
  const profile = mkdtempSync(join(tmpdir(), "zekcap-xlm-"));
  const started = Date.now();
  const log = (msg: string) => console.log(`[xlm-e2e +${Math.round((Date.now() - started) / 1000)}s] ${msg}`);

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
    const session = await CdpSession.connect(await waitForCdpPageWsUrl(cdpPort, 15_000));
    cdp = session;
    await session.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    visitor = Keypair.random();
    const address = visitor.publicKey();
    const signed = await installWalletBridge(session, visitor, PASSPHRASE);
    const press = async (label: string, done: string, what: string, timeout = 60_000) => {
      await waitForExpr(session, enabledButton(label), `button "${label}"`, 60_000);
      await clickButtonByText(session, label);
      await waitForExpr(session, done, what, timeout);
      log(what);
    };

    await session.send("Page.navigate", { url: `${baseUrl}/passport` });
    await waitForExpr(session, text("Get a Verified Testnet Passport"), "passport page rendered");
    await press("Use demo passport", text("Confirmed by the passport registry"), "demo passport is in the active root");

    // The passport lives in memory only, so move on with in-app links, not reloads.
    await session.evaluate(clickLink("Continue to Step 2: Borrow"));
    await waitForExpr(session, text("Take a loan"), "borrow page rendered");
    const short = `${address.slice(0, 5)}...${address.slice(-4)}`;
    await waitForExpr(session, `${text(short)} || ${enabledButton("Connect wallet")}`, "wallet step ready");
    await session.evaluate(`${enabledButtonElement("Connect wallet")}?.click()`);
    await waitForExpr(session, text(short), "new wallet connected");
    await press("Get test XLM", text("Account exists on Testnet"), "Friendbot funded the account");

    await session.evaluate(clickLink("keep your XLM and borrow tUSDC"));
    await waitForExpr(session, text("Keep your XLM. Borrow tUSDC."), "XLM borrow page rendered");
    await waitForExpr(session, text("Reflector update"), "live oracle quote shown", 40_000);
    await press("Add the tUSDC trustline", `!${text("Add the tUSDC trustline")}`, "tUSDC trustline added");
    await press("Prove that I qualify", enabledButton("Sign: lock XLM"), "proof generated in the browser", 90_000);
    borrowed = true;
    await press("Sign: lock XLM", text("You received 300.00 tUSDC"), "borrowed 300 tUSDC against XLM", 90_000);
    await waitForExpr(session, text("Quartz #"), "open loan listed with health", 60_000);
    await press("tUSDC with test XLM", enabledButton("Repay and get XLM back"), "bought the interest in tUSDC", 90_000);
    await press("Repay and get XLM back", text("XLM is back in your wallet"), "loan repaid, XLM returned", 90_000);

    if (signed.length !== 4) throw new Error(`Expected 4 signatures, got ${signed.length}`);
    for (const hash of signed) {
      const tx = (await (await fetch(`https://horizon-testnet.stellar.org/transactions/${hash}`)).json()) as { successful?: boolean };
      if (tx.successful !== true) throw new Error(`Transaction ${hash} is not successful on Testnet`);
    }
    if (session.errors.length > 0) throw new Error(`Browser errors:\n${session.errors.join("\n")}`);
    log(`PASSED: ${signed.length} signatures, transactions ${signed.map((h) => h.slice(0, 8)).join(", ")}`);
  } finally {
    if (visitor && borrowed) await repayLeftovers(visitor).catch((e) => console.error("[cleanup]", e));
    cdp?.close();
    killProcessTree(browser);
    killProcessTree(next);
    try {
      rmSync(profile, { recursive: true, force: true });
    } catch {
      // Ignore locked temp dir on Windows
    }
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
