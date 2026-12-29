import { cancelOpenAction, insertApproval } from "@/lib/approval-store";
import { brandOf } from "@/lib/brand";
import { findOwnChannel, logAction, updateConversation } from "@/lib/db";
import { insertDraft } from "@/lib/drafts";
import { assertReadFrom, patchWork, saveApproval, StaleWorkError, versioned, type MessageWork } from "@/lib/message-work";
import { asksForBusinessFact } from "@/lib/policy";
import type { Classification } from "@/modules/conversations/classification";
import { assessRisk, type Risk } from "@/modules/policy/engine";
import { detectRisks } from "@/modules/policy/risks";
import { policyOf } from "@/modules/policy/settings";
import { replyToolFor } from "@/modules/tools/scope";
import type { Permission } from "@/modules/tools/tool";
import { PageNotLiveError } from "@/shared/errors";
import { log } from "@/shared/log";
import type { ApprovalRow, ChannelRow, ConversationRow, DraftRow, DraftSource, MessageRow, WorkspaceRow } from "@/shared/types";
import { fingerprintOf } from "./grants";

/** Asking a person. Nothing here acts: see decisions.ts. */

export interface Place {
  ws: WorkspaceRow;
  channel: ChannelRow;
  conv: ConversationRow;
  /** The message the action is about. */
  msg: MessageRow | null;
  /** Private chats: what it was decided on (lib/message-work.ts). */
  work?: MessageWork;
}

export interface Proposal {
  tool: string;
  input: Record<string, unknown>;
  /** What people will see. */
  content: string | null;
  reason: string;
  risk: Risk;
  permissions: Permission[];
  draftId?: string | null;
  runId?: string | null;
  /** The person who wrote it. Left out: the agent. */
  createdBy?: string | null;
}

/** Meta takes a private reply for a day after the person's message; approving later would only fail. */
function expiry({ ws, conv }: Place): string {
  const end = Date.now() + (policyOf(ws)?.approvalHours ?? 24) * 3600_000;
  const window = conv.kind === "message" && conv.last_inbound_at ? Date.parse(conv.last_inbound_at) + 86400_000 : Infinity;
  return new Date(Math.min(end, window)).toISOString();
}

const approvalRow = (at: Place, p: Proposal) => ({
  workspace_id: at.ws.id, conversation_id: at.conv.id, message_id: at.msg?.id ?? null, draft_id: p.draftId ?? null, agent_execution_id: p.runId ?? null,
  tool: p.tool, input: p.input, content: p.content, fingerprint: fingerprintOf(at, p.tool, p.input), reason: p.reason.slice(0, 500), risk: p.risk.level, risk_reasons: p.risk.reasons,
  permissions: p.permissions, expires_at: expiry(at), created_by: p.createdBy ?? null,
});

/** Null when there is an open one for the same draft, or the same action. `decided`: by whom, for what a person decides on the spot. */
export async function putRequest(at: Place, p: Proposal, decided: Partial<Pick<ApprovalRow, "status" | "decided_by" | "decided_at" | "execution_started_at" | "executed_by">> = {}): Promise<ApprovalRow | null> {
  const row = { ...approvalRow(at, p), ...decided };
  if (at.work) {
    assertReadFrom(at.work, at);
    return saveApproval(at.work, p.draftId ?? null, row);
  }
  if (versioned(at.conv)) throw new Error("a private request needs the work it was decided on");
  return insertApproval(row);
}

export async function audit(ws: WorkspaceRow, kind: string, a: ApprovalRow, actor: string | null, extra: object = {}) {
  log.info(`[approval] ${kind}`, { approval: a.id, tool: a.tool, risk: a.risk, conversation: a.conversation_id, run: a.agent_execution_id, actor });
  await logAction(ws, kind, a.id, { actor, tool: a.tool, conversation: a.conversation_id, risk: a.risk, ...extra }).catch((e) => log.error("[audit]", e));
}

/** Puts one exact action in front of a person. A newer request for the same thing replaces the open one. */
export async function requestAction(at: Place, p: Proposal): Promise<ApprovalRow> {
  if (!p.draftId) await cancelOpenAction(at.conv.id, p.tool, "replaced by a newer request");
  const row = await putRequest(at, p);
  if (!row) throw new Error("this action is being carried out already");
  await audit(at.ws, "approval_requested", row, p.createdBy ?? null, { run: row.agent_execution_id });
  return row;
}

/** What could go wrong with a reply, from the words themselves and what is known about the message. */
export function replyRisk({ ws, conv, msg }: Place, text: string, o: { classification?: Classification | null; confidence?: number; doubt?: string | null; restrictedTopic?: string | null } = {}): Risk {
  return assessRisk({
    action: "reply", kind: conv.kind, classification: o.classification ?? (conv.classification as Classification | null), asksBusinessFact: asksForBusinessFact(`${msg?.text ?? ""}\n${text}`),
    restrictedTopic: o.restrictedTopic ?? null, replyConfidence: o.confidence, minConfidence: brandOf(ws).autoReply.minConfidence, doubt: o.doubt ?? null, risks: detectRisks(msg?.text ?? ""),
  });
}

/** Leaves a reply for a person: the draft they see in the inbox, and the request that goes with it. */
export async function proposeReply(
  at: Place,
  r: { text: string; model: string; confidence: number; reason: string; risk: Risk; sources?: DraftSource[]; draft?: DraftRow; runId?: string | null; createdBy?: string | null },
): Promise<{ draftId: string; approvalId: string | null }> {
  // The run may have begun before the page went to another workspace.
  if ((await findOwnChannel(at.ws.id, at.conv.channel_id))?.moved_at) throw new PageNotLiveError("page_moved");
  const draft =
    r.draft ??
    (await insertDraft(at.conv, at.msg?.id ?? null, { text: r.text, model: r.model, confidence: r.confidence, ...(r.sources?.length ? { sources: r.sources } : {}) }, at.work));
  const words = draft.text.trim(); // as the inbox sends them
  // The draft alone is enough to answer from the inbox, so it must not be lost over the request.
  const row = await requestAction(at, {
    tool: replyToolFor(at.channel, at.conv), input: { text: words }, content: words, reason: r.reason, risk: r.risk, permissions: ["reply:send"], draftId: draft.id, runId: r.runId, createdBy: r.createdBy,
  }).catch((err) => {
    if (err instanceof StaleWorkError) throw err;
    log.error("[approval] not recorded:", err);
    return null;
  });
  const waits = { status: "pending_approval" as const, error: null, decision_reason: r.reason };
  if (at.work) await patchWork(at.work, waits);
  else await updateConversation(at.conv.id, waits);
  return { draftId: draft.id, approvalId: row?.id ?? null };
}
