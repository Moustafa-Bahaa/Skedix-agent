import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { apiError, requireApi } from "@/lib/auth";
import { countBacklog, listChannels } from "@/lib/db";
import { limitRate } from "@/lib/rate-limit";
import { traced } from "@/lib/route";
import { REASON } from "@/modules/conversations/rules";
import { enqueue, seenComments } from "@/modules/events/engine";
import { platformOf } from "@/modules/integrations";

export const runtime = "nodejs";
export const maxDuration = 60;

const Body = z.object({ posts: z.number().int().min(1).max(25).default(10) });

/**
 * Collects comments on recent posts that were never answered and queues them.
 * The sync then answers them a few at a time. Safe to run again: known comments are skipped.
 */
export const POST = traced("import", async (req: NextRequest) => {
  try {
    const { ws } = await requireApi({ admin: true });
    const parsed = Body.safeParse((await req.json().catch(() => ({}))) ?? {});
    if (!parsed.success) return NextResponse.json({ error: "Bad request", code: "invalid_request" }, { status: 400 });
    const { posts } = parsed.data;
    await limitRate("import", ws.id);
    const deadline = Date.now() + 45_000;
    let found = 0;
    let added = 0;
    let complete = true;
    for (const ch of await listChannels(ws.id)) {
      if (ch.status !== "active") continue;
      const res = await platformOf(ch).unansweredComments(ch, { posts, deadline });
      found += res.comments.length;
      const known = await seenComments(ch, res.comments.map((c) => c.externalId));
      for (const ev of res.comments.filter((c) => !known.has(c.externalId))) {
        if (Date.now() > deadline + 10_000) {
          complete = false;
          break;
        }
        if (await enqueue(ev, "import", { ws, channel: ch }, REASON.backlog)) added++;
      }
      if (!res.done) complete = false;
    }
    return NextResponse.json({ found, added, complete, queued: await countBacklog(ws.id) });
  } catch (err) {
    return apiError(err);
  }
});
