import { NextResponse, type NextRequest } from "next/server";
import { retryFailed, runWeeklyReportIfDue } from "@/lib/agent";
import { isCronAuthorized } from "@/lib/cron-auth";
import { listAllWorkspaces } from "@/lib/db";
import { env } from "@/lib/env";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Vercel calls this once a day (vercel.json). For every workspace it:
 * 1. tries again the conversations that failed in the last 2 days;
 * 2. writes the weekly report when it is due (Saturday 10:00 Cairo by default).
 */
export async function GET(req: NextRequest) {
  if (!isCronAuthorized(req.headers.get("authorization"), env().CRON_SECRET)) {
    return new NextResponse("Unauthorized", { status: 401 });
  }
  const out: Record<string, unknown> = {};
  for (const ws of await listAllWorkspaces()) {
    const retried = await retryFailed(ws).catch((err: Error) => ({ error: err.message }));
    const report = await runWeeklyReportIfDue(ws).catch((err: Error) => ({ error: err.message }));
    out[ws.slug] = { retried, report };
  }
  console.log("[cron] daily", JSON.stringify(out));
  return NextResponse.json(out);
}
