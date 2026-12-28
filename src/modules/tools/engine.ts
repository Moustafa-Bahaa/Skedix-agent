import { closeToolCall, openToolCall, recordToolCall } from "@/lib/tool-log";
import { claimApproval } from "@/modules/approvals/grants";
import { classifyFailure } from "@/modules/events/failures";
import { unlessAborted } from "@/shared/abort";
import { log } from "@/shared/log";
import { authorize } from "./gate";
import type { ToolRegistry } from "./registry";
import { belongsTogether, type ToolScope } from "./scope";
import { isRefusal, type AnyTool, type CallStage, type Done, type Permission, type ToolErrorCode, type ToolResult } from "./tool";

export interface ToolCall {
  tool: string;
  input: unknown;
  scope: ToolScope;
  /** What the caller may do. Set by our own code for each kind of task, never by the model. */
  granted: ReadonlySet<Permission>;
  /** The agent run this is part of, and whether that run is on record. Null: called on its own. */
  run?: { id: string | null; onRecord: boolean } | null;
  /** A person's approval of exactly this action. Checked and used up here; only modules/approvals passes one. */
  approvalId?: string;
  /** Whoever carries that approval out. Null: a job. */
  executor?: string | null;
  /** Stops the call before it starts to act. Low risk work is also dropped half way. */
  signal?: AbortSignal;
}

/** Ends a call early, with the reason for the caller. */
class Halt extends Error {
  constructor(
    readonly code: ToolErrorCode,
    message: string,
  ) {
    super(message);
  }
}

/**
 * The only way a tool runs:
 *
 *   lookup -> input -> permission -> policy -> approval -> execution -> result -> record
 *
 * Never throws: a refusal or a fault comes back as a structured error, and is on record too.
 * It knows no tool by name.
 */
export async function executeTool(registry: ToolRegistry, call: ToolCall): Promise<ToolResult> {
  const started = Date.now();
  const signal = call.signal ?? new AbortController().signal;
  const { scope } = call;
  let stage: CallStage = "lookup";
  let tool: AnyTool | null = null;
  let input: unknown;
  let recordId: string | null = null;
  let approval: ToolScope["approval"] = null;
  let verdict: string | undefined;
  let result: ToolResult;

  try {
    tool = registry.get(call.tool);
    if (!tool) throw new Halt("unknown_tool", "there is no such tool");

    stage = "input";
    const parsed = tool.input.safeParse(call.input);
    if (!parsed.success) throw new Halt("invalid_input", parsed.error.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; "));
    input = parsed.data;

    stage = "permission";
    if (!belongsTogether(scope)) throw new Halt("wrong_workspace", "the conversation, its channel and the workspace don't belong together");
    const missing = tool.permissions.filter((p) => !call.granted.has(p));
    if (missing.length) throw new Halt("permission_denied", `needs ${missing.join(", ")}`);
    const unfit = tool.unfit?.(scope);
    if (unfit) throw new Halt("not_applicable", unfit);

    stage = "policy";
    if (tool.risk === "high" && call.run && !call.run.onRecord) throw new Halt("not_recorded", "this run could not be recorded, so nothing is sent by itself");
    const v = await authorize(tool, scope, input);
    verdict = v.verdict;
    if (v.verdict === "deny") throw new Halt("policy_denied", v.reason);

    stage = "approval";
    if (call.approvalId) {
      const c = await claimApproval(call.approvalId, scope, tool.name, input, call.executor ?? null);
      if (!c.ok) throw new Halt("approval_required", c.reason);
      approval = { id: c.approval.id, by: c.approval.decided_by, draftId: c.approval.draft_id, author: c.approval.created_by ?? null, executor: call.executor ?? null };
    } else if (v.verdict === "ask") throw new Halt("approval_required", v.reason);
    else if (tool.approval === "always") throw new Halt("approval_required", "a person must approve this");

    stage = "execution";
    if (tool.risk !== "low") {
      recordId = await openToolCall(call, tool.risk);
      if (!recordId && tool.risk === "high") throw new Halt("not_recorded", "this could not be recorded, so it was not done");
    }
    if (signal.aborted) throw new Halt("cancelled", "stopped before it started");
    const work = tool.run({ ...scope, approval, runId: call.run?.id ?? null }, input, signal);
    const done: Done<unknown> = tool.risk === "low" ? await unlessAborted(work, signal) : await work; // acting is never abandoned: its outcome would be unknown

    stage = "result";
    const output = tool.output.safeParse(done.output);
    if (!output.success) throw new Halt("invalid_output", `unexpected result: ${output.error.issues.map((i) => i.path.join(".") || "output").join(", ")}`);
    // Why it was allowed belongs on the record as much as why something was not.
    const detail = tool.risk === "high" ? `${done.detail} (${approval ? `approval ${approval.id.slice(0, 8)}` : v.reason})` : done.detail;
    result = { tool: tool.name, ms: Date.now() - started, ok: true, input, output: output.data, detail, outcome: done.outcome ?? "done", model: done.model, usage: done.usage };
  } catch (err) {
    const base = { tool: call.tool, ms: Date.now() - started, ok: false as const, input };
    const halt = err instanceof Halt ? err : signal.aborted && err === signal.reason ? new Halt("cancelled", "stopped before it finished") : null;
    if (halt) {
      const retryable = halt.code === "not_recorded" || halt.code === "cancelled";
      result = { ...base, error: { code: halt.code, stage, message: halt.message.slice(0, 500), kind: null, retryable } };
    } else {
      const f = classifyFailure(err);
      result = { ...base, error: { code: "execution_failed", stage, message: f.message, kind: f.kind, retryable: f.retryable, cause: err } };
    }
  }
  if (approval) result.approvalUsed = true;
  await (recordId ? closeToolCall(recordId, result) : recordToolCall(call, tool?.risk ?? null, result));
  // Details and error messages can contain customer or provider text. Log only metadata.
  log[result.ok || isRefusal(result.error) ? "info" : "warn"]("[tool] finished", {
    tool: tool?.name ?? "unknown", risk: tool?.risk, ok: result.ok, ms: result.ms, policy: verdict, approval: approval?.id, record: recordId,
    ...(result.ok ? { outcome: result.outcome } : { stage: result.error.stage, code: result.error.code, error_kind: result.error.kind, retryable: result.error.retryable }),
  });
  return result;
}
