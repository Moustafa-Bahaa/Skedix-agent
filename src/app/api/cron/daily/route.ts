import { NextResponse, type NextRequest } from "next/server";
import { retryFailedComments, runWeeklyReportIfDue } from "@/lib/agent";
import { env } from "@/lib/env";
import { isCronAuthorized } from "@/lib/cron-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Vercel calls this once a day (vercel.json). It:
 * 1. tries again the comments that failed in the last 2 days;
 * 2. writes the weekly report when it is due (Saturday 10:00 Cairo by default).
 */
export async function GET(req: NextRequest) {
  const e = env();
  if (!isCronAuthorized(req.headers.get("authorization"), e.CRON_SECRET)) {
    return new NextResponse("Unauthorized", { status: 401 });
  }

  const retried = await retryFailedComments(e.BRAND_ID).catch((err: Error) => ({ error: err.message }));
  const report = await runWeeklyReportIfDue(e.BRAND_ID).catch((err: Error) => ({ error: err.message }));
  console.log("[cron] daily", JSON.stringify({ retried, report }));
  return NextResponse.json({ retried, report });
}
