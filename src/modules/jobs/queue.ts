import { dropJob, insertJobs } from "@/lib/job-store";
import { log } from "@/shared/log";
import type { JobRow } from "@/shared/types";
import { jobRow, type JobSpec, type JobTypeName } from "./job";

/** Adding work. Anyone may; only modules/jobs/worker.ts runs it. */

/** Adds jobs in one go. The same work asked for twice is one job. Returns the new ones. */
export const enqueueJobs = (specs: JobSpec[]): Promise<JobRow[]> => insertJobs(specs.map((s) => jobRow(s)));

/**
 * For work that has a slower safety net without its job (the daily run): a job that can't be
 * written is logged, and never stops what the caller was doing.
 */
export async function enqueueQuietly<T extends JobTypeName>(spec: JobSpec<T>): Promise<void> {
  await enqueueJobs([spec as JobSpec]).catch((err) => log.error(`[jobs] ${spec.type} not queued:`, err));
}

export async function dropQuietly<T extends JobTypeName>(spec: JobSpec<T>): Promise<void> {
  await dropJob(jobRow(spec).dedupe_key).catch((err) => log.error(`[jobs] ${spec.type} not dropped:`, err));
}
