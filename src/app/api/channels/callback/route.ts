import { NextResponse, type NextRequest } from "next/server";
import { tokenEncryptionKey } from "@/config";
import { requireApi } from "@/lib/auth";
import { encryptSecret } from "@/lib/crypto";
import { connectChannel } from "@/lib/db";
import { subscribePage } from "@/lib/meta/graph";
import { exchangeCode, listManagedPages, OAUTH_COOKIE } from "@/lib/meta/oauth";
import { traced } from "@/lib/route";
import { publicError } from "@/shared/errors";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Meta sends the owner back here after the login dialog. Every Page they
 * allowed becomes a channel, and so does the Instagram account linked to it.
 */
export const GET = traced("connect", async (req: NextRequest) => {
  const back = (q: Record<string, string>) => {
    const url = new URL("/settings", req.nextUrl.origin);
    for (const [k, v] of Object.entries(q)) url.searchParams.set(k, v);
    const res = NextResponse.redirect(url);
    res.cookies.delete({ name: OAUTH_COOKIE, path: "/api/channels" });
    return res;
  };

  try {
    const { ws, user } = await requireApi({ admin: true });
    const p = req.nextUrl.searchParams;
    const [state, wsId] = (req.cookies.get(OAUTH_COOKIE)?.value ?? "").split(".");
    if (!state || state !== p.get("state") || wsId !== ws.id) return back({ error: "انتهت مهلة الربط، جرب تاني", code: "connect_expired" });
    if (p.get("error")) return back({ error: "الربط اتلغى من فيسبوك", code: "connect_cancelled" });
    const code = p.get("code");
    if (!code) return back({ error: "فيسبوك مرجعش كود الربط", code: "connect_no_code" });

    const userToken = await exchangeCode(code, `${req.nextUrl.origin}/api/channels/callback`);
    const pages = await listManagedPages(userToken);
    if (!pages.length) return back({ error: "مفيش صفحات اختارتها، أو الصلاحيات ناقصة", code: "connect_no_pages" });

    const key = tokenEncryptionKey();
    let connected = 0;
    const problems: string[] = [];
    for (const page of pages) {
      try {
        const token = encryptSecret(page.accessToken, key);
        await subscribePage(page.id, page.accessToken);
        await connectChannel({
          workspace_id: ws.id,
          platform: "facebook",
          external_id: page.id,
          page_id: page.id,
          name: page.name,
          username: null,
          access_token: token,
        }, user.id);
        connected++;
        if (page.instagram) {
          await connectChannel({
            workspace_id: ws.id,
            platform: "instagram",
            external_id: page.instagram.id,
            page_id: page.id,
            name: page.instagram.username ?? page.instagram.name ?? page.name,
            username: page.instagram.username,
            access_token: token,
          }, user.id);
          connected++;
        }
      } catch (err) {
        problems.push(`${page.name}: ${publicError(err, "connect").message}`);
      }
    }
    return back(problems.length ? { connected: String(connected), error: problems.join(" | ").slice(0, 400), code: "connect_partial" } : { connected: String(connected) });
  } catch (err) {
    const { message, code } = publicError(err, "connect");
    return back({ error: message.slice(0, 300), code });
  }
});
