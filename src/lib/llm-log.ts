import type { FailureKind } from "@/modules/events/failures";
import { currentTrace, log } from "@/shared/log";
import type { LlmCallRow } from "@/shared/types";
import { check, db } from "./db";

/** The llm_calls table (migration 0013): how long each model call took, what it used and how it ended. Never its words. */

const KEEP_DAYS = 30;
const table = () => db().from("llm_calls");

export interface LlmCall extends Pick<LlmCallRow, "purpose" | "provider" | "model" | "status" | "ms" | "input_tokens" | "output_tokens"> {
  error_kind: FailureKind | null;
}

/** Never throws: an answer that was paid for must not be lost over its record. */
export async function recordLlmCall(c: LlmCall): Promise<void> {
  const { error_kind, input_tokens, output_tokens, ...rest } = c;
  log[c.status === "ok" || c.status === "cancelled" ? "info" : "warn"]("[llm] call", { ...rest, kind: error_kind, input: input_tokens, output: output_tokens });
  const t = currentTrace();
  if (!t?.workspace) return; // nobody's work on record: the log line is all there is
  try {
    check(await table().insert({ ...c, workspace_id: t.workspace, agent_execution_id: t.execution ?? null, trace_id: t.id }));
  } catch (err) {
    log.error("[llm] call not recorded:", err);
  }
}

export async function purgeLlmCalls() {
  check(await table().delete().lt("created_at", new Date(Date.now() - KEEP_DAYS * 86400_000).toISOString()));
}
