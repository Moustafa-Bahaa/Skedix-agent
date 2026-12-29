import { beginExecution, endExecution, saveExecution } from "@/lib/agent-log";
import { updateConversation } from "@/lib/db";
import { patchWork, StaleWorkError, workState } from "@/lib/message-work";
import { REASON } from "@/modules/conversations/rules";
import { classifyFailure } from "@/modules/events/failures";
import { tools } from "@/modules/tools/catalog";
import { executeTool } from "@/modules/tools/engine";
import type { ToolRegistry } from "@/modules/tools/registry";
import { isRefusal, type Permission } from "@/modules/tools/tool";
import { unlessAborted } from "@/shared/abort";
import { inTrace, log, reason } from "@/shared/log";
import { assertTogether, buildContext, scopeOf, type AgentTask, type RunContext } from "./context";
import { permissionsFor } from "./permissions";
import { PLANNERS } from "./planners";
import { advance, finish, keepDecision, LIMITS, newState, overLimit, overModelLimit, repeats, type Limits, type RunState, type Step, type StepRecord } from "./state";
import { THOUGHTS } from "./thoughts";

/**
 * Runs one task from start to one explicit ending (state.ts, ENDINGS):
 *
 *   build context -> [ decide -> think or act -> evaluate ] -> ending
 *
 * The planner decides, tools act (modules/tools), the model only thinks. This file owns the
 * order, the limits, cancellation and the record (agent_executions). It knows nothing about
 * comments, and no tool by name.
 */

/** Stops a run for a reason that is not an error in the work itself. */
class Stop extends Error {
  constructor(
    readonly ending: "timed_out" | "limit_reached" | "cancelled" | "yielded",
    message: string,
    /** The run is about a conversation that is no longer so. */
    readonly stale = false,
  ) {
    super(message);
  }
}

export interface RunOptions {
  limits?: Partial<Limits>;
  /** Stops the run at the next safe point. A reply already on its way is never cut off. */
  signal?: AbortSignal;
  /** The tools it may choose from. All of them by default. */
  registry?: ToolRegistry;
}

/** What stays the same through one run. */
interface Run {
  id: string | null;
  ctx: RunContext;
  state: RunState;
  limits: Limits;
  signal: AbortSignal;
  registry: ToolRegistry;
  granted: ReadonlySet<Permission>;
}

/**
 * Returns how it ended. Throws only for `failed` and `timed_out`, after marking the
 * conversation "error": the daily retry gives those another chance.
 */
export async function runAgent(task: AgentTask, o: RunOptions = {}): Promise<{ status: string; executionId: string | null }> {
  assertTogether(task); // before anything is written: an error may only mark a conversation of this workspace
  const executionId = await beginExecution(task);
  return inTrace({ workspace: task.ws.id, execution: executionId ?? undefined }, () => run(task, executionId, o));
}

async function run(task: AgentTask, executionId: string | null, o: RunOptions): Promise<{ status: string; executionId: string | null }> {
  const started = Date.now();
  const limits = { ...LIMITS, ...o.limits };
  const state = newState(task.type);
  log.info("[agent] started", { task: task.type, conversation: task.conv.id, message: task.msg.id, on_record: Boolean(executionId) });
  const timer = new AbortController();
  const timeout = setTimeout(() => timer.abort(new Stop("timed_out", `took longer than ${limits.timeoutMs / 1000}s`)), limits.timeoutMs);
  const onCancel = () => timer.abort(new Stop("cancelled", "stopped by the caller"));
  o.signal?.addEventListener("abort", onCancel, { once: true });
  if (o.signal?.aborted) onCancel();

  let failure: unknown = null;
  try {
    advance(state, "building_context");
    const ctx = await buildContext(task);
    await loop(task, { id: executionId, ctx, state, limits, signal: timer.signal, registry: o.registry ?? tools, granted: permissionsFor(task) });
  } catch (err) {
    failure = await settle(task, state, err);
  } finally {
    clearTimeout(timeout);
    o.signal?.removeEventListener("abort", onCancel);
  }
  const failureInfo = failure ? classifyFailure(failure) : null;
  await endExecution(executionId, state, failureInfo);
  // Reasons may contain provider errors or workspace text. Keep them out of shared logs.
  log[failure ? "warn" : "info"]("[agent] finished", {
    ending: state.end!.ending, outcome: state.end!.outcome, ms: Date.now() - started, steps: state.steps.length, model_calls: state.modelCalls, input: state.inputTokens, output: state.outputTokens,
    error_kind: failureInfo?.kind, retryable: failureInfo?.retryable,
  });
  if (failure) throw failure;
  return { status: state.end!.outcome, executionId };
}

async function loop(task: AgentTask, run: Run) {
  const { ctx, state, limits, signal, registry } = run;
  const plan = PLANNERS[task.type];
  while (!state.end) {
    advance(state, "deciding");
    const step = plan(ctx, state.facts);
    // Work that is done ends as done, even if a stop came in at the last moment.
    if (step.do === "finish") {
      keepDecision(state, step);
      return finish(state, step.ending, step.outcome, step.why);
    }
    signal.throwIfAborted();
    if (state.cancelled) throw new Stop("cancelled", "stopped by a person");
    const asksModel = step.do === "think" || Boolean(registry.get(step.tool)?.usesModel);
    const limit = overLimit(state, limits) ?? (asksModel ? overModelLimit(state, limits) : null);
    if (limit) throw new Stop("limit_reached", `reached the limit of ${limit}`);
    if (repeats(state, step)) throw new Stop("limit_reached", `asked for the same step twice (${step.do === "think" ? step.what : step.tool})`);
    await stillCurrent(ctx);
    state.iterations++;
    await perform(run, step, asksModel);
  }
}

/** A private chat that moved on, or a message that was deleted: nothing more is asked, saved or sent for it. */
async function stillCurrent({ work }: RunContext) {
  if (!work) return;
  const now = await workState(work);
  if (now !== "ready") throw new Stop("yielded", `the conversation moved on: ${now}`, true);
}

async function perform(run: Run, step: Exclude<Step, { do: "finish" }>, asksModel: boolean) {
  const { state, ctx } = run;
  const started = Date.now();
  const record: StepRecord = {
    n: state.iterations, do: step.do, name: step.do === "think" ? step.what : step.tool, why: step.why.slice(0, 200), status: "running", at: new Date(started).toISOString(),
  };
  state.steps.push(record);
  advance(state, step.do === "think" ? "thinking" : "acting");
  if (asksModel) state.modelCalls++;
  try {
    if (step.do === "think") await think(run, step.what, record);
    else await act(run, step, record);
    if (record.status === "running") record.status = "ok";
  } catch (err) {
    record.status = "failed";
    throw err;
  } finally {
    record.ms = Date.now() - started;
  }
  // The model takes seconds: the owner may have answered in the meantime.
  if (asksModel && (await ctx.ownerActed())) throw new Stop("yielded", "the owner answered or closed it meanwhile");
  advance(state, "evaluating");
  state.cancelled = (await saveExecution(run.id, state)).cancelled;
}

function countTokens(state: RunState, record: StepRecord, r: { model?: string; usage?: { input_tokens: number; output_tokens: number } }) {
  if (!r.usage) return;
  state.inputTokens += r.usage.input_tokens;
  state.outputTokens += r.usage.output_tokens;
  record.model = r.model;
  record.tokens = r.usage.input_tokens + r.usage.output_tokens;
}

async function think({ ctx, state, signal }: Run, what: keyof typeof THOUGHTS, record: StepRecord) {
  const r = await unlessAborted(THOUGHTS[what](scopeOf(ctx, state.facts), signal), signal);
  countTokens(state, record, r);
  await stillCurrent(ctx);
  const learned = await r.learn();
  Object.assign(state.facts, learned.facts);
  record.detail = learned.detail.slice(0, 200);
}

async function act({ id, ctx, state, signal, registry, granted }: Run, step: Extract<Step, { do: "use_tool" }>, record: StepRecord) {
  let onRecord = Boolean(id);
  if (registry.get(step.tool)?.risk === "high") {
    // On record before it happens; and this is the last moment to stop it.
    const saved = await saveExecution(id, state);
    if (saved.cancelled) throw new Stop("cancelled", "stopped by a person");
    onRecord = saved.ok;
  }
  const r = await executeTool(registry, { tool: step.tool, input: step.input, scope: scopeOf(ctx, state.facts), granted, run: { id, onRecord }, signal });
  record.detail = (r.ok ? r.detail : `${r.error.code}: ${r.error.message}`).slice(0, 200);
  if (r.ok) countTokens(state, record, r);
  else if (isRefusal(r.error)) record.status = "denied";
  else {
    if (r.error.code === "cancelled") signal.throwIfAborted();
    if (r.error.cause instanceof StaleWorkError) throw new Stop("yielded", `the conversation moved on: ${r.error.cause.state}`, true);
    if (!step.optional) throw r.error.cause ?? new Error(`${step.tool}: ${r.error.code}, ${r.error.message}`);
    record.status = "failed";
  }
  // The planner reads the results of the tools it knows, by name.
  (state.facts.results as Record<string, unknown>)[step.tool] = r;
}

/**
 * Turns whatever stopped the run into an ending, and leaves the conversation where someone
 * will see it. Returns the error to throw, or null when the ending needs none.
 */
async function settle(task: AgentTask, state: RunState, err: unknown): Promise<unknown> {
  if (err instanceof Stop && err.stale) {
    // Whoever moved it on has written its state. A newer message has a run of its own.
    finish(state, "yielded", "superseded", err.message);
    return null;
  }
  const put = (patch: Parameters<typeof patchWork>[1]) => (task.work ? patchWork(task.work, patch) : updateConversation(task.conv.id, patch));
  // What the owner did always stands: an "error" is tried again, and must not replace it.
  if ((err instanceof Stop && err.ending === "yielded") || (await task.ownerActed().catch(() => false))) {
    finish(state, "yielded", "answered", "the owner answered or closed it meanwhile");
    return null;
  }
  if (err instanceof Stop && err.ending !== "timed_out") {
    const cancelled = err.ending === "cancelled";
    // Trying again would end the same way, so a person takes over.
    await put({ status: "needs_owner", error: null, decision_reason: cancelled ? REASON.agentCancelled : `${REASON.agentStopped}${err.message}` });
    finish(state, err.ending, cancelled ? "cancelled" : "stopped", err.message);
    return null;
  }
  await put({ status: "error", error: reason(err) }).catch(() => {});
  finish(state, err instanceof Stop ? "timed_out" : "failed", "error", reason(err));
  return err;
}
