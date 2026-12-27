import type { ApprovalRow, ExecutionRow, LlmCallRow, ToolCallRow } from "@/shared/types";
import { check, checkCount, db } from "./db";

/** Reads for the numbers on the screens: only the columns that are counted. */

/** The API gives at most 1000 rows a time. */
const PAGE = 1000;
const MAX_PAGES = 5;

export async function everyPage<T>(page: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string; code?: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < MAX_PAGES; i++) {
    const rows = check(await page(i * PAGE, (i + 1) * PAGE - 1)) as T[];
    out.push(...rows);
    if (rows.length < PAGE) break;
  }
  return out;
}

export type RunFacts = Pick<ExecutionRow, "status" | "model_calls" | "input_tokens" | "output_tokens" | "created_at" | "finished_at">;
export const listRunFacts = (workspaceId: string, sinceIso: string) =>
  everyPage<RunFacts>((from, to) =>
    db().from("agent_executions").select("status,model_calls,input_tokens,output_tokens,created_at,finished_at").eq("workspace_id", workspaceId).gte("created_at", sinceIso).order("created_at").range(from, to),
  );

export type ApprovalFacts = Pick<ApprovalRow, "status" | "risk" | "created_at" | "decided_at">;
export const listApprovalFacts = (workspaceId: string, sinceIso: string) =>
  everyPage<ApprovalFacts>((from, to) => db().from("approval_requests").select("status,risk,created_at,decided_at").eq("workspace_id", workspaceId).gte("created_at", sinceIso).order("created_at").range(from, to));

/** Replies that reached the platform, by who sent them. */
export async function countRepliesSince(workspaceId: string, sinceIso: string): Promise<{ auto: number; people: number }> {
  const count = async (kinds: string[]) =>
    checkCount(await db().from("outbound_actions").select("id", { count: "exact", head: true }).eq("workspace_id", workspaceId).eq("status", "sent").in("kind", kinds).gte("created_at", sinceIso));
  const [auto, people] = await Promise.all([count(["auto_reply", "quick_reply"]), count(["owner_reply"])]);
  return { auto, people };
}

export type LlmFacts = Pick<LlmCallRow, "purpose" | "model" | "status" | "ms" | "input_tokens" | "output_tokens">;
export const listLlmFacts = (workspaceId: string, sinceIso: string) =>
  everyPage<LlmFacts>((from, to) =>
    db().from("llm_calls").select("purpose,model,status,ms,input_tokens,output_tokens").eq("workspace_id", workspaceId).gte("created_at", sinceIso).order("created_at", { ascending: false }).range(from, to),
  );

/** Only the calls that failed, with how many there were in all. */
export type ToolFacts = Pick<ToolCallRow, "tool" | "error_code">;
export async function listToolFailures(workspaceId: string, sinceIso: string): Promise<{ total: number; failures: ToolFacts[] }> {
  const [total, failures] = await Promise.all([
    db().from("tool_executions").select("id", { count: "exact", head: true }).eq("workspace_id", workspaceId).gte("created_at", sinceIso).then(checkCount),
    everyPage<ToolFacts>((from, to) =>
      db().from("tool_executions").select("tool,error_code").eq("workspace_id", workspaceId).in("status", ["failed", "interrupted"]).gte("created_at", sinceIso).order("created_at", { ascending: false }).range(from, to),
    ),
  ]);
  return { total, failures };
}

/** Events that did not end well. */
export async function countBadEvents(workspaceId: string, sinceIso: string): Promise<{ failed: number; rejected: number }> {
  const count = async (status: string) =>
    checkCount(await db().from("inbound_events").select("id", { count: "exact", head: true }).eq("workspace_id", workspaceId).eq("status", status).gte("created_at", sinceIso));
  const [failed, rejected] = await Promise.all([count("failed"), count("rejected")]);
  return { failed, rejected };
}
