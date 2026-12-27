import type { AgentTask } from "@/modules/agent/context";
import type { RunState } from "@/modules/agent/state";
import type { Failure } from "@/modules/events/failures";
import { log } from "@/shared/log";
import { storable } from "@/shared/text";
import type { ExecutionRow } from "@/shared/types";
import { check, db } from "./db";

/** The agent_executions table (migration 0007): what each agent run did, and how it ended. */

/** No route runs longer than 300s: a run still open after this was cut off. */
const DEAD_AFTER_MS = 10 * 60_000;
const KEEP_DAYS = 30;

const table = () => db().from("agent_executions");
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

/**
 * Opens the record of a run. Null when it can't be written: the run goes on, but nothing it
 * does may be seen by others (see modules/agent/authorize.ts).
 */
export async function beginExecution(task: AgentTask): Promise<string | null> {
  try {
    const row = check(
      await table().insert({ workspace_id: task.ws.id, conversation_id: task.conv.id, message_id: task.msg.id, task: task.type }).select("id").single(),
    ) as { id: string };
    return row.id;
  } catch (err) {
    log.error(`[agent] run on conversation ${task.conv.id} not recorded:`, err);
    return null;
  }
}

const progress = (s: RunState) => ({
  stage: s.stage,
  steps: s.steps.map((x) => ({ ...x, why: storable(x.why), ...(x.detail ? { detail: storable(x.detail) } : {}) })),
  model_calls: s.modelCalls,
  input_tokens: s.inputTokens,
  output_tokens: s.outputTokens,
});

/** Writes down how far a run is. `ok` false: it isn't on record. `cancelled`: someone asked it to stop. */
export async function saveExecution(id: string | null, state: RunState): Promise<{ ok: boolean; cancelled: boolean }> {
  if (!id) return { ok: false, cancelled: false };
  try {
    const rows = check(await table().update(progress(state)).eq("id", id).eq("status", "running").select("cancel_requested")) as { cancel_requested: boolean }[];
    return { ok: rows.length === 1, cancelled: rows[0]?.cancel_requested ?? false };
  } catch (err) {
    log.error(`[agent] progress of ${id} not recorded:`, err);
    return { ok: false, cancelled: false };
  }
}

/** Closes the record. The work is done by now, so a failure here is only logged. */
export async function endExecution(id: string | null, state: RunState, failure: Failure | null) {
  if (!id || !state.end) return;
  const { ending, outcome, reason } = state.end;
  try {
    check(
      await table()
        .update({
          ...progress(state),
          status: ending,
          outcome,
          reason: storable(reason).slice(0, 500),
          error: failure ? storable(failure.message) : null,
          error_kind: failure?.kind ?? null,
          finished_at: new Date().toISOString(),
        })
        .eq("id", id),
    );
  } catch (err) {
    log.error(`[agent] ending of ${id} (${ending}) not recorded:`, err);
  }
}

/** Asks a run to stop at its next step. False when it is over, or not this workspace's. */
export async function cancelExecution(workspaceId: string, id: string): Promise<boolean> {
  const rows = check(
    await table().update({ cancel_requested: true }).eq("workspace_id", workspaceId).eq("id", id).eq("status", "running").select("id"),
  ) as { id: string }[];
  return rows.length > 0;
}

/** The workspace's runs, newest first. */
export async function listExecutions(workspaceId: string, f: { status?: string[]; conversationId?: string; limit?: number } = {}): Promise<ExecutionRow[]> {
  let q = table().select("*").eq("workspace_id", workspaceId).order("created_at", { ascending: false }).limit(f.limit ?? 50);
  if (f.status) q = q.in("status", f.status);
  if (f.conversationId) q = q.eq("conversation_id", f.conversationId);
  return check(await q) as ExecutionRow[];
}

export async function findExecution(workspaceId: string, id: string): Promise<ExecutionRow | null> {
  return check(await table().select("*").eq("workspace_id", workspaceId).eq("id", id).maybeSingle()) as ExecutionRow | null;
}

/** Marks runs that were cut off (their conversations go back to the queue by themselves), and drops old records. */
export async function tidyExecutions(): Promise<{ interrupted: number }> {
  const rows = check(
    await table()
      .update({ status: "interrupted", outcome: "interrupted", reason: "the run was cut off", finished_at: new Date().toISOString() })
      .eq("status", "running")
      .lt("created_at", ago(DEAD_AFTER_MS))
      .select("id"),
  ) as { id: string }[];
  check(await table().delete().lt("created_at", ago(KEEP_DAYS * 86400_000)));
  return { interrupted: rows.length };
}
