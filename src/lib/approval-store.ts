import type { ApprovalRow, ApprovalStatus } from "@/shared/types";
import { check, checkCount, db } from "./db";

/**
 * The approval_requests table (migration 0010). A request only ever moves by an update that
 * names the state it must be in, so of two people (or two servers) exactly one succeeds.
 */

const table = () => db().from("approval_requests");
const nowIso = () => new Date().toISOString();

export type NewApproval = Pick<
  ApprovalRow,
  "workspace_id" | "conversation_id" | "message_id" | "draft_id" | "agent_execution_id" | "tool" | "input" | "content" | "fingerprint" | "reason" | "risk" | "risk_reasons" | "permissions" | "expires_at"
> &
  Partial<Pick<ApprovalRow, "status" | "decided_by" | "decided_at" | "execution_started_at" | "created_by" | "executed_by">>;

/** Null when the draft (or the same action on this conversation) already has an open one. */
export async function insertApproval(a: NewApproval): Promise<ApprovalRow | null> {
  const res = await table().insert(a).select("*").single();
  if (res.error?.code === "23505") return null;
  return check(res) as ApprovalRow;
}

export async function findApproval(workspaceId: string, id: string): Promise<ApprovalRow | null> {
  return check(await table().select("*").eq("workspace_id", workspaceId).eq("id", id).maybeSingle()) as ApprovalRow | null;
}

export async function listApprovalRows(workspaceId: string, status: ApprovalStatus | null, limit = 100): Promise<ApprovalRow[]> {
  let q = table().select("*").eq("workspace_id", workspaceId).order("created_at", { ascending: false }).limit(limit);
  if (status) q = q.eq("status", status);
  return check(await q) as ApprovalRow[];
}

/** The latest request on a conversation. */
export async function latestApprovalOf(workspaceId: string, conversationId: string): Promise<ApprovalRow | null> {
  return (check(await table().select("*").eq("workspace_id", workspaceId).eq("conversation_id", conversationId).order("created_at", { ascending: false }).limit(1)) as ApprovalRow[])[0] ?? null;
}

export async function countPendingApprovals(workspaceId: string): Promise<number> {
  return checkCount(await table().select("id", { count: "exact", head: true }).eq("workspace_id", workspaceId).eq("status", "pending").gt("expires_at", nowIso()));
}

export async function pendingApprovalOf(draftId: string): Promise<ApprovalRow | null> {
  return check(await table().select("*").eq("draft_id", draftId).eq("status", "pending").maybeSingle()) as ApprovalRow | null;
}

/** Someone said no to sending this draft as it was. */
export async function wasRejected(draftId: string): Promise<boolean> {
  return (check(await table().select("id").eq("draft_id", draftId).eq("status", "rejected").limit(1)) as unknown[]).length > 0;
}

type Patch = Partial<Pick<ApprovalRow, "status" | "decided_by" | "decided_at" | "note" | "execution_started_at" | "executed_by" | "executed_at" | "error" | "error_code">>;

/** Moves a request on, only from `from`. `fresh`: only if nobody started on it and it has not expired. Null when it was not there any more. */
export async function moveApproval(workspaceId: string, id: string, from: ApprovalStatus, patch: Patch, o: { fresh?: boolean } = {}): Promise<ApprovalRow | null> {
  let q = table().update(patch).eq("workspace_id", workspaceId).eq("id", id).eq("status", from);
  if (o.fresh) q = q.is("execution_started_at", null).gt("expires_at", nowIso());
  return (check(await q.select("*")) as ApprovalRow[])[0] ?? null;
}

/** The drafts were replaced or are no longer needed: what was asked for them can't be approved any more. */
export async function cancelApprovalsOf(draftIds: string[], note: string) {
  if (!draftIds.length) return;
  check(await table().update({ status: "cancelled", note }).in("draft_id", draftIds).in("status", ["pending", "approved"]).is("execution_started_at", null));
}

/** Same, for another action proposed on a conversation. */
export async function cancelOpenAction(conversationId: string, tool: string, note: string) {
  check(
    await table().update({ status: "cancelled", note }).eq("conversation_id", conversationId).eq("tool", tool).is("draft_id", null).in("status", ["pending", "approved"]).is("execution_started_at", null),
  );
}

/** The reply written from this draft is on the platform, however we came to know. */
export async function markDraftExecuted(draftId: string, at: string) {
  const patch = { status: "executed", executed_at: at, error: null, error_code: null };
  check(await table().update(patch).eq("draft_id", draftId).eq("status", "approved").not("execution_started_at", "is", null));
  check(await table().update(patch).eq("draft_id", draftId).eq("status", "execution_failed").eq("error_code", "unknown_outcome"));
}

/** A person looked, and the reply is not there: the attempt failed for good. */
export async function markDraftNotPosted(draftId: string) {
  check(await table().update({ error_code: "not_posted", error: "a person confirmed it was not posted" }).eq("draft_id", draftId).eq("status", "execution_failed").eq("error_code", "unknown_outcome"));
}

/** Requests nobody decided in time, and approved ones nobody started on. */
export async function expireApprovals(workspaceId: string): Promise<ApprovalRow[]> {
  return check(
    await table().update({ status: "expired" }).eq("workspace_id", workspaceId).in("status", ["pending", "approved"]).is("execution_started_at", null).lte("expires_at", nowIso()).select("*"),
  ) as ApprovalRow[];
}

/** Longer than any route runs: whoever was carrying it out is gone. A reply that did go out is found by lib/outbound.ts, which corrects this. */
export async function failInterruptedApprovals(workspaceId: string): Promise<ApprovalRow[]> {
  return check(
    await table()
      .update({ status: "execution_failed", error: "cut off while it was carried out", error_code: "unknown_outcome" })
      .eq("workspace_id", workspaceId)
      .eq("status", "approved")
      .lt("execution_started_at", new Date(Date.now() - 10 * 60_000).toISOString())
      .select("*"),
  ) as ApprovalRow[];
}
