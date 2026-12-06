import { describe, expect, it } from "vitest";
import { hostRedirect } from "../../apps/web/lib/site";

type H = Record<string, string>;
const go = (url: string, headers: H, appRedirect = false) => {
  const u = new URL(url);
  return hostRedirect({
    headers: { get: (k: string) => headers[k.toLowerCase()] ?? null },
    pathname: u.pathname,
    search: u.search,
    appRedirectEnabled: appRedirect,
  });
};

describe("app subdomain redirects (middleware)", () => {
  it("redirects the app root to /dashboard on the same host", () => {
    expect(go("https://app.zekcap.tech/", { host: "app.zekcap.tech", "x-forwarded-proto": "https" })).toBe(
      "https://app.zekcap.tech/dashboard"
    );
  });

  it("ignores a client-supplied X-Forwarded-Host on the root host", () => {
    expect(go("https://zekcap.tech/", { host: "zekcap.tech", "x-forwarded-host": "app.evil.example" })).toBeNull();
  });

  it("never redirects to the X-Forwarded-Host on the app host", () => {
    expect(go("https://app.zekcap.tech/", { host: "app.zekcap.tech", "x-forwarded-host": "app.evil.example" })).toBe(
      "https://app.zekcap.tech/dashboard"
    );
  });

  it("only uses http or https as the scheme", () => {
    expect(go("https://app.zekcap.tech/", { host: "app.zekcap.tech", "x-forwarded-proto": "javascript" })).toBe(
      "https://app.zekcap.tech/dashboard"
    );
    expect(go("http://app.localhost:3300/", { host: "app.localhost:3300", "x-forwarded-proto": "http" })).toBe(
      "http://app.localhost:3300/dashboard"
    );
  });

  it("does not redirect when the host header is malformed", () => {
    for (const host of ["app.zekcap.tech/@evil.example", "app.zekcap.tech\\evil", "app.evil example", ""]) {
      expect(go("https://app.zekcap.tech/", { host })).toBeNull();
    }
  });

  it("sends marketing pages from the app host to the root host", () => {
    expect(go("https://app.zekcap.tech/how-it-works?x=1", { host: "app.zekcap.tech", "x-forwarded-proto": "https" })).toBe(
      "https://zekcap.tech/how-it-works?x=1"
    );
  });

  it("moves app pages to the app host only when enabled, and never for localhost", () => {
    expect(go("https://zekcap.tech/dashboard", { host: "zekcap.tech" })).toBeNull();
    expect(go("https://zekcap.tech/dashboard", { host: "zekcap.tech" }, true)).toBe("https://app.zekcap.tech/dashboard");
    expect(go("http://localhost:3300/dashboard", { host: "localhost:3300" }, true)).toBeNull();
  });
});
