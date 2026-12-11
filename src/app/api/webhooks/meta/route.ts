import { NextResponse, type NextRequest } from "next/server";
import { env } from "@/lib/env";
import { enqueueComment } from "@/lib/queue";
import { parseCommentEvents, verifySignature } from "@/lib/meta/webhook";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Meta calls this once when you save the webhook URL in the app dashboard. */
export async function GET(req: NextRequest) {
  const p = req.nextUrl.searchParams;
  if (p.get("hub.mode") === "subscribe" && p.get("hub.verify_token") === env().META_WEBHOOK_VERIFY_TOKEN) {
    return new NextResponse(p.get("hub.challenge") ?? "", { status: 200 });
  }
  return new NextResponse("Forbidden", { status: 403 });
}

/** New comments arrive here. Answer fast; the worker does the slow part. */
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
  await Promise.all(comments.map((comment) => enqueueComment({ brandId: e.BRAND_ID, comment })));
  return NextResponse.json({ received: comments.length });
}
