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
  const out = only === "backlog" ? await drainBacklogAll() : await tick(Date.now() + 50_000);
  log.info(`[cron] ${only === "backlog" ? only : "sync"}`, { result: JSON.stringify(out) });
  return NextResponse.json(out);
});
