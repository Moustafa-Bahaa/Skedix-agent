import { listChannels } from "@/lib/db";
import { claimSyncOf, syncAskedSince } from "@/lib/job-store";
import type { WorkspaceRow } from "@/shared/types";
import { enqueueJobs } from "./queue";
import { HANDLERS } from "./handlers";
import { runJobs } from "./worker";

/** The scheduler calls every 5 minutes. With nothing for this long, it missed a call. */
export const SCHEDULER_LATE_MS = 8 * 60_000;

/**
 * An open inbox shows what the database holds, and the scheduler fills it. Only when the scheduler
 * is late does the inbox ask for the platform to be read, through the same queue: one open job for a
 * channel and one running in a workspace, however many tabs and servers ask, and a lease that runs
 * out if whoever took it is cut off. It takes this workspace's own sync only: never another's work, and
 * none of the heavy kinds, which wait for the scheduler.
 */
export async function refreshFromPlatform(ws: WorkspaceRow, deadline = Date.now() + 45_000): Promise<{ state: "fresh" | "read" }> {
  if (await syncAskedSince(ws.id, new Date(Date.now() - SCHEDULER_LATE_MS).toISOString())) return { state: "fresh" };
  const active = (await listChannels(ws.id)).filter((ch) => ch.status === "active");
  if (!active.length) return { state: "fresh" };
  await enqueueJobs(active.map((ch) => ({ workspaceId: ws.id, type: "sync_comments" as const, payload: { channelId: ch.id } })));
  await runJobs(deadline, HANDLERS, (worker, _limit, lease) => claimSyncOf(ws.id, worker, lease));
  return { state: "read" };
}
