import { listJobFacts, type JobFacts } from "@/lib/job-store";
import { countBadEvents, listLlmFacts, listToolFailures, type LlmFacts, type ToolFacts } from "@/lib/metrics-store";
import { log } from "@/shared/log";
import { costOf } from "./cost";

/** Whether the machinery is well: the model, the tools and the queue. Counted from records kept for 30 days. */
export interface Health {
  days: number;
  /** Null: not on record (migration 0013 not run). */
  llm: LlmHealth | null;
  tools: { total: number; failed: number; rate: number | null; byTool: { tool: string; failed: number }[] } | null;
  queue: QueueHealth | null;
  events: { failed: number; rejected: number } | null;
}
export interface LlmHealth {
  calls: number;
  failed: number;
  refused: number;
  /** Half of the answers came faster than this, in seconds. */
  median: number | null;
  /** 19 of 20 did. */
  p95: number | null;
  input: number;
  output: number;
  /** Estimated US dollars. Null: no call used a model whose price is known. */
  cost: number | null;
  /** Answers from a model whose price isn't known: missing from the cost. */
  unpriced: number;
  byPurpose: { purpose: string; calls: number; tokens: number; median: number | null }[];
}
export interface QueueHealth {
  waiting: number;
  running: number;
  failed: number;
  /** Minutes the oldest waiting job is past its time. */
  lateMinutes: number;
  /** Running jobs whose worker was cut off; the next worker takes them back. */
  stuck: number;
  state: "ok" | "late" | "stopped";
}

/** The scheduler comes every 5 minutes or so, and heavy jobs of a workspace wait for each other. */
const LATE_AFTER = 20;
const STOPPED_AFTER = 60;

const at = (sorted: number[], share: number) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * share) - 1)] / 1000 : null);
const times = (calls: LlmFacts[]) => calls.filter((c) => c.status === "ok").map((c) => c.ms).sort((a, b) => a - b);
function groups<T>(xs: T[], key: (x: T) => string): [string, T[]][] {
  const m = new Map<string, T[]>();
  for (const x of xs) m.set(key(x), [...(m.get(key(x)) ?? []), x]);
  return [...m];
}
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

export function llmHealth(all: LlmFacts[]): LlmHealth {
  const calls = all.filter((c) => c.status !== "cancelled"); // someone else stopped those: they say nothing about the model
  const took = times(calls);
  const costs = calls.filter((c) => c.status === "ok").map((c) => costOf(c.model, c.input_tokens, c.output_tokens));
  const priced = costs.filter((c) => c !== null);
  return {
    calls: calls.length,
    failed: calls.filter((c) => c.status === "failed").length,
    refused: calls.filter((c) => c.status === "refused").length,
    median: at(took, 0.5),
    p95: at(took, 0.95),
    input: sum(calls.map((c) => c.input_tokens)),
    output: sum(calls.map((c) => c.output_tokens)),
    cost: priced.length ? sum(priced) : null,
    unpriced: costs.length - priced.length,
    byPurpose: groups(calls, (c) => c.purpose)
      .map(([purpose, xs]) => ({ purpose, calls: xs.length, tokens: sum(xs.map((c) => c.input_tokens + c.output_tokens)), median: at(times(xs), 0.5) }))
      .sort((a, b) => b.tokens - a.tokens),
  };
}

export function queueHealth(jobs: JobFacts[], now = Date.now()): QueueHealth {
  const queued = jobs.filter((j) => j.status === "queued");
  const running = jobs.filter((j) => j.status === "running");
  const lateMinutes = Math.max(0, ...queued.map((j) => Math.floor((now - Date.parse(j.run_at)) / 60_000)));
  return {
    waiting: queued.length, running: running.length, failed: jobs.filter((j) => j.status === "failed").length, lateMinutes,
    stuck: running.filter((j) => j.lease_until && Date.parse(j.lease_until) < now).length,
    state: lateMinutes >= STOPPED_AFTER ? "stopped" : lateMinutes >= LATE_AFTER ? "late" : "ok",
  };
}

const toolHealth = ({ total, failures }: { total: number; failures: ToolFacts[] }): Health["tools"] => ({
  total, failed: failures.length, rate: total ? failures.length / total : null,
  byTool: groups(failures, (f) => f.tool).map(([tool, xs]) => ({ tool, failed: xs.length })).sort((a, b) => b.failed - a.failed),
});

/** Each part stands alone: one that can't be read is left out, and the rest is still shown. */
export async function readHealth(workspaceId: string, days = 7, now = Date.now()): Promise<Health> {
  const since = new Date(now - days * 86400_000).toISOString();
  const part = <T, R>(what: string, read: Promise<T>, make: (t: T) => R): Promise<R | null> => read.then(make).catch((err) => (log.error(`[health] ${what} not read:`, err), null));
  const [llm, tools, queue, events] = await Promise.all([
    part("model calls", listLlmFacts(workspaceId, since), llmHealth),
    part("tool calls", listToolFailures(workspaceId, since), toolHealth),
    part("jobs", listJobFacts(workspaceId, since), (j) => queueHealth(j, now)),
    part("events", countBadEvents(workspaceId, since), (e) => e),
  ]);
  return { days, llm, tools, queue, events };
}
