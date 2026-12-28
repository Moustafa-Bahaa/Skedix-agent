import { NextResponse, type NextRequest } from "next/server";
import { metaConfig } from "@/config";
import { apiError, requireApi } from "@/lib/auth";
import { randomCode } from "@/lib/crypto";
import { loginUrl, OAUTH_COOKIE } from "@/lib/meta/oauth";

export const runtime = "nodejs";

/** Starts "Connect Facebook": opens Meta's login dialog for the current workspace. */
export async function GET(req: NextRequest) {
  try {
    const { ws } = await requireApi({ admin: true });
    if (!metaConfig().appId) return NextResponse.json({ error: "META_APP_ID is not set", code: "not_configured" }, { status: 500 });
    const state = randomCode();
    const redirectUri = `${req.nextUrl.origin}/api/channels/callback`;
    const res = NextResponse.redirect(loginUrl(redirectUri, state));
    res.cookies.set(OAUTH_COOKIE, `${state}.${ws.id}`, {
      httpOnly: true,
      sameSite: "lax",
      secure: true,
      path: "/api/channels",
      maxAge: 600,
    });
    return res;
  } catch (err) {
    return apiError(err);
  }
}
