import { NextResponse, type NextRequest } from "next/server";
import { scheduleConfig } from "@/config";
import { isCronAuthorized } from "@/lib/cron-auth";
import { traced } from "@/lib/route";
import { drainBacklogAll } from "@/lib/sync";
import { tick } from "@/modules/jobs/tick";
import { log } from "@/shared/log";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/**
 * New work is only taken in the first 50 seconds, but what was taken must get to its end: the
 * weekly report alone can take minutes. A job that is cut off holds back its workspace until
 * its lease runs out (LEASE_SECONDS, which must stay longer than this).
 */
export const maxDuration = 300;

/**
 * The scheduler's call: writes down what is due (reading every channel's comments, the weekly
 * report, the nightly refresh) and works on it, together with anything waiting to be tried again.
 * How often it is called is up to the scheduler; nothing here counts on it.
 * Called with "Authorization: Bearer <CRON_SECRET>".
 */
export const GET = traced("cron:sync", async (req: NextRequest) => {
  if (!isCronAuthorized(req.headers.get("authorization"), scheduleConfig().cronSecret)) {
    return new NextResponse("Unauthorized", { status: 401 });
  }
  // ?only=backlog: a second scheduler entry that only works through queued comments.
  const only = req.nextUrl.searchParams.get("only");
  if (only === "backlog") {
    const out = await drainBacklogAll();
    log.info("[cron] backlog", { workspace_count: Object.keys(out).length, channel_count: Object.values(out).flat().length });
    return NextResponse.json(out);
  }
  const out = await tick(Date.now() + 50_000);
  if (out.direct) {
    const channels = Object.values(out.direct).flat();
    log.info("[cron] sync", { mode: "direct", workspace_count: Object.keys(out.direct).length, channel_count: channels.length, failed_channels: channels.filter((c) => Boolean(c.error)).length });
  } else {
    log.info("[cron] sync", { mode: "jobs", added: out.added, ran: out.ran, succeeded: out.succeeded, retried: out.retried, failed: out.failed });
  }
  return NextResponse.json(out);
});
