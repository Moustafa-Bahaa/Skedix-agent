import type { Classification } from "@/modules/conversations/classification";

/**
 * What one agent run is, where it stands, and how it may end. Pure: no database, no
 * network, no model. The runtime moves it; the planner reads it.
 */

/** Work in progress. The order they may follow each other in is NEXT, below. */
export type Stage = "received" | "building_context" | "deciding" | "thinking" | "acting" | "evaluating";

/** The only ways a run ends. */
export const ENDINGS = {
  completed: "did what was needed, by itself",
  awaiting_approval: "left a draft for the owner to approve",
  escalated: "handed it to the owner, who was told",
  yielded: "the owner answered or closed it meanwhile",
  uncertain: "a reply may or may not have gone out: the owner settles it",
  failed: "an error stopped it",
  timed_out: "took longer than it may",
  limit_reached: "used up its steps, model calls or tokens, or went in circles",
  cancelled: "someone stopped it",
  interrupted: "the run was cut off (set later, by whoever finds it)",
} as const;
export type Ending = keyof typeof ENDINGS;

const NEXT: Record<Stage, Stage[]> = {
  received: ["building_context"],
  building_context: ["deciding"],
  deciding: ["thinking", "acting"],
  thinking: ["evaluating"],
  acting: ["evaluating"],
  evaluating: ["deciding"],
};

export interface Limits {
  /** Times round the loop. The longest normal run takes 7. */
  maxIterations: number;
  maxModelCalls: number;
  /** Input and output tokens together, as the provider reports them. Checked before each model call. */
  maxTokens: number;
  timeoutMs: number;
}
export const LIMITS: Limits = { maxIterations: 12, maxModelCalls: 4, maxTokens: 60_000, timeoutMs: 120_000 };

export type ThoughtName = "classify" | "draft";
export type ToolName = "read_post" | "find_examples" | "send_reply" | "request_approval" | "close_conversation" | "alert_owner";

/** What the planner may ask for next. `why` is for the record. */
export type Step =
  | { do: "think"; what: ThoughtName; why: string }
  | { do: "use_tool"; tool: ToolName; input: Record<string, unknown>; why: string }
  | { do: "finish"; ending: Extract<Ending, "completed" | "awaiting_approval" | "escalated" | "yielded" | "uncertain">; outcome: string; why: string };

/** One line of the trace. Never holds what people wrote, or the reply itself: those are in the inbox. */
export interface StepRecord {
  n: number;
  do: "think" | "use_tool";
  name: ThoughtName | ToolName;
  why: string;
  status: "running" | "ok" | "denied" | "failed";
  at: string;
  ms?: number;
  /** Short and safe: a category, a status, a count. */
  detail?: string;
  model?: string;
  tokens?: number;
}

export type SendResult =
  | { status: "sent" | "superseded" | "unknown" | "gone" }
  | { status: "held"; draftId: string; reason: string }
  /** The policy gate said no. `text`: this wording may not go out. `policy`: nothing may go out by itself. */
  | { status: "denied"; because: "text" | "policy"; text: string; reason: string };

/** What the run has learned so far. Absent: not looked at yet. */
export interface Facts {
  postText?: string | null;
  classification?: Classification;
  examples?: { draft: string; final: string }[];
  draft?: { text: string; model: string; confidence: number };
  send?: SendResult;
  approvalRequested?: boolean;
  closed?: boolean;
  alerted?: boolean;
}

export interface RunState {
  task: string;
  stage: Stage;
  iterations: number;
  steps: StepRecord[];
  facts: Facts;
  modelCalls: number;
  inputTokens: number;
  outputTokens: number;
  /** Set once, when the run is over. */
  end: { ending: Ending; outcome: string; reason: string } | null;
  seen: Set<string>;
  /** Someone asked it to stop. It does, unless the work is already done. */
  cancelled: boolean;
}

export const newState = (task: string): RunState => ({
  task, stage: "received", iterations: 0, steps: [], facts: {}, modelCalls: 0, inputTokens: 0, outputTokens: 0, end: null, seen: new Set(), cancelled: false,
});

/** Moves to the next stage, or throws: a step out of order is a bug, never something to carry on from. */
export function advance(s: RunState, to: Stage) {
  if (s.end) throw new Error(`agent run is over (${s.end.ending}), it can't move to ${to}`);
  if (!NEXT[s.stage].includes(to)) throw new Error(`agent run can't go from ${s.stage} to ${to}`);
  s.stage = to;
}

/** Ends the run. The first ending stands. */
export function finish(s: RunState, ending: Ending, outcome: string, reason: string) {
  s.end ??= { ending, outcome, reason };
}

/** Which limit the run is at, or null. */
export function overLimit(s: RunState, l: Limits): string | null {
  return s.iterations >= l.maxIterations ? `${l.maxIterations} steps` : null;
}
export function overModelLimit(s: RunState, l: Limits): string | null {
  if (s.modelCalls >= l.maxModelCalls) return `${l.maxModelCalls} model calls`;
  return s.inputTokens + s.outputTokens >= l.maxTokens ? `${l.maxTokens} tokens` : null;
}

/** Nothing in a run needs doing twice: asking for the very same step again means it is going in circles. */
export function repeats(s: RunState, step: Step): boolean {
  const key = step.do === "use_tool" ? `${step.tool}:${JSON.stringify(step.input)}` : step.do === "think" ? step.what : "";
  if (!key) return false;
  if (s.seen.has(key)) return true;
  s.seen.add(key);
  return false;
}
