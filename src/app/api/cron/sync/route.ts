import { NextResponse, type NextRequest } from "next/server";
import { scheduleConfig } from "@/config";
import { isCronAuthorized } from "@/lib/cron-auth";
import { drainBacklogAll, syncAll } from "@/lib/sync";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Reads new comments on every connected channel (see lib/sync.ts).
 * Called every minute by a scheduler with "Authorization: Bearer <CRON_SECRET>".
 */
export async function GET(req: NextRequest) {
  if (!isCronAuthorized(req.headers.get("authorization"), scheduleConfig().cronSecret)) {
    return new NextResponse("Unauthorized", { status: 401 });
  }
  // ?only=backlog: a second scheduler entry that only works through queued comments.
  const only = req.nextUrl.searchParams.get("only");
  const out = only === "backlog" ? await drainBacklogAll() : await syncAll();
  console.log(`[cron] ${only ?? "sync"}`, JSON.stringify(out));
  return NextResponse.json(out);
}
