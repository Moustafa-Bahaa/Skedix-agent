import type { ToolCall } from "@/modules/tools/engine";
import { belongsTogether } from "@/modules/tools/scope";
import { isRefusal, type Risk, type ToolResult } from "@/modules/tools/tool";
import { log } from "@/shared/log";
import { storable } from "@/shared/text";
import type { ToolCallRow } from "@/shared/types";
import { check, db } from "./db";

/** The tool_executions table (migration 0008): every tool call, whether it ran, was refused or failed. */

const DEAD_AFTER_MS = 10 * 60_000;
const KEEP_DAYS = 30;

const table = () => db().from("tool_executions");
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

const about = (c: ToolCall, risk: Risk | null) => ({
  workspace_id: c.scope.ws.id,
  // A conversation that isn't this workspace's is not written under its name.
  conversation_id: belongsTogether(c.scope) ? c.scope.conv.id : null,
  agent_execution_id: c.run?.id ?? null,
  tool: storable(c.tool).slice(0, 100),
  risk,
});

const ending = (r: ToolResult) => ({
  status: r.ok ? "succeeded" : isRefusal(r.error) ? "refused" : "failed",
  stage: r.ok ? "result" : r.error.stage,
  error_code: r.ok ? null : r.error.code,
  error: r.ok ? null : storable(r.error.message).slice(0, 500),
  detail: r.ok ? storable(r.detail).slice(0, 200) : null,
  ms: r.ms,
  finished_at: new Date().toISOString(),
});

/** Puts a call on record before it acts. Null when that failed. */
export async function openToolCall(c: ToolCall, risk: Risk): Promise<string | null> {
  try {
    return (check(await table().insert({ ...about(c, risk), stage: "execution" }).select("id").single()) as { id: string }).id;
  } catch (err) {
    log.error(`[tool] ${c.tool} not recorded:`, err);
    return null;
  }
}

/** The call is over by now, so a failure to write it down is only logged. */
export async function closeToolCall(id: string, r: ToolResult) {
  await Promise.resolve(table().update(ending(r)).eq("id", id)).then(check).catch((err) => log.error(`[tool] ending of ${r.tool} (${id}) not recorded:`, err));
}

/** Records a call that is already over: it only read something, or never got to act. */
export async function recordToolCall(c: ToolCall, risk: Risk | null, r: ToolResult) {
  await Promise.resolve(table().insert({ ...about(c, risk), ...ending(r) })).then(check).catch((err) => log.error(`[tool] ${c.tool} not recorded:`, err));
}

/** The calls one run made, in order. */
export async function toolCallsOf(workspaceId: string, executionId: string): Promise<ToolCallRow[]> {
  return check(await table().select("*").eq("workspace_id", workspaceId).eq("agent_execution_id", executionId).order("created_at").limit(100)) as ToolCallRow[];
}

/** Marks calls that were cut off, and drops old records. */
export async function tidyToolCalls(): Promise<{ interrupted: number }> {
  const rows = check(
    await table().update({ status: "interrupted", finished_at: new Date().toISOString() }).eq("status", "running").lt("created_at", ago(DEAD_AFTER_MS)).select("id"),
  ) as { id: string }[];
  check(await table().delete().lt("created_at", ago(KEEP_DAYS * 86400_000)));
  return { interrupted: rows.length };
}
