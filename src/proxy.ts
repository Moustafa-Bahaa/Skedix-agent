import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

/**
 * Paths anyone can open without signing in:
 * - the public home page and its waitlist form,
 * - the legal pages Meta needs for Live mode,
 * - sign in, sign up and the auth callback,
 * - the Meta and Telegram webhooks (each checks its own signature or secret),
 * - the health check.
 */
const PUBLIC_PATHS = new Set([
  "/",
  "/api/waitlist",
  "/privacy",
  "/terms",
  "/data-deletion",
  "/login",
  "/signup",
  "/api/webhooks/meta",
  "/api/telegram/webhook",
  "/api/health",
]);
const PUBLIC_PREFIXES = ["/auth/"];

export function isPublicPath(pathname: string): boolean {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  return PUBLIC_PATHS.has(path) || PUBLIC_PREFIXES.some((p) => path.startsWith(p));
}

function hasAuthCookie(req: NextRequest) {
  return req.cookies.getAll().some((c) => c.name.startsWith("sb-") && c.name.includes("-auth-token"));
}

function deny(req: NextRequest) {
  if (req.nextUrl.pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "Sign in first" }, { status: 401 });
  }
  const url = req.nextUrl.clone();
  url.pathname = "/login";
  url.search = "";
  const back = req.nextUrl.pathname + req.nextUrl.search;
  if (back !== "/") url.searchParams.set("next", back);
  return NextResponse.redirect(url);
}

/** Keeps the Supabase session fresh and sends signed-out visitors to /login. */
export async function proxy(req: NextRequest) {
  if (isPublicPath(req.nextUrl.pathname)) return NextResponse.next();
  if (!hasAuthCookie(req)) return deny(req);

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? process.env.SUPABASE_URL ?? "";
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";
  if (!url || !key) return new NextResponse("Supabase public settings are missing", { status: 500 });

  let res = NextResponse.next({ request: req });
  const sb = createServerClient(url, key, {
    cookies: {
      getAll: () => req.cookies.getAll(),
      setAll: (list) => {
        for (const c of list) req.cookies.set(c.name, c.value);
        res = NextResponse.next({ request: req });
        for (const c of list) res.cookies.set(c.name, c.value, c.options);
      },
    },
  });
  const { data } = await sb.auth.getUser();
  if (!data.user) return deny(req);
  return res;
}

// The cron route stays outside the login: it checks Vercel's CRON_SECRET bearer token itself.
export const config = {
  matcher: ["/((?!api/cron|_next/static|_next/image|favicon.ico|manifest.webmanifest|icon|apple-icon).*)"],
};
