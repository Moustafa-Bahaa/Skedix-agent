import { NextResponse, type NextRequest } from "next/server";

/**
 * Basic auth for the dashboard and its API. The Meta webhook is excluded:
 * it is protected by the X-Hub-Signature-256 check instead.
 */
export function proxy(req: NextRequest) {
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

export const config = {
  matcher: ["/((?!api/webhooks|api/health|api/cron|_next/static|_next/image|favicon.ico).*)"],
};
