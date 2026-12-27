import { NextResponse, type NextRequest } from "next/server";
import { scheduleConfig } from "@/config";
import { recoverInterrupted, retryFailed } from "@/lib/agent";
import { tidyExecutions } from "@/lib/agent-log";
import { isCronAuthorized } from "@/lib/cron-auth";
import { purgeJobs } from "@/lib/job-store";
import { purgeExpiredMemories } from "@/lib/memory-store";
import { listAllWorkspaces } from "@/lib/db";
import { purgeOldEvents } from "@/lib/event-log";
import { tidyToolCalls } from "@/lib/tool-log";
import { tidyApprovals } from "@/modules/approvals/decisions";
import { resumeWorkspaceEvents } from "@/modules/events/engine";
import { dailyTick } from "@/modules/jobs/tick";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Vercel calls this once a day (vercel.json). For every workspace it:
 * 0. puts events that never reached the inbox into the queue;
 * 1. finishes sends and private messages whose run was cut off (sends nothing);
 * 2. tries again the conversations that failed in the last 2 days;
 * 3. ends approval requests that ran out of time or were cut off.
 * Then it works on jobs, the weekly report among them (Saturday 10:00 Cairo by default),
 * marks agent runs and tool calls that were cut off, and drops old event, run, tool and job
 * records, and notes past their date.
 */
export async function GET(req: NextRequest) {
  if (!isCronAuthorized(req.headers.get("authorization"), scheduleConfig().cronSecret)) {
    return new NextResponse("Unauthorized", { status: 401 });
  }
  const out: Record<string, unknown> = {};
  const deadline = Date.now() + 120_000;
  for (const ws of await listAllWorkspaces()) {
    const events = await resumeWorkspaceEvents(ws, deadline).catch((err: Error) => ({ error: err.message }));
    const recovered = await recoverInterrupted(ws, deadline).catch((err: Error) => ({ error: err.message }));
    const retried = await retryFailed(ws).catch((err: Error) => ({ error: err.message }));
    const approvals = await tidyApprovals(ws).catch((err: Error) => ({ error: err.message }));
    out[ws.slug] = { approvals, events, recovered, retried };
  }
  const jobs = await dailyTick(Date.now() + 100_000).catch((err: Error) => ({ error: err.message }));
  await purgeJobs().catch((err: Error) => console.error("[cron] old jobs not removed:", err.message));
  await tidyExecutions().catch((err: Error) => console.error("[cron] agent runs not tidied:", err.message));
  await tidyToolCalls().catch((err: Error) => console.error("[cron] tool calls not tidied:", err.message));
  await purgeExpiredMemories().catch((err: Error) => console.error("[cron] expired notes not removed:", err.message));
  await purgeOldEvents().catch((err: Error) => console.error("[cron] old events not removed:", err.message));
  console.log("[cron] daily", JSON.stringify({ ...out, jobs }));
  return NextResponse.json({ ...out, jobs });
}
