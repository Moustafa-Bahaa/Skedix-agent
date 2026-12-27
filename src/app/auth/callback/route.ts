import { NextResponse, type NextRequest } from "next/server";
import { authClient } from "@/lib/supabase/server";
import { localPath } from "@/shared/text";

export const runtime = "nodejs";

/** Google sign-in and email confirmation links land here with a one-time code. */
export async function GET(req: NextRequest) {
  const code = req.nextUrl.searchParams.get("code");
  const next = localPath(req.nextUrl.searchParams.get("next"));
  if (code) {
    const sb = await authClient();
    const { error } = await sb.auth.exchangeCodeForSession(code);
    if (!error) return NextResponse.redirect(new URL(next, req.nextUrl.origin));
  }
  return NextResponse.redirect(new URL("/login?error=link", req.nextUrl.origin));
}
