import { NextResponse, type NextRequest } from "next/server";
import { addAppPrefix, isAppHostname, isAppOnlyPath, isMarketingOnlyPath, stripAppPrefix } from "./lib/site";

export function middleware(req: NextRequest) {
  const hostHeader = (req.headers.get("x-forwarded-host") || req.headers.get("host") || req.nextUrl.host).split(",")[0]?.trim() ?? "";
  const hostname = hostHeader.split(":")[0]?.toLowerCase() ?? "";
  const proto = (req.headers.get("x-forwarded-proto") || req.nextUrl.protocol.replace(":", "") || "https").split(",")[0].trim();
  const { pathname, search } = req.nextUrl;

  if (isAppHostname(hostname)) {
    if (pathname === "/") {
      return NextResponse.redirect(`${proto}://${hostHeader}/dashboard${search}`, 307);
    }
    if (isMarketingOnlyPath(pathname)) {
      const rootHost = stripAppPrefix(hostHeader);
      return NextResponse.redirect(`${proto}://${rootHost}${pathname}${search}`, 307);
    }
    return NextResponse.next();
  }

  if (process.env.ENABLE_APP_SUBDOMAIN_REDIRECT === "true" && isAppOnlyPath(pathname) && hostname && hostname !== "localhost" && hostname !== "127.0.0.1") {
    const appHost = addAppPrefix(hostHeader);
    return NextResponse.redirect(`${proto}://${appHost}${pathname}${search}`, 307);
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!api|_next/static|_next/image|icon\\.svg|favicon\\.ico|apple-icon\\.png|zekcap-logo\\.svg|artifacts/|deployments/|models/|robots\\.txt|sitemap\\.xml|opengraph-image).*)"],
};
