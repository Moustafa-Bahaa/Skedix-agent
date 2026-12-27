import { beginExecution, endExecution, saveExecution } from "@/lib/agent-log";
import { updateConversation } from "@/lib/db";
import { REASON } from "@/modules/conversations/rules";
import { classifyFailure } from "@/modules/events/failures";
import { assertTogether, buildContext, type AgentTask, type RunContext } from "./context";
import { PLANNERS } from "./planners";
import { advance, finish, LIMITS, newState, overLimit, overModelLimit, repeats, type Limits, type RunState, type Step, type StepRecord } from "./state";
import { THOUGHTS } from "./thoughts";
import { TOOLS } from "./tools";

/**
 * Runs one task from start to one explicit ending (state.ts, ENDINGS):
 *
 *   build context -> [ decide -> think or act -> evaluate ] -> ending
 *
 * The planner decides, tools act, the model only thinks. This file owns the order, the
 * limits, cancellation and the record (agent_executions). It knows nothing about comments.
 */

/** Stops a run for a reason that is not an error in the work itself. */
class Stop extends Error {
  constructor(
    readonly ending: "timed_out" | "limit_reached" | "cancelled" | "yielded",
    message: string,
  ) {
    super(message);
  }
}

export interface RunOptions {
  limits?: Partial<Limits>;
  /** Stops the run at the next safe point. A reply already on its way is never cut off. */
  signal?: AbortSignal;
}

/**
 * Returns how it ended. Throws only for `failed` and `timed_out`, after marking the
 * conversation "error": the daily retry gives those another chance.
 */
export async function runAgent(task: AgentTask, o: RunOptions = {}): Promise<{ status: string; executionId: string | null }> {
  assertTogether(task); // before anything is written: an error may only mark a conversation of this workspace
  const limits = { ...LIMITS, ...o.limits };
  const state = newState(task.type);
  const executionId = await beginExecution(task);
  const timer = new AbortController();
  const timeout = setTimeout(() => timer.abort(new Stop("timed_out", `took longer than ${limits.timeoutMs / 1000}s`)), limits.timeoutMs);
  const onCancel = () => timer.abort(new Stop("cancelled", "stopped by the caller"));
  o.signal?.addEventListener("abort", onCancel, { once: true });
  if (o.signal?.aborted) onCancel();

  let failure: unknown = null;
  try {
    advance(state, "building_context");
    const { ctx, facts } = await buildContext(task);
    state.facts = facts;
    await loop(task, ctx, state, limits, executionId, timer.signal);
  } catch (err) {
    failure = await settle(task, state, err);
  } finally {
    clearTimeout(timeout);
    o.signal?.removeEventListener("abort", onCancel);
  }
  await endExecution(executionId, state, failure ? classifyFailure(failure) : null);
  if (failure) throw failure;
  return { status: state.end!.outcome, executionId };
}

async function loop(task: AgentTask, ctx: RunContext, state: RunState, limits: Limits, id: string | null, signal: AbortSignal) {
  const plan = PLANNERS[task.type];
  while (!state.end) {
    advance(state, "deciding");
    const step = plan(ctx, state.facts);
    // Work that is done ends as done, even if a stop came in at the last moment.
    if (step.do === "finish") return finish(state, step.ending, step.outcome, step.why);
    signal.throwIfAborted();
    if (state.cancelled) throw new Stop("cancelled", "stopped by a person");
    const limit = overLimit(state, limits) ?? (step.do === "think" ? overModelLimit(state, limits) : null);
    if (limit) throw new Stop("limit_reached", `reached the limit of ${limit}`);
    if (repeats(state, step)) throw new Stop("limit_reached", `asked for the same step twice (${step.do === "think" ? step.what : step.tool})`);
    state.iterations++;
    await perform(ctx, state, step, id, signal);
  }
}

async function perform(ctx: RunContext, state: RunState, step: Exclude<Step, { do: "finish" }>, id: string | null, signal: AbortSignal) {
  const started = Date.now();
  const record: StepRecord = {
    n: state.iterations, do: step.do, name: step.do === "think" ? step.what : step.tool, why: step.why.slice(0, 200), status: "running", at: new Date(started).toISOString(),
  };
  state.steps.push(record);
  advance(state, step.do === "think" ? "thinking" : "acting");
  try {
    const r = step.do === "think" ? await think(ctx, state, step.what, record, signal) : await act(ctx, state, step, record, id, signal);
    Object.assign(state.facts, r.facts);
    record.detail = r.detail.slice(0, 200);
    if (record.status === "running") record.status = "ok";
  } catch (err) {
    record.status = "failed";
    throw err;
  } finally {
    record.ms = Date.now() - started;
  }
  advance(state, "evaluating");
  state.cancelled = (await saveExecution(id, state)).cancelled;
}

async function think(ctx: RunContext, state: RunState, what: keyof typeof THOUGHTS, record: StepRecord, signal: AbortSignal) {
  state.modelCalls++;
  const r = await unlessAborted(THOUGHTS[what](ctx, state.facts, signal), signal);
  state.inputTokens += r.usage.input_tokens;
  state.outputTokens += r.usage.output_tokens;
  record.model = r.model;
  record.tokens = r.usage.input_tokens + r.usage.output_tokens;
  const learned = await r.learn();
  // Thinking takes seconds: the owner may have answered in the meantime.
  if (await ctx.ownerActed()) throw new Stop("yielded", "the owner answered or closed it meanwhile");
  return learned;
}

async function act(ctx: RunContext, state: RunState, step: Extract<Step, { do: "use_tool" }>, record: StepRecord, id: string | null, signal: AbortSignal) {
  const tool = Object.hasOwn(TOOLS, step.tool) ? TOOLS[step.tool] : null;
  if (!tool) throw new Error(`no such tool: ${step.tool}`);
  const input = tool.input.parse(step.input);
  if (tool.effect === "external") {
    // On record before it happens; and this is the last moment to stop it.
    const saved = await saveExecution(id, state);
    if (saved.cancelled) throw new Stop("cancelled", "stopped by a person");
    const verdict = await tool.authorize(ctx, input, state.facts, saved.ok);
    if (!verdict.allowed) {
      record.status = "denied";
      return { facts: tool.denied(input, verdict), detail: verdict.reason };
    }
  }
  signal.throwIfAborted();
  return tool.run(ctx, input, state.facts); // never abandoned half way: its outcome would be unknown
}

/** Waits for a model call, but no longer than the run may take. */
function unlessAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(signal.reason);
    if (signal.aborted) stop();
    signal.addEventListener("abort", stop, { once: true });
    work.then(resolve, (err) => reject(signal.aborted ? signal.reason : err)).finally(() => signal.removeEventListener("abort", stop));
  });
}

/**
 * Turns whatever stopped the run into an ending, and leaves the conversation where someone
 * will see it. Returns the error to throw, or null when the ending needs none.
 */
async function settle(task: AgentTask, state: RunState, err: unknown): Promise<unknown> {
  // What the owner did always stands: an "error" is tried again, and must not replace it.
  if ((err instanceof Stop && err.ending === "yielded") || (await task.ownerActed().catch(() => false))) {
    finish(state, "yielded", "answered", "the owner answered or closed it meanwhile");
    return null;
  }
  if (err instanceof Stop && err.ending !== "timed_out") {
    const cancelled = err.ending === "cancelled";
    // Trying again would end the same way, so a person takes over.
    await updateConversation(task.conv.id, { status: "needs_owner", error: null, decision_reason: cancelled ? REASON.agentCancelled : `${REASON.agentStopped}${err.message}` });
    finish(state, err.ending, cancelled ? "cancelled" : "stopped", err.message);
    return null;
  }
  await updateConversation(task.conv.id, { status: "error", error: String(err) }).catch(() => {});
  finish(state, err instanceof Stop ? "timed_out" : "failed", "error", err instanceof Error ? err.message : String(err));
  return err;
}
