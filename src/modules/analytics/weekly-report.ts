import { scheduleConfig } from "@/config";
import { writeWeeklyReport } from "@/lib/ai/report";
import { brandOf } from "@/lib/brand";
import { conversationStatsSince, listChannels, listReports, saveReport } from "@/lib/db";
import { observing, requireAi } from "@/lib/processing-mode";
import { isReportDue } from "@/lib/schedule";
import { getRecentPosts } from "@/modules/integrations";
import type { WorkspaceRow } from "@/shared/types";

const DAY_MS = 86400_000;

/**
 * Writes the weekly report if its scheduled time (REPORT_CRON in REPORT_TIMEZONE)
 * passed within the last 2 days and no report was written since. Safe to call more than once.
 */
export async function runWeeklyReportIfDue(ws: WorkspaceRow, now = new Date()) {
  if (observing()) return { written: false as const, paused: "observe mode" };
  const c = scheduleConfig();
  const [latest] = await listReports(ws.id, 1);
  const due = isReportDue({
    pattern: c.reportCron,
    tz: c.reportTimezone,
    now,
    lastReportAt: latest ? new Date(latest.created_at) : null,
  });
  if (!due.due) return { written: false as const, scheduledAt: due.scheduledAt.toISOString() };
  const report = await generateWeeklyReport(ws);
  return { written: true as const, scheduledAt: due.scheduledAt.toISOString(), reportId: report.id };
}

export async function generateWeeklyReport(ws: WorkspaceRow) {
  requireAi();
  const end = new Date();
  const start = new Date(end.getTime() - 7 * DAY_MS);
  const posts = await getRecentPosts(await listChannels(ws.id), 7);
  const stats = await conversationStatsSince(ws.id, start.toISOString());
  const { data, model } = await writeWeeklyReport(brandOf(ws), posts, stats);
  return saveReport(ws, {
    period_start: start.toISOString(),
    period_end: end.toISOString(),
    data: { commentStats: stats, postCount: posts.length, posts },
    report: data,
    model,
  });
}
