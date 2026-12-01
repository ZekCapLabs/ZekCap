import { TransactionBuilder, type Keypair, type Transaction } from "@stellar/stellar-sdk";
import type { CdpSession } from "./cdp-browser.js";

export function buildFreighterInjectScript(walletAddress: string, passphrase: string) {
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

export async function waitForExpr(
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

export async function clickButtonByText(cdp: CdpSession, substring: string): Promise<void> {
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

export async function clickNavLink(cdp: CdpSession, href: string): Promise<void> {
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

export async function setReactField(cdp: CdpSession, selector: string, value: string): Promise<void> {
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

/** Installs a Freighter stand-in that signs with `kp`. Must run before the first navigation. */
export async function installWalletBridge(
  cdp: CdpSession,
  kp: Keypair,
  passphrase: string
): Promise<string[]> {
  const signed: string[] = [];
  await cdp.send("Runtime.addBinding", { name: "__zekcapBridgeSign" });
  await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
    source: buildFreighterInjectScript(kp.publicKey(), passphrase),
  });
  cdp.onEvent("Runtime.bindingCalled", async (params) => {
    if (params.name !== "__zekcapBridgeSign") return;
    const req = JSON.parse(String(params.payload)) as {
      messageId: string;
      transactionXdr: string;
      networkPassphrase: string;
    };
    const tx = TransactionBuilder.fromXDR(req.transactionXdr, req.networkPassphrase) as Transaction;
    tx.sign(kp);
    signed.push(Buffer.from(tx.hash()).toString("hex"));
    await cdp.evaluate(
      `window.__zekcapResolveSign(${JSON.stringify(req.messageId)}, ${JSON.stringify(tx.toXDR())}, ${JSON.stringify(kp.publicKey())}, null)`
    );
  });
  return signed;
}
