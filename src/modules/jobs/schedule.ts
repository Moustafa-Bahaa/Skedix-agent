import { scheduleConfig } from "@/config";
import { listAllWorkspaces, listChannels } from "@/lib/db";
import { lastScheduledRun } from "@/lib/schedule";
import type { JobSpec } from "./job";
import { enqueueJobs } from "./queue";

/**
 * Scheduled work, on top of whatever calls us (every few minutes, or only once a day).
 * Nothing here depends on being called at the right moment: each time that has come is one
 * job for ever, so a late call catches up, and two calls make one job. A time missed by more
 * than its `window` is left out.
 */
const HOUR = 3600_000;
/** How often threads that wait for a person are checked for answers written outside Skedix. */
export const ANSWERED_EVERY_MS = HOUR / 2;

function slot(pattern: string, tz: string, windowMs: number, now: Date): string | null {
  const at = lastScheduledRun(pattern, tz, now);
  return now.getTime() - at.getTime() <= windowMs ? at.toISOString() : null;
}

/** Everything due now. `sync`: the comments of every channel too, which is due on every call. */
export async function enqueueDue(o: { sync: boolean; now?: Date }): Promise<{ added: number }> {
  const now = o.now ?? new Date();
  const c = scheduleConfig();
  const report = slot(c.reportCron, c.reportTimezone, 48 * HOUR, now);
  const nightly = slot("20 4 * * *", c.reportTimezone, 20 * HOUR, now);
  const half = new Date(Math.floor(now.getTime() / ANSWERED_EVERY_MS) * ANSWERED_EVERY_MS).toISOString();
  const specs: JobSpec[] = [];
  for (const ws of await listAllWorkspaces()) {
    if (report) specs.push({ workspaceId: ws.id, type: "scheduled_report", payload: { slot: report }, once: true });
    for (const ch of await listChannels(ws.id)) {
      if (ch.status !== "active") continue;
      if (o.sync) specs.push({ workspaceId: ws.id, type: "sync_comments", payload: { channelId: ch.id } }, { workspaceId: ws.id, type: "check_answered", payload: { channelId: ch.id, slot: half }, once: true });
      if (nightly) specs.push({ workspaceId: ws.id, type: "refresh_channel", payload: { channelId: ch.id, slot: nightly }, once: true });
    }
  }
  return { added: (await enqueueJobs(specs)).length };
}
