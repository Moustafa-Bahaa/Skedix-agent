import { after, NextResponse, type NextRequest } from "next/server";
import { metaConfig } from "@/config";
import { sameText } from "@/lib/crypto";
import { readWebhook, verifySignature } from "@/lib/meta/webhook";
import { traced } from "@/lib/route";
import { dispatch, receive, reject, type Received } from "@/modules/events/engine";
import { log } from "@/shared/log";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// The work after the answer (AI + database) counts toward this limit (Vercel Hobby max: 300s).
export const maxDuration = 300;

/** Meta calls this once when you save the webhook URL in the app dashboard. */
export async function GET(req: NextRequest) {
  const p = req.nextUrl.searchParams;
  if (p.get("hub.mode") === "subscribe" && sameText(p.get("hub.verify_token"), metaConfig().webhookVerifyToken)) {
    return new NextResponse(p.get("hub.challenge") ?? "", { status: 200 });
  }
  return new NextResponse("Forbidden", { status: 403 });
}

/**
 * Comments and private messages for every connected account arrive here.
 * Each event is stored first; only then does Meta get its 200. If one can't be stored we
 * answer 500, so Meta delivers it again (stored ones are skipped as duplicates). The slow
 * part (classify, draft, maybe auto-reply) runs after the answer, in the same function call.
 */
export const POST = traced("webhook", async (req: NextRequest) => {
  const raw = await req.text();
  if (!verifySignature(raw, req.headers.get("x-hub-signature-256"), metaConfig().appSecret)) {
    return new NextResponse("Bad signature", { status: 401 });
  }

  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    log.error("[webhook] signed, but not JSON", undefined, { characters: raw.length });
    return new NextResponse("Bad JSON", { status: 400 });
  }

  const { events, invalid } = readWebhook(payload);
  const ready: { label: string; received: Received }[] = [];
  let lost = 0;
  // Delivering these again would not help, so they never make the answer a 500.
  for (const bad of invalid) await reject(bad, "webhook").catch((err) => log.error("[webhook] rejected event not logged:", err));
  for (const ev of events) {
    const label = `${ev.platform}-${ev.type === "comment" ? ev.externalId : ev.messageId}`;
    try {
      ready.push({ label, received: await receive(ev, "webhook") });
    } catch (err) {
      lost++;
      log.error(`[webhook] ${label} not stored:`, err);
    }
  }
  if (ready.length) {
    after(async () => {
      // One at a time, to stay gentle with the free AI plan's rate limit.
      // A failure marks the conversation "error"; the daily cron tries it again.
      for (const { label, received } of ready) {
        try {
          await dispatch(received);
        } catch (err) {
          log.error(`[webhook] ${label} failed:`, err);
        }
      }
    });
  }
  if (lost) return NextResponse.json({ received: ready.length, failed: lost }, { status: 500 });
  return NextResponse.json({ received: events.length });
});
