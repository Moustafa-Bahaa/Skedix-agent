import { NextResponse, type NextRequest } from "next/server";
import { scheduleConfig } from "@/config";
import { isCronAuthorized } from "@/lib/cron-auth";
import { drainBacklogAll } from "@/lib/sync";
import { tick } from "@/modules/jobs/tick";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * The scheduler's call: writes down what is due (reading every channel's comments, the weekly
 * report, the nightly refresh) and works on it, together with anything waiting to be tried again.
 * How often it is called is up to the scheduler; nothing here counts on it.
 * Called with "Authorization: Bearer <CRON_SECRET>".
 */
export async function GET(req: NextRequest) {
  if (!isCronAuthorized(req.headers.get("authorization"), scheduleConfig().cronSecret)) {
    return new NextResponse("Unauthorized", { status: 401 });
  }
  // ?only=backlog: a second scheduler entry that only works through queued comments.
  const only = req.nextUrl.searchParams.get("only");
  const out = only === "backlog" ? await drainBacklogAll() : await tick(Date.now() + 50_000);
  console.log(`[cron] ${only ?? "sync"}`, JSON.stringify(out));
  return NextResponse.json(out);
}
