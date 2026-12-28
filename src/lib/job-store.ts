import type { JobRow, JobStatus } from "@/shared/types";
import { check, db } from "./db";
import { everyPage } from "./metrics-store";

/**
 * The jobs table (migration 0011). Taking a job is one SQL statement in the database, so two
 * workers never get the same one; ending it names the worker that holds it, so one that lost
 * its lease can't overwrite what came after.
 */

const table = () => db().from("jobs");
const ago = (days: number) => new Date(Date.now() - days * 86400_000).toISOString();

/** Returns the ones that are new. */
export async function insertJobs(rows: object[]): Promise<JobRow[]> {
  return rows.length ? (check(await db().rpc("enqueue_jobs", { p_jobs: rows })) as JobRow[]) : [];
}

export async function claimJobs(worker: string, limit: number, leaseSeconds: number): Promise<JobRow[]> {
  return check(await db().rpc("claim_jobs", { p_worker: worker, p_limit: limit, p_lease_seconds: leaseSeconds })) as JobRow[];
}

/**
 * Takes this workspace's own waiting sync, and nothing else: what an open inbox may do. claim_jobs hands
 * out whatever is due, of anybody. The same rules hold, because the database keeps them: a job is taken only
 * from "queued", and a second running one with its concurrency key is refused (jobs_running_idx).
 */
export async function claimSyncOf(workspaceId: string, worker: string, leaseSeconds: number): Promise<JobRow[]> {
  const mine = (status: JobStatus) => table().select("*").eq("workspace_id", workspaceId).eq("type", "sync_comments").eq("status", status);
  const now = new Date().toISOString();
  for (const j of check(await mine("running").lt("lease_until", now)) as JobRow[]) {
    // Its worker is gone. As in claim_jobs.
    const over = j.cancel_requested || j.attempts >= j.max_attempts;
    const status = j.cancel_requested ? "cancelled" : over ? "failed" : "queued";
    const history = [...j.history, { n: j.attempts, at: now, outcome: "interrupted" }];
    check(await table().update({ status, finished_at: over ? now : null, error: "the worker was cut off", error_kind: "interrupted", locked_by: null, lease_until: null, run_at: now, history }).eq("id", j.id).eq("status", "running").eq("locked_by", j.locked_by!));
  }
  for (const j of check(await mine("queued").lte("run_at", now).order("run_at")) as JobRow[]) {
    const res = await table()
      .update({ status: "running", attempts: j.attempts + 1, locked_by: worker, lease_until: new Date(Date.now() + leaseSeconds * 1000).toISOString() })
      .eq("id", j.id).eq("status", "queued").eq("attempts", j.attempts).select("*");
    if (res.error?.code === "23505") return []; // other heavy work of this workspace is under way
    const [got] = check(res) as JobRow[];
    if (got) return [got];
  }
  return [];
}

type Ending = Pick<JobRow, "status" | "history"> & Partial<Pick<JobRow, "run_at" | "result" | "error" | "error_kind" | "finished_at">>;

/** False when this worker no longer holds the job, or (with `unlessCancelled`) someone asked to stop it. */
export async function settleJob(j: JobRow, patch: Ending, o: { unlessCancelled?: boolean } = {}): Promise<boolean> {
  let q = table().update({ ...patch, locked_by: null, lease_until: null }).eq("id", j.id).eq("status", "running").eq("locked_by", j.locked_by!);
  if (o.unlessCancelled) q = q.eq("cancel_requested", false);
  return (check(await q.select("id")) as { id: string }[]).length === 1;
}

export async function findJob(workspaceId: string, id: string): Promise<JobRow | null> {
  return check(await table().select("*").eq("workspace_id", workspaceId).eq("id", id).maybeSingle()) as JobRow | null;
}

export async function listJobs(workspaceId: string, status: JobStatus | null, limit = 100): Promise<JobRow[]> {
  let q = table().select("*").eq("workspace_id", workspaceId).order("created_at", { ascending: false }).limit(limit);
  if (status) q = q.eq("status", status);
  return check(await q) as JobRow[];
}

export type JobFacts = Pick<JobRow, "type" | "status" | "run_at" | "attempts" | "lease_until">;
/** What is waiting or running now, and what gave up lately. */
export async function listJobFacts(workspaceId: string, sinceIso: string): Promise<JobFacts[]> {
  const read = (statuses: string[], since?: string) =>
    everyPage<JobFacts>((from, to) => {
      const q = table().select("type,status,run_at,attempts,lease_until").eq("workspace_id", workspaceId).in("status", statuses);
      return (since ? q.gte("finished_at", since) : q).order("run_at").range(from, to);
    });
  return (await Promise.all([read(["queued", "running"]), read(["failed"], sinceIso)])).flat();
}

/** A waiting job ends at once; a running one is asked to stop and is not tried again. Null when it is over. */
export async function cancelJobRow(workspaceId: string, id: string): Promise<JobRow | null> {
  const own = (status: JobStatus, patch: object) => table().update(patch).eq("workspace_id", workspaceId).eq("id", id).eq("status", status).select("*");
  const [waiting] = check(await own("queued", { status: "cancelled", cancel_requested: true, finished_at: new Date().toISOString() })) as JobRow[];
  return waiting ?? (check(await own("running", { cancel_requested: true })) as JobRow[])[0] ?? null;
}

/** Ends a waiting job whose work was done another way. */
export async function dropJob(dedupeKey: string) {
  check(await table().update({ status: "cancelled", finished_at: new Date().toISOString() }).eq("dedupe_key", dedupeKey).eq("status", "queued"));
}

/** Gives a failed (or cancelled) job its tries back. Null when it isn't over, or the same work is waiting already. */
export async function reviveJob(workspaceId: string, id: string): Promise<JobRow | null> {
  const res = await table()
    .update({ status: "queued", attempts: 0, run_at: new Date().toISOString(), cancel_requested: false, finished_at: null })
    .eq("workspace_id", workspaceId)
    .eq("id", id)
    .in("status", ["failed", "cancelled"])
    .select("*");
  if (res.error?.code === "23505") return null;
  return (check(res) as JobRow[])[0] ?? null;
}

/** Whether anybody asked for this workspace's comments to be read since a time: the scheduler, or an open inbox. */
export async function syncAskedSince(workspaceId: string, sinceIso: string): Promise<boolean> {
  return (check(await table().select("id").eq("workspace_id", workspaceId).eq("type", "sync_comments").gte("created_at", sinceIso).limit(1)) as unknown[]).length > 0;
}

/** Channels the platform told us to leave alone for a while: their sync waits for its turn. */
export async function restingChannels(workspaceId: string): Promise<Set<string>> {
  const rows = check(
    await table().select("payload").eq("workspace_id", workspaceId).eq("type", "sync_comments").eq("status", "queued").eq("error_kind", "rate_limited").gt("run_at", new Date().toISOString()),
  ) as Pick<JobRow, "payload">[];
  return new Set(rows.map((r) => String(r.payload.channelId)));
}

/** Done jobs are kept for a few days, failed ones for a month. */
export async function purgeJobs() {
  check(await table().delete().in("status", ["succeeded", "cancelled"]).lt("finished_at", ago(3)));
  check(await table().delete().eq("status", "failed").lt("finished_at", ago(30)));
}
