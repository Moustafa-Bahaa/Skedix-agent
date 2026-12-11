import { after, NextResponse, type NextRequest } from "next/server";
import { processComment } from "@/lib/agent";
import { env } from "@/lib/env";
import { parseCommentEvents, verifySignature } from "@/lib/meta/webhook";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// The work after the answer (AI + database) counts toward this limit (Vercel Hobby max: 300s).
export const maxDuration = 300;

/** Meta calls this once when you save the webhook URL in the app dashboard. */
export async function GET(req: NextRequest) {
  const p = req.nextUrl.searchParams;
  if (p.get("hub.mode") === "subscribe" && p.get("hub.verify_token") === env().META_WEBHOOK_VERIFY_TOKEN) {
    return new NextResponse(p.get("hub.challenge") ?? "", { status: 200 });
  }
  return new NextResponse("Forbidden", { status: 403 });
}

/**
 * New comments arrive here. Meta gets its 200 at once; the slow part (classify,
 * draft, save, maybe auto-reply) runs right after, in the same function call.
 */
export async function POST(req: NextRequest) {
  const e = env();
  const raw = await req.text();
  if (!verifySignature(raw, req.headers.get("x-hub-signature-256"), e.META_APP_SECRET)) {
    return new NextResponse("Bad signature", { status: 401 });
  }

  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    return new NextResponse("Bad JSON", { status: 400 });
  }

  const comments = parseCommentEvents(payload, {
    pageId: e.FB_PAGE_ID,
    igUserId: e.IG_USER_ID,
    igUsername: e.IG_USERNAME,
  });
  if (comments.length) {
    after(async () => {
      // One at a time, to stay gentle with the free AI plan's rate limit.
      // A failure marks the comment "error"; the daily cron tries it again.
      for (const comment of comments) {
        try {
          const r = await processComment(e.BRAND_ID, comment);
          console.log(`[comment] ${comment.platform}-${comment.externalId}`, r);
        } catch (err) {
          console.error(`[comment] ${comment.platform}-${comment.externalId} failed:`, (err as Error).message);
        }
      }
    });
  }
  return NextResponse.json({ received: comments.length });
}
