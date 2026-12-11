import { CronExpressionParser } from "cron-parser";

/** The most recent time the cron pattern fired at or before `now`. */
export function lastScheduledRun(pattern: string, tz: string, now: Date = new Date()): Date {
  const expr = CronExpressionParser.parse(pattern, { tz, currentDate: now });
  return expr.prev().toDate();
}

/**
 * True when the weekly report's last scheduled time passed while no report was written.
 * Times before `trackedSince` (when this service first ran) never count, so a fresh
 * deploy does not write a report on its first start.
 */
export function isReportMissed(opts: {
  pattern: string;
  tz: string;
  now?: Date;
  lastReportAt: Date | null;
  trackedSince: Date;
}): { missed: boolean; scheduledAt: Date } {
  const scheduledAt = lastScheduledRun(opts.pattern, opts.tz, opts.now ?? new Date());
  const missed =
    scheduledAt.getTime() > opts.trackedSince.getTime() &&
    (!opts.lastReportAt || opts.lastReportAt.getTime() < scheduledAt.getTime());
  return { missed, scheduledAt };
}
