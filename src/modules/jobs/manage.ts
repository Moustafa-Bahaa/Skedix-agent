import { logAction } from "@/lib/db";
import { cancelJobRow, findJob, listJobs, reviveJob } from "@/lib/job-store";
import { ConflictError, NotFoundError } from "@/shared/errors";
import { log } from "@/shared/log";
import { isUuid } from "@/shared/text";
import type { JobRow, JobStatus, WorkspaceRow } from "@/shared/types";

/** What people do with their workspace's jobs. */

export const jobsOf = (ws: WorkspaceRow, status: JobStatus | null) => listJobs(ws.id, status);

async function change(ws: WorkspaceRow, id: string, actor: string, kind: string, run: () => Promise<JobRow | null>, no: string) {
  if (!isUuid(id) || !(await findJob(ws.id, id))) throw new NotFoundError();
  const job = await run();
  if (!job) throw new ConflictError(no);
  await logAction(ws, kind, id, { actor, type: job.type }).catch((e) => log.error("[audit]", e));
  return job;
}

/** Tries a failed job again, from the start. It runs with the next call of the scheduler. */
export const retryJob = (ws: WorkspaceRow, id: string, actor: string) =>
  change(ws, id, actor, "job_retried", () => reviveJob(ws.id, id), "المهمة دي مش واقفة، أو نفس الشغل مستني دوره بالفعل");

export const cancelJob = (ws: WorkspaceRow, id: string, actor: string) => change(ws, id, actor, "job_cancelled", () => cancelJobRow(ws.id, id), "المهمة دي خلصت خلاص");
