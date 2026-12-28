import { NextResponse, type NextRequest } from "next/server";
import { scheduleConfig } from "@/config";
import { recoverInterrupted, retryFailed } from "@/lib/agent";
import { tidyExecutions } from "@/lib/agent-log";
import { isCronAuthorized } from "@/lib/cron-auth";
import { purgeJobs } from "@/lib/job-store";
import { purgeLlmCalls } from "@/lib/llm-log";
import { purgeExpiredMemories } from "@/lib/memory-store";
import { listAllWorkspaces } from "@/lib/db";
import { purgeOldEvents } from "@/lib/event-log";
import { purgeRateLimits } from "@/lib/rate-limit";
import { traced } from "@/lib/route";
import { tidyToolCalls } from "@/lib/tool-log";
import { tidyApprovals } from "@/modules/approvals/decisions";
import { resumeWorkspaceEvents } from "@/modules/events/engine";
import { classifyFailure } from "@/modules/events/failures";
import { dailyTick } from "@/modules/jobs/tick";
import { log } from "@/shared/log";

type DailyStep = "resume_events" | "recover_interrupted" | "retry_failed" | "tidy_approvals" | "jobs";
const safeError = (step: DailyStep, workspace?: string) => (err: unknown) => {
  const f = classifyFailure(err);
  log.error("[cron] daily step failed", undefined, { step, workspace, error_kind: f.kind, retryable: f.retryable });
  return { error: f.kind };
};
const cleanupError = (event: string) => (err: unknown) => {
  const f = classifyFailure(err);
  log.error(event, undefined, { error_kind: f.kind, retryable: f.retryable });
};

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
export const GET = traced("cron:daily", async (req: NextRequest) => {
  if (!isCronAuthorized(req.headers.get("authorization"), scheduleConfig().cronSecret)) {
    return new NextResponse("Unauthorized", { status: 401 });
  }
  const out: Record<string, unknown> = {};
  const deadline = Date.now() + 120_000;
  for (const ws of await listAllWorkspaces()) {
    const events = await resumeWorkspaceEvents(ws, deadline).catch(safeError("resume_events", ws.id));
    const recovered = await recoverInterrupted(ws, deadline).catch(safeError("recover_interrupted", ws.id));
    const retried = await retryFailed(ws).catch(safeError("retry_failed", ws.id));
    const approvals = await tidyApprovals(ws).catch(safeError("tidy_approvals", ws.id));
    out[ws.slug] = { approvals, events, recovered, retried };
  }
  const jobs = await dailyTick(Date.now() + 100_000).catch(safeError("jobs"));
  await purgeJobs().catch(cleanupError("[cron] old jobs not removed"));
  await tidyExecutions().catch(cleanupError("[cron] agent runs not tidied"));
  await tidyToolCalls().catch(cleanupError("[cron] tool calls not tidied"));
  await purgeExpiredMemories().catch(cleanupError("[cron] expired notes not removed"));
  await purgeOldEvents().catch(cleanupError("[cron] old events not removed"));
  await purgeLlmCalls().catch(cleanupError("[cron] old model calls not removed"));
  await purgeRateLimits().catch(cleanupError("[cron] old limits not removed"));
  // The authorized scheduler gets per-workspace results; shared logs get counts only.
  log.info("[cron] daily", { workspace_count: Object.keys(out).length });
  return NextResponse.json({ ...out, jobs });
});
