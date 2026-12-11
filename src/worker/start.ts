/**
 * Starts the background work. Used in two ways:
 * - `npm run worker`: its own process (src/worker/index.ts).
 * - Inside the website process when RUN_WORKER_IN_WEB=true (src/instrumentation.ts),
 *   for hosts like Render's free plan that give you one web service and no worker.
 */
import { Worker } from "bullmq";
import { generateWeeklyReport, processComment } from "../lib/agent";
import { listReports } from "../lib/db";
import { env } from "../lib/env";
import {
  QUEUE_COMMENTS,
  QUEUE_REPORTS,
  redis,
  reportQueue,
  WORKER_IDLE_OPTIONS,
  type CommentJob,
  type ReportJob,
} from "../lib/queue";
import { isReportMissed } from "../lib/schedule";

const TRACKED_SINCE_KEY = (brandId: string) => `skedix:${brandId}:tracked-since`;

/** Skip a catch-up job if a report was already written after that scheduled time. */
async function reportAlreadyWritten(brandId: string, scheduledAt: number) {
  const [latest] = await listReports(brandId, 1);
  return !!latest && new Date(latest.created_at).getTime() >= scheduledAt;
}

/**
 * A sleeping web service can miss the weekly report time. On wake, queue the missed
 * report with a short delay; the job checks again before writing, so it never duplicates
 * a report the scheduler itself wrote on wake.
 */
export async function catchUpMissedReport() {
  const e = env();
  const conn = redis();
  await conn.set(TRACKED_SINCE_KEY(e.BRAND_ID), String(Date.now()), "NX");
  const trackedSince = new Date(Number(await conn.get(TRACKED_SINCE_KEY(e.BRAND_ID))));
  const [latest] = await listReports(e.BRAND_ID, 1);
  const { missed, scheduledAt } = isReportMissed({
    pattern: e.REPORT_CRON,
    tz: e.REPORT_TIMEZONE,
    lastReportAt: latest ? new Date(latest.created_at) : null,
    trackedSince,
  });
  if (!missed) return false;
  await reportQueue().add(
    "catch-up",
    { brandId: e.BRAND_ID, catchUpFor: scheduledAt.getTime() },
    {
      jobId: `catch-up-${e.BRAND_ID}-${scheduledAt.getTime()}`,
      delay: 120_000,
      removeOnComplete: 50,
      removeOnFail: 50,
    },
  );
  console.log(`[worker] weekly report of ${scheduledAt.toISOString()} was missed; queued a catch-up`);
  return true;
}

export async function startWorkers() {
  const e = env();
  const connection = redis();

  const comments = new Worker<CommentJob>(
    QUEUE_COMMENTS,
    async (job) => processComment(job.data.brandId, job.data.comment),
    { connection, concurrency: 4, ...WORKER_IDLE_OPTIONS },
  );

  const reports = new Worker<ReportJob>(
    QUEUE_REPORTS,
    async (job) => {
      const { brandId, catchUpFor } = job.data;
      if (catchUpFor && (await reportAlreadyWritten(brandId, catchUpFor))) return "skipped: already written";
      return generateWeeklyReport(brandId);
    },
    { connection, concurrency: 1, ...WORKER_IDLE_OPTIONS },
  );

  await reportQueue().upsertJobScheduler(
    `weekly-report-${e.BRAND_ID}`,
    { pattern: e.REPORT_CRON, tz: e.REPORT_TIMEZONE },
    { name: "weekly", data: { brandId: e.BRAND_ID } },
  );

  for (const w of [comments, reports]) {
    w.on("completed", (job, result) => console.log(`[${w.name}] ${job.id} done`, result ?? ""));
    w.on("failed", (job, err) => console.error(`[${w.name}] ${job?.id} failed:`, err.message));
  }

  await catchUpMissedReport().catch((err) => console.error("[worker] catch-up check failed:", err.message));

  console.log(
    `[worker] running for brand "${e.BRAND_ID}" | auto-reply ${e.AUTO_REPLY_ENABLED ? "ON" : "OFF"} | report cron "${e.REPORT_CRON}" ${e.REPORT_TIMEZONE}`,
  );

  return async function stop() {
    await Promise.all([comments.close(), reports.close()]);
  };
}
