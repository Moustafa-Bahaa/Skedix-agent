import { listAllWorkspaces } from "@/lib/db";
import { syncAll } from "@/lib/sync";
import { runWeeklyReportIfDue } from "@/modules/analytics/weekly-report";
import { log } from "@/shared/log";
import { enqueueDue } from "./schedule";
import { runJobs } from "./worker";

/**
 * The once a day call, in case the other scheduler is not running: what is due by the clock,
 * and whatever waits to be tried again.
 */
export async function dailyTick(deadline: number) {
  try {
    const { added } = await enqueueDue({ sync: false });
    return { added, ...(await runJobs(deadline)) };
  } catch (err) {
    log.error("[jobs] not available, writing the report directly:", err);
    const direct: Record<string, unknown> = {};
    for (const ws of await listAllWorkspaces()) direct[ws.slug] = await runWeeklyReportIfDue(ws).catch((e: Error) => ({ error: e.message }));
    return { direct };
  }
}

/** One call of the scheduler: write down what is due, then work until the time is up. */
export async function tick(deadline: number) {
  try {
    const { added } = await enqueueDue({ sync: true });
    return { added, ...(await runJobs(deadline)) };
  } catch (err) {
    // Reading comments must not depend on the jobs table: without it, do what was always done.
    log.error("[jobs] not available, syncing directly:", err);
    return { direct: await syncAll(deadline) };
  }
}
