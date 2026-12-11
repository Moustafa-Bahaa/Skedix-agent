import { CronExpressionParser } from "cron-parser";

/** The most recent time the cron pattern fired at or before `now`. */
export function lastScheduledRun(pattern: string, tz: string, now: Date = new Date()): Date {
  const expr = CronExpressionParser.parse(pattern, { tz, currentDate: now });
  return expr.prev().toDate();
}

/**
 * The host runs a check once a day (Vercel's free plan allows no more). The weekly
 * report is due when its scheduled time passed within the last `windowHours` and no
 * report was written since then. The window lets one missed daily run catch up,
 * without writing an old report on a fresh deploy.
 */
export function isReportDue(opts: {
  pattern: string;
  tz: string;
  now?: Date;
  lastReportAt: Date | null;
  windowHours?: number;
}): { due: boolean; scheduledAt: Date } {
  const now = opts.now ?? new Date();
  const scheduledAt = lastScheduledRun(opts.pattern, opts.tz, now);
  const withinWindow = now.getTime() - scheduledAt.getTime() <= (opts.windowHours ?? 48) * 3600_000;
  const alreadyWritten = !!opts.lastReportAt && opts.lastReportAt.getTime() >= scheduledAt.getTime();
  return { due: withinWindow && !alreadyWritten, scheduledAt };
}
