import { listAllWorkspaces } from "@/lib/db";
import { syncAll } from "@/lib/sync";
import { runWeeklyReportIfDue } from "@/modules/analytics/weekly-report";
import { applyDeletions } from "@/modules/events/deletions";
import { classifyFailure } from "@/modules/events/failures";
import { DatabaseError } from "@/shared/errors";
import { log } from "@/shared/log";
import { enqueueDue } from "./schedule";
import { runJobs } from "./worker";

/**
 * The once a day call, in case the other scheduler is not running: what is due by the clock,
 * and whatever waits to be tried again.
 */
export async function dailyTick(deadline: number) {
  await eraseDeleted(deadline);
  try {
    const { added } = await enqueueDue({ sync: false });
    return { added, ...(await runJobs(deadline)) };
  } catch (err) {
    const f = classifyFailure(err);
    log.error("[jobs] not available, writing the report directly", undefined, { error_kind: f.kind, retryable: f.retryable });
    const direct: Record<string, unknown> = {};
    for (const ws of await listAllWorkspaces()) direct[ws.slug] = await runWeeklyReportIfDue(ws).catch((err: unknown) => {
      const f = classifyFailure(err);
      log.error("[jobs] direct report failed", undefined, { workspace: ws.id, error_kind: f.kind, retryable: f.retryable });
      return { error: f.kind };
    });
    return { direct };
  }
}

/** Messages people unsent that could not be erased at once. First, and apart from everything else: it depends on no job. */
const eraseDeleted = (deadline: number) =>
  applyDeletions(Math.min(deadline, Date.now() + 15_000)).catch((err) => {
    const f = classifyFailure(err);
    log.error("[deletions] not looked at", undefined, { error_kind: f.kind, retryable: f.retryable });
  });

/** The table or its functions don't exist: PostgREST's words for it, and Postgres's. */
const noJobs = (err: unknown) => err instanceof DatabaseError && ["PGRST202", "PGRST205", "42P01", "42883"].includes(err.code ?? "");

/** One call of the scheduler: write down what is due, then work until the time is up. */
export async function tick(deadline: number) {
  await eraseDeleted(deadline);
  try {
    const { added } = await enqueueDue({ sync: true });
    return { added, ...(await runJobs(deadline)) };
  } catch (err) {
    // Reading comments must not depend on the jobs table: without it, do what was always done. With it, a
    // moment's trouble waits for the next call: a run outside the queue could overlap one that is under way.
    if (!noJobs(err)) throw err;
    const f = classifyFailure(err);
    log.error("[jobs] not available, syncing directly", undefined, { error_kind: f.kind, retryable: f.retryable });
    return { direct: await syncAll(deadline) };
  }
}
