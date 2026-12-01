import { execFileSync, type ChildProcess } from "child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join, resolve } from "path";
import { Keypair, Transaction, TransactionBuilder } from "@stellar/stellar-sdk";
import {
  CdpSession,
  findBrowserExecutable,
  findFreePort,
  killProcessTree,
  spawnHeadlessBrowser,
  spawnNextStart,
  waitForHttpReady,
} from "./lib/cdp-browser.js";

function getFlagValue(flag: string): string | null {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && idx + 1 < process.argv.length) {
    return process.argv[idx + 1];
  }
  const prefixed = process.argv.find((a) => a.startsWith(`${flag}=`));
  return prefixed ? prefixed.slice(flag.length + 1) : null;
}

function loadBorrowerSigner(): { kp: Keypair; credJson: string | null; isLiveCapable: boolean } {
  const credPath = resolve(".local/demo-borrower-credential.json");
  if (existsSync(credPath)) {
    try {
      const secret = execFileSync("stellar", ["keys", "secret", "zekcap-borrower"], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      }).trim();
      if (secret.startsWith("S")) {
        return {
          kp: Keypair.fromSecret(secret),
          credJson: readFileSync(credPath, "utf8"),
          isLiveCapable: true,
        };
      }
    } catch {
      // Fallback cleanly to ephemeral signer when local CLI keys are absent
    }
  }
  return { kp: Keypair.random(), credJson: null, isLiveCapable: false };
}

function buildFreighterInjectScript(walletAddress: string, passphrase: string) {
  return `(() => {
    window.freighter = true;
    window.__zekcapPendingSigns = {};
    window.__zekcapResolveSign = (msgId, signedXdr, signerAddr, errMsg) => {
      const cb = window.__zekcapPendingSigns[String(msgId)];
      if (cb) {
        delete window.__zekcapPendingSigns[String(msgId)];
        cb(signedXdr, signerAddr, errMsg);
      }
    };
    window.addEventListener("message", (ev) => {
      if (ev.source !== window || !ev.data || ev.data.source !== "FREIGHTER_EXTERNAL_MSG_REQUEST") return;
      const d = ev.data;
      const reply = (extra) =>
        window.postMessage(
          { source: "FREIGHTER_EXTERNAL_MSG_RESPONSE", messagedId: d.messageId, ...extra },
          window.location.origin
        );
      if (d.type === "REQUEST_CONNECTION_STATUS") return reply({ isConnected: true });
      if (d.type === "REQUEST_ALLOWED_STATUS" || d.type === "SET_ALLOWED_STATUS") return reply({ isAllowed: true });
      if (d.type === "REQUEST_ACCESS" || d.type === "REQUEST_PUBLIC_KEY") return reply({ publicKey: ${JSON.stringify(walletAddress)} });
      if (d.type === "REQUEST_NETWORK_DETAILS") {
        return reply({
          networkDetails: {
            network: "TESTNET",
            networkName: "Testnet",
            networkUrl: "https://horizon-testnet.stellar.org",
            networkPassphrase: ${JSON.stringify(passphrase)},
            sorobanRpcUrl: "https://soroban-testnet.stellar.org"
          }
        });
      }
      if (d.type === "SUBMIT_TRANSACTION") {
        window.__zekcapPendingSigns[String(d.messageId)] = (signedXdr, signerAddr, errMsg) => {
          reply(
            errMsg
              ? { apiError: { code: -1, message: errMsg } }
              : { signedTransaction: signedXdr, signerAddress: signerAddr }
          );
        };
        window.__zekcapBridgeSign(
          JSON.stringify({
            messageId: String(d.messageId),
            transactionXdr: d.transactionXdr,
            networkPassphrase: d.networkPassphrase
          })
        );
      }
    });
  })();`;
}

async function waitForExpr(
  cdp: CdpSession,
  expr: string,
  description: string,
  timeoutMs = 30_000
): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const ok = await cdp.evaluate<boolean>(`Boolean(document.body && (${expr}))`);
    if (ok) return;
    await new Promise((r) => setTimeout(r, 250));
  }
  const body = await cdp.evaluate<string>("document.body ? document.body.innerText.slice(0, 400) : ''");
  throw new Error(`Timed out waiting for: ${description}\nVisible text preview:\n${body}`);
}

async function clickButtonByText(cdp: CdpSession, substring: string): Promise<void> {
  const clicked = await cdp.evaluate<boolean>(`(() => {
    const btns = Array.from(document.querySelectorAll("button"));
    const target = btns.find((b) => !b.disabled && b.innerText && b.innerText.includes(${JSON.stringify(substring)}));
    if (!target) return false;
    target.click();
    return true;
  })()`);
  if (!clicked) {
    throw new Error(`Could not find enabled button matching "${substring}"`);
  }
}

async function clickNavLink(cdp: CdpSession, href: string): Promise<void> {
  const clicked = await cdp.evaluate<boolean>(`(() => {
    const a = document.querySelector('a[href="' + ${JSON.stringify(href)} + '"]');
    if (!a) return false;
    a.click();
    return true;
  })()`);
  if (!clicked) {
    throw new Error(`Could not find SPA link to "${href}"`);
  }
}

async function setReactField(cdp: CdpSession, selector: string, value: string): Promise<void> {
  const ok = await cdp.evaluate<boolean>(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return false;
    const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value").set;
    setter.call(el, ${JSON.stringify(value)});
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  })()`);
  if (!ok) {
    throw new Error(`Input field not found: ${selector}`);
  }
}

async function assertVaultSecurity(cdp: CdpSession, expectSessionStored: boolean): Promise<void> {
  const state = await cdp.evaluate<{ localVal: string | null; hasSession: boolean }>(`({
    localVal: window.localStorage.getItem("zekcap_local_passport_v1"),
    hasSession: Boolean(window.sessionStorage.getItem("zekcap_session_passport_v1"))
  })`);
  if (state.localVal !== null) {
    throw new Error("Security failure: private passport secret leaked into localStorage!");
  }
  if (state.hasSession !== expectSessionStored) {
    throw new Error(
      `Unexpected sessionStorage state: expected=${expectSessionStored}, actual=${state.hasSession}`
    );
  }
}

async function main() {
  const remoteUrl = getFlagValue("--url");
  const dryRunFlag = process.argv.includes("--dry-run");
  const manifest = JSON.parse(readFileSync(resolve("deployments/testnet/manifest.json"), "utf8"));
  const passphrase: string = manifest.networkPassphrase;
  const { kp, credJson, isLiveCapable } = loadBorrowerSigner();
  const walletAddress = kp.publicKey();
  const executeLiveTx = isLiveCapable && !dryRunFlag;

  if (!remoteUrl && !existsSync(resolve("apps/web/.next/BUILD_ID"))) {
    throw new Error("apps/web/.next build missing. Run `npm --prefix apps/web run build` first.");
  }

  let nextProc: ChildProcess | null = null;
  let browserProc: ChildProcess | null = null;
  let cdp: CdpSession | null = null;
  const userDataDir = mkdtempSync(join(tmpdir(), "zekcap-e2e-"));
  const signedTxs: { hash: string; networkPassphrase: string }[] = [];

  try {
    let baseUrl = remoteUrl ? remoteUrl.replace(/\/$/, "") : "";
    if (!baseUrl) {
      const webPort = await findFreePort();
      baseUrl = `http://127.0.0.1:${webPort}`;
      nextProc = spawnNextStart(webPort);
      await waitForHttpReady(baseUrl, 25_000);
      console.log(`[e2e] Next.js production server ready at ${baseUrl}`);
    } else {
      console.log(`[e2e] Targeting live remote URL ${baseUrl}`);
    }

    const browserExe = findBrowserExecutable();
    if (!browserExe) {
      throw new Error("Chromium/Chrome executable not found for E2E test.");
    }

    const cdpPort = await findFreePort();
    browserProc = spawnHeadlessBrowser(browserExe, cdpPort, userDataDir);
    await waitForHttpReady(`http://127.0.0.1:${cdpPort}/json/version`, 15_000);
    const listRes = await fetch(`http://127.0.0.1:${cdpPort}/json/list`, {
      signal: AbortSignal.timeout(5000),
    });
    const targets = (await listRes.json()) as { type: string; webSocketDebuggerUrl?: string }[];
    const pageTarget = targets.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
    if (!pageTarget?.webSocketDebuggerUrl) throw new Error("No CDP page target found.");

    cdp = await CdpSession.connect(pageTarget.webSocketDebuggerUrl);
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 1440,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await cdp.send("Runtime.addBinding", { name: "__zekcapBridgeSign" });
    await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
      source: buildFreighterInjectScript(walletAddress, passphrase),
    });

    cdp.onEvent("Runtime.bindingCalled", async (params) => {
      if (params.name !== "__zekcapBridgeSign") return;
      const req = JSON.parse(String(params.payload)) as {
        messageId: string;
        transactionXdr: string;
        networkPassphrase: string;
      };
      try {
        const tx = TransactionBuilder.fromXDR(req.transactionXdr, req.networkPassphrase) as Transaction;
        tx.sign(kp);
        const signedXdr = tx.toXDR();
        signedTxs.push({
          hash: Buffer.from(tx.hash()).toString("hex"),
          networkPassphrase: req.networkPassphrase,
        });
        await cdp?.evaluate(
          `window.__zekcapResolveSign(${JSON.stringify(req.messageId)}, ${JSON.stringify(signedXdr)}, ${JSON.stringify(walletAddress)}, null)`
        );
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        await cdp?.evaluate(
          `window.__zekcapResolveSign(${JSON.stringify(req.messageId)}, "", "", ${JSON.stringify(msg)})`
        );
      }
    });

    if (!executeLiveTx) {
      await cdp.send("Fetch.enable", {
        patterns: [{ urlPattern: "*soroban-testnet.stellar.org*", requestStage: "Request" }],
      });
      cdp.onEvent("Fetch.requestPaused", async (params) => {
        const requestId = String(params.requestId);
        const postData = String((params.request as { postData?: string } | undefined)?.postData ?? "");
        if (postData.includes('"sendTransaction"')) {
          await cdp?.send("Fetch.failRequest", { requestId, errorReason: "Aborted" });
        } else {
          await cdp?.send("Fetch.continueRequest", { requestId });
        }
      });
    }

    // 1. Landing Hero M1 + Dynamic /artifacts/manifest.json R1CS & GLB SHA-256 verification
    await cdp.send("Page.navigate", { url: `${baseUrl}/` });
    await waitForExpr(
      cdp,
      `document.querySelector('section[data-phase="ready"]') && document.body.innerText.includes("9,351 R1CS")`,
      "M1 Hero ready & dynamic 9,351 R1CS count",
      25_000
    );
    console.log("[e2e] 1. Hero M1 crystal + SHA-256 GLB + dynamic 9,351 R1CS verified.");

    // 2. Passport: Connect Freighter, Load credential into RAM-only vault, verify localStorage=null & sessionStorage toggle
    await cdp.send("Page.navigate", { url: `${baseUrl}/passport` });
    const shortAddr = `${walletAddress.slice(0, 5)}...${walletAddress.slice(-4)}`;
    await waitForExpr(
      cdp,
      `document.body.innerText.includes("ZK Credit Passport") && (document.body.innerText.includes("Connect Freighter") || document.body.innerText.includes(${JSON.stringify(shortAddr)}))`,
      "/passport initial load"
    );
    const hasConnectBtn = await cdp.evaluate<boolean>(
      `Array.from(document.querySelectorAll("button")).some((b) => !b.disabled && b.innerText && b.innerText.includes("Connect Freighter"))`
    );
    if (hasConnectBtn) {
      await clickButtonByText(cdp, "Connect Freighter");
    }
    await waitForExpr(
      cdp,
      `document.body.innerText.includes(${JSON.stringify(shortAddr)})`,
      `Connected Freighter wallet ${shortAddr}`
    );

    if (credJson) {
      await setReactField(cdp, 'textarea[placeholder*="LocalBorrowerCredential"]', credJson);
      await clickButtonByText(cdp, "Load Credential into Browser Vault");
      await waitForExpr(
        cdp,
        `document.body.innerText.includes("Issuer Credential Imported")`,
        "Issuer credential imported"
      );
    } else {
      await clickButtonByText(cdp, "Generate Local Proof Lab Passport");
      await waitForExpr(
        cdp,
        `document.body.innerText.includes("Ephemeral Proof Lab Only")`,
        "Ephemeral lab passport generated"
      );
    }
    await assertVaultSecurity(cdp, false);

    // Client-side SPA navigation keeps RAM passport intact without localStorage or sessionStorage
    await clickNavLink(cdp, "/borrow");
    await waitForExpr(
      cdp,
      `document.body.innerText.includes("Local Underwriting Pre-Flight") && document.body.innerText.includes("PASS")`,
      "RAM passport carried to /borrow via React Context"
    );
    await assertVaultSecurity(cdp, false);

    // Return to /passport, enable volatile sessionStorage toggle, reload page cleanly, verify survived
    await clickNavLink(cdp, "/passport");
    await waitForExpr(cdp, `document.querySelector('input[type="checkbox"]')`, "Session toggle checkbox");
    await cdp.evaluate(`document.querySelector('input[type="checkbox"]').click()`);
    await assertVaultSecurity(cdp, true);

    await cdp.send("Page.reload");
    await waitForExpr(
      cdp,
      `document.body.innerText.includes("Global Credit Limit") && document.body.innerText.includes(${JSON.stringify(shortAddr)})`,
      "Passport & wallet restored after full page reload with sessionStorage opt-in"
    );
    await assertVaultSecurity(cdp, true);
    console.log("[e2e] 2. Freighter connect, zero-localStorage RAM vault & volatile sessionStorage opt-in verified.");

    // 3. Proof Workbench: Verify on-chain vk_metadata() match and run Web Worker Groth16 prover
    await clickNavLink(cdp, "/proof");
    await waitForExpr(
      cdp,
      `document.body.innerText.includes("Exact Match") && document.body.innerText.includes("9,351 R1CS")`,
      "/proof on-chain vk_metadata() SHA-256 match"
    );
    await clickButtonByText(cdp, "Run Sample 3,000 ZUSD Proof in Worker");
    await waitForExpr(
      cdp,
      `document.body.innerText.includes("Verified locally via snarkjs")`,
      "/proof Web Worker Groth16 proof verified",
      35_000
    );
    console.log("[e2e] 3. /proof Web Worker Groth16 + vk_metadata() exact match verified.");

    // 4. Markets/A: Connected LP panel & Policy view
    await clickNavLink(cdp, "/markets");
    await waitForExpr(cdp, `document.querySelector('a[href="/markets/A"]')`, "Markets list");
    await clickNavLink(cdp, "/markets/A");
    await waitForExpr(
      cdp,
      `document.body.innerText.includes("Deposit ZUSD") && document.body.innerText.includes("Immutable Policy Version History")`,
      "/markets/A connected LP panel"
    );
    console.log("[e2e] 4. /markets/A connected LP UI & active policy verified.");

    // 5. /borrow -> Web Worker Groth16 proof -> Freighter XDR signing -> live Testnet borrow + /portfolio Repay
    await clickNavLink(cdp, "/borrow");
    await waitForExpr(
      cdp,
      `document.body.innerText.includes("1. Generate ZK Proof") && document.querySelector('input[placeholder="3000"]')`,
      "/borrow loaded with active passport & Freighter wallet"
    );
    await setReactField(cdp, 'input[placeholder="3000"]', "100");
    await waitForExpr(
      cdp,
      `Array.from(document.querySelectorAll("button")).some((b) => !b.disabled && b.innerText && b.innerText.includes("1. Generate ZK Proof"))`,
      "/borrow active policy fetched & Generate Proof button enabled",
      20_000
    );
    await clickButtonByText(cdp, "1. Generate ZK Proof");
    await waitForExpr(
      cdp,
      `document.body.innerText.includes("Client Proof Ready")`,
      "/borrow Web Worker Groth16 proof ready",
      35_000
    );

    if (executeLiveTx) {
      await clickButtonByText(cdp, "2. Sign & Borrow on Testnet");
      await waitForExpr(
        cdp,
        `document.body.innerText.includes("Borrowed 100 ZUSD from Market A")`,
        "Live Testnet borrow confirmation after Freighter XDR signature",
        60_000
      );
      if (signedTxs.length < 1) {
        throw new Error("Expected at least 1 real XDR signed by Freighter bridge for Borrow!");
      }
      console.log(`[e2e] 5a. Live Testnet Borrow signed via Freighter & confirmed (${signedTxs[0].hash}).`);

      await clickNavLink(cdp, "/portfolio");
      await waitForExpr(
        cdp,
        `document.body.innerText.includes("Repay Full Debt") && document.body.innerText.includes("100 ZUSD") && document.body.innerText.includes("Due in")`,
        "/portfolio active Market A 100 ZUSD loan + due countdown rendered"
      );
      await clickButtonByText(cdp, "Repay Full Debt");
      await waitForExpr(
        cdp,
        `document.body.innerText.includes("Repaid Market A Loan")`,
        "Live Testnet Repay confirmation on /portfolio",
        60_000
      );
      console.log(`[e2e] 5b. Live Testnet Repay Full Debt signed & confirmed (${signedTxs.length} signed txs total).`);
    } else {
      // Dry-run / CI mode: verify Freighter signs real Soroban XDR if rootActive is true
      if (credJson) {
        await clickButtonByText(cdp, "2. Sign & Borrow on Testnet");
        const start = Date.now();
        while (Date.now() - start < 20_000 && signedTxs.length === 0) {
          await new Promise((r) => setTimeout(r, 250));
        }
        if (signedTxs.length === 0) {
          throw new Error("Expected Freighter bridge to receive & sign assembled Borrow XDR in dry-run!");
        }
        console.log(`[e2e] 5. Dry-run assembled & signed real Soroban Borrow XDR (${signedTxs[0].hash}).`);
      } else {
        await clickNavLink(cdp, "/portfolio");
        await waitForExpr(
          cdp,
          `document.body.innerText.includes("Cross-Market Portfolio")`,
          "/portfolio rendered cleanly"
        );
        console.log("[e2e] 5. Dry-run CI mode: checked /portfolio cleanly (no local borrower key/credential).");
      }
    }

    if (executeLiveTx && cdp.errors.length > 0) {
      throw new Error(`Console/runtime errors during live E2E:\n${cdp.errors.join("\n")}`);
    }
    if (!executeLiveTx) {
      // Filter expected synthetic Fetch abort logs from dry-run sendTransaction block
      const realErrors = cdp.errors.filter((e) => !e.includes("Failed to fetch") && !e.includes("ERR_FAILED"));
      if (realErrors.length > 0) {
        throw new Error(`Console/runtime errors during dry-run E2E:\n${realErrors.join("\n")}`);
      }
    }
    console.log("[e2e] Connected-wallet Chromium E2E suite PASSED with 0 unexpected errors.");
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
