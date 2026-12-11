/**
 * Background worker: run it as a separate process (`npm run worker`).
 * - comments queue: classify, draft, auto-reply or hold for approval
 * - reports queue: weekly report on a cron schedule
 */
import { Worker } from "bullmq";
import { generateWeeklyReport, processComment } from "../lib/agent";
import { env } from "../lib/env";
import {
  QUEUE_COMMENTS,
  QUEUE_REPORTS,
  redis,
  reportQueue,
  type CommentJob,
  type ReportJob,
} from "../lib/queue";

async function main() {
  const e = env();
  const connection = redis();

  const comments = new Worker<CommentJob>(
    QUEUE_COMMENTS,
    async (job) => processComment(job.data.brandId, job.data.comment),
    { connection, concurrency: 4 },
  );

  const reports = new Worker<ReportJob>(
    QUEUE_REPORTS,
    async (job) => generateWeeklyReport(job.data.brandId),
    { connection, concurrency: 1 },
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

  console.log(
    `[worker] running for brand "${e.BRAND_ID}" | auto-reply ${e.AUTO_REPLY_ENABLED ? "ON" : "OFF"} | report cron "${e.REPORT_CRON}" ${e.REPORT_TIMEZONE}`,
  );

  const shutdown = async () => {
    await Promise.all([comments.close(), reports.close()]);
    await connection.quit();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
