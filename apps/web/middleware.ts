import { NextResponse, type NextRequest } from "next/server";
import { hostRedirect } from "./lib/site";

export function middleware(req: NextRequest) {
  const target = hostRedirect({
    headers: req.headers,
    pathname: req.nextUrl.pathname,
    search: req.nextUrl.search,
    appRedirectEnabled: process.env.ENABLE_APP_SUBDOMAIN_REDIRECT === "true",
  });
  return target ? NextResponse.redirect(target, 307) : NextResponse.next();
}

export const config = {
  matcher: ["/((?!api|_next/static|_next/image|icon\\.svg|favicon\\.ico|apple-icon\\.png|zekcap-logo\\.svg|artifacts/|deployments/|models/|robots\\.txt|sitemap\\.xml|opengraph-image).*)"],
};
