import { countRepliesSince, listApprovalFacts, listRunFacts, type ApprovalFacts, type RunFacts } from "@/lib/metrics-store";

/** How the agent has been doing. Counted from its own records, which are kept for 30 days. */
export interface AgentStats {
  days: number;
  runs: number;
  /** Runs that ended the way they should: answered, left a draft, or handed over. */
  successRate: number | null;
  failed: number;
  avgSeconds: number | null;
  tokens: number;
  modelCalls: number;
  endings: { status: string; count: number }[];
  /** Of all replies that went out, the share no person had to press for. */
  automationRate: number | null;
  repliesOut: { auto: number; people: number };
  approvals: { approved: number; rejected: number; expired: number; pending: number; rate: number | null };
}

/** Everything that isn't a fault. "yielded": a person was faster; "cancelled": a person said stop. */
const GOOD = ["completed", "awaiting_approval", "escalated", "yielded", "cancelled"];
const share = (part: number, all: number) => (all ? part / all : null);

/** The arithmetic, without a database. */
export function agentStats(days: number, all: RunFacts[], asked: ApprovalFacts[], out: { auto: number; people: number }): AgentStats {
  const runs = all.filter((r) => r.status !== "running");
  const good = runs.filter((r) => GOOD.includes(r.status)).length;
  const took = runs.flatMap((r) => (r.finished_at && r.status !== "interrupted" ? [Date.parse(r.finished_at) - Date.parse(r.created_at)] : []));
  const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
  const counts = new Map<string, number>();
  for (const r of runs) counts.set(r.status, (counts.get(r.status) ?? 0) + 1);
  const by = (...s: string[]) => asked.filter((a) => s.includes(a.status)).length;
  const approved = by("approved", "executed", "execution_failed");
  const rejected = by("rejected");
  return {
    days,
    runs: runs.length,
    successRate: share(good, runs.length),
    failed: runs.length - good,
    avgSeconds: took.length ? sum(took) / took.length / 1000 : null,
    tokens: sum(runs.map((r) => r.input_tokens + r.output_tokens)),
    modelCalls: sum(runs.map((r) => r.model_calls)),
    endings: [...counts].map(([status, count]) => ({ status, count })).sort((a, b) => b.count - a.count),
    automationRate: share(out.auto, out.auto + out.people),
    repliesOut: out,
    approvals: { approved, rejected, expired: by("expired"), pending: by("pending"), rate: share(approved, approved + rejected) },
  };
}

export async function readAgentStats(workspaceId: string, days = 7, now = Date.now()): Promise<AgentStats> {
  const since = new Date(now - days * 86400_000).toISOString();
  const [runs, approvals, out] = await Promise.all([listRunFacts(workspaceId, since), listApprovalFacts(workspaceId, since), countRepliesSince(workspaceId, since)]);
  return agentStats(days, runs, approvals, out);
}
