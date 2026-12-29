import { randomUUID } from "node:crypto";
import { getWorkspace } from "@/lib/db";
import { claimJobs, settleJob } from "@/lib/job-store";
import { classifyFailure } from "@/modules/events/failures";
import { inTrace, log } from "@/shared/log";
import { storable } from "@/shared/text";
import type { JobRow } from "@/shared/types";
import { HANDLERS } from "./handlers";
import { isJobType, JOB_TYPES, JobError, LEASE_SECONDS, mayRetry, retryDelay, type JobTypeName } from "./job";

/**
 * The worker. It lives as long as the call that started it: it takes jobs until none is due
 * or its time is nearly up, and then ends. Nothing is kept in memory between calls; a worker
 * that is cut off leaves an expired lease behind, and the next one takes the job back.
 */

/** Jobs at once in one worker. Heavy ones of the same workspace still wait for each other. */
const PARALLEL = 3;
/** With less time than this left, a new job would only be cut off. */
const MIN_TIME_MS = 8_000;
const KEEP_HISTORY = 20;

export interface WorkSummary {
  ran: number;
  succeeded: number;
  retried: number;
  failed: number;
}

/** `claim`: which jobs it may take. The scheduler's worker takes any that is due. */
export async function runJobs(deadline: number, handlers: typeof HANDLERS = HANDLERS, claim: typeof claimJobs = claimJobs): Promise<WorkSummary> {
  const worker = randomUUID();
  const sum: WorkSummary = { ran: 0, succeeded: 0, retried: 0, failed: 0 };
  const running = new Set<Promise<void>>();
  const timeLeft = () => deadline - Date.now() > MIN_TIME_MS;
  while (timeLeft()) {
    const got = running.size < PARALLEL ? await claim(worker, PARALLEL - running.size, LEASE_SECONDS).catch(orWait(running)) : [];
    for (const job of got) {
      sum.ran++;
      const p: Promise<void> = runOne(job, deadline, handlers)
        .then((how) => void (how && sum[how]++))
        .finally(() => running.delete(p));
      running.add(p);
    }
    if (!running.size) break; // nothing due
    await Promise.race(running); // one ending may let another of its workspace start
  }
  await Promise.all(running);
  return sum;
}

/** Work under way must be finished and recorded, even if no more can be taken. */
const orWait = (running: Set<unknown>) => (err: unknown): JobRow[] => {
  if (!running.size) throw err;
  const f = classifyFailure(err);
  log.error("[jobs] no more could be taken", undefined, { error_kind: f.kind, retryable: f.retryable });
  return [];
};

async function runOne(job: JobRow, deadline: number, handlers: typeof HANDLERS) {
  return inTrace({ workspace: job.workspace_id, job: job.id }, async () => {
    const started = Date.now();
    const how = await attempt(job, deadline, handlers);
    log.info("[jobs] finished", { type: isJobType(job.type) ? job.type : "unknown", how: how ?? "not settled", try: job.attempts, ms: Date.now() - started, waited_ms: started - Date.parse(job.run_at) });
    return how;
  });
}

async function attempt(job: JobRow, deadline: number, handlers: typeof HANDLERS): Promise<"succeeded" | "retried" | "failed" | null> {
  const started = Date.now();
  const tried = (outcome: string, error?: string) => [...job.history, { n: job.attempts, at: new Date(started).toISOString(), ms: Date.now() - started, outcome, ...(error ? { error } : {}) }].slice(-KEEP_HISTORY);
  const finished_at = () => new Date().toISOString();
  try {
    const result = await perform(job, deadline, handlers);
    // Done is done, even if someone asked to stop it meanwhile.
    const held = await settleJob(job, { status: "succeeded", result: result === undefined ? null : result, error: null, error_kind: null, finished_at: finished_at(), history: tried("succeeded") });
    if (!held) log.error("[jobs] finished after lease expired", undefined, { type: isJobType(job.type) ? job.type : "unknown" });
    return "succeeded";
  } catch (err) {
    const f = err instanceof JobError ? err.failure : classifyFailure(err);
    const error = storable(f.message).slice(0, 500);
    // Error text belongs in the workspace-scoped record, not shared telemetry.
    log.error("[jobs] attempt failed", undefined, { type: isJobType(job.type) ? job.type : "unknown", try: job.attempts, max_attempts: job.max_attempts, error_kind: f.kind, retryable: f.retryable });
    try {
      if (mayRetry(job, f)) {
        const run_at = new Date(Date.now() + retryDelay(job.type as JobTypeName, job.attempts, f, Math.random())).toISOString();
        if (await settleJob(job, { status: "queued", run_at, error, error_kind: f.kind, history: tried("retry", error) }, { unlessCancelled: true })) return "retried";
        await settleJob(job, { status: "cancelled", error, error_kind: f.kind, finished_at: finished_at(), history: tried("cancelled", error) });
        return null;
      }
      await settleJob(job, { status: "failed", error, error_kind: f.kind, finished_at: finished_at(), history: tried("failed", error) });
      return "failed";
    } catch (dbErr) {
      const f = classifyFailure(dbErr);
      log.error("[jobs] ending not recorded", undefined, { error_kind: f.kind, retryable: f.retryable });
      return null;
    }
  }
}

/** Runs the handler with a payload that is checked again: the row may be from an older version of the code. */
async function perform(job: JobRow, deadline: number, handlers: typeof HANDLERS): Promise<unknown> {
  const never = (message: string) => new JobError({ kind: "invalid", retryable: false, message });
  if (!isJobType(job.type)) throw never(`there is no job type "${job.type}"`);
  const payload = JOB_TYPES[job.type].payload.safeParse(job.payload);
  if (!payload.success) throw never("the payload doesn't fit this type");
  const ws = await getWorkspace(job.workspace_id);
  if (!ws) throw never("the workspace is gone");
  const run = handlers[job.type] as (w: typeof ws, p: unknown, o: { deadline: number }) => Promise<unknown>;
  return run(ws, payload.data, { deadline });
}
