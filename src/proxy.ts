import { NextResponse, type NextRequest } from "next/server";

/**
 * Paths anyone can open without the dashboard password:
 * - the legal pages Meta needs for Live mode,
 * - the Meta webhook (protected by the X-Hub-Signature-256 check instead),
 * - the health check.
 */
const PUBLIC_PATHS = new Set(["/privacy", "/terms", "/data-deletion", "/api/webhooks/meta", "/api/health"]);

export function isPublicPath(pathname: string): boolean {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  return PUBLIC_PATHS.has(path);
}

/** Basic auth for the dashboard and its API. */
export function proxy(req: NextRequest) {
  if (isPublicPath(req.nextUrl.pathname)) return NextResponse.next();

  const user = process.env.DASHBOARD_USER ?? "admin";
  const pass = process.env.DASHBOARD_PASSWORD;
  if (!pass) return new NextResponse("DASHBOARD_PASSWORD is not set", { status: 500 });

  const header = req.headers.get("authorization") ?? "";
  if (header.startsWith("Basic ")) {
    const [u, ...rest] = atob(header.slice(6)).split(":");
    if (safeEqual(u, user) && safeEqual(rest.join(":"), pass)) return NextResponse.next();
  }
  return new NextResponse("Authentication required", {
    status: 401,
    headers: { "WWW-Authenticate": 'Basic realm="Skedix Agent"' },
  });
}

function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// The cron route stays outside basic auth: it checks Vercel's CRON_SECRET bearer token itself.
export const config = {
  matcher: ["/((?!api/cron|_next/static|_next/image|favicon.ico).*)"],
};
