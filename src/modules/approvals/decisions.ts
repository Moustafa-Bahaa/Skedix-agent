import { expireApprovals, failInterruptedApprovals, findApproval, listApprovalRows, moveApproval, pendingApprovalOf, wasRejected } from "@/lib/approval-store";
import { brandOf } from "@/lib/brand";
import { findConversation, findOwnChannel, getConversation, getDraft, lastInboundMessage, pendingDraft, updateConversation, updateDraft } from "@/lib/db";
import { dropDraft } from "@/lib/drafts";
import { captureWork, versioned, type Captured } from "@/lib/message-work";
import type { SendOutcome } from "@/lib/outbound";
import { observing } from "@/lib/processing-mode";
import type { Classification } from "@/modules/conversations/classification";
import { canReplyPrivately, REASON, settledByOwner } from "@/modules/conversations/rules";
import { changedSources } from "@/modules/knowledge/retrieve";
import { dropQuietly, enqueueQuietly } from "@/modules/jobs/queue";
import { mayDecide } from "@/modules/policy/settings";
import { tools } from "@/modules/tools/catalog";
import { executeTool } from "@/modules/tools/engine";
import type { ToolRegistry } from "@/modules/tools/registry";
import { replyToolFor } from "@/modules/tools/scope";
import type { Permission, ToolResult } from "@/modules/tools/tool";
import { AppError, ConflictError, NotFoundError } from "@/shared/errors";
import { log } from "@/shared/log";
import { isUuid } from "@/shared/text";
import type { ApprovalRow, ApprovalStatus, DraftRow, Role, WorkspaceRow } from "@/shared/types";
import { PERSON, type Person as Someone } from "./authority";
import { needsApproval as forbidden } from "./deliver";
import { fingerprintOf } from "./grants";
import { audit, proposeReply, putRequest, replyRisk, type Place } from "./requests";

/**
 * What people decide about proposed actions, and carrying them out:
 *
 *   pending -> approved -> executed | execution_failed
 *           -> rejected | expired | cancelled
 *
 * An approved action goes through the tool engine like any other, which checks the policy
 * again and uses the approval up before anything happens.
 */

export interface Person {
  id: string;
  role: Role;
}

const now = () => new Date().toISOString();

/** Ends what ran out of time or was cut off. Called before listing or deciding, and once a day. */
export async function tidyApprovals(ws: WorkspaceRow) {
  const expired = await expireApprovals(ws.id);
  const failed = await failInterruptedApprovals(ws.id);
  for (const a of expired) await audit(ws, "approval_expired", a, null);
  for (const a of failed) await audit(ws, "approval_execution_failed", a, a.decided_by, { code: a.error_code });
  return { expired: expired.length, interrupted: failed.length };
}

export async function listApprovals(ws: WorkspaceRow, status: ApprovalStatus | null) {
  await tidyApprovals(ws);
  return listApprovalRows(ws.id, status);
}

async function openRequest(ws: WorkspaceRow, id: string, by: Person): Promise<ApprovalRow> {
  await tidyApprovals(ws);
  const a = isUuid(id) ? await findApproval(ws.id, id) : null;
  if (!a) throw new NotFoundError();
  if (!mayDecide(ws, by.role, a.risk)) throw forbidden();
  return a;
}

const decided = (a: ApprovalRow) => (a.status === "expired" ? new ConflictError("الطلب ده انتهى وقته", "approval_expired") : new ConflictError("الطلب ده اتقرر فيه خلاص", "approval_already_decided"));

/**
 * Approves and carries out. `fingerprint` is the one the person was shown: if the action is
 * not that one, nothing happens. An approval nobody had started on when the server went down
 * is picked up by its job, or by approving again.
 */
export async function approve(ws: WorkspaceRow, id: string, fingerprint: string, by: Person, registry: ToolRegistry = tools): Promise<ApprovalRow> {
  const a = await openRequest(ws, id, by);
  if (a.status !== "pending" && (a.status !== "approved" || a.execution_started_at)) throw decided(a);
  if (a.fingerprint !== fingerprint) throw new ConflictError("الإجراء ده اتغير عن اللي شفته. حدّث الصفحة وراجعه تاني", "approval_changed");
  if (a.status === "pending") {
    const moved = await moveApproval(ws.id, id, "pending", { status: "approved", decided_by: by.id, decided_at: now() }, { fresh: true });
    if (!moved) throw decided((await findApproval(ws.id, id)) ?? a);
    await audit(ws, "approval_approved", moved, by.id);
  }
  // Written down first: if this call is cut off before it starts on it, a job carries it out.
  const job = { workspaceId: ws.id, type: "execute_approval", payload: { approvalId: id }, runAt: new Date(Date.now() + 3 * 60_000) } as const;
  await enqueueQuietly(job);
  await carryOut(ws, a, by.id, registry);
  await dropQuietly(job);
  return (await findApproval(ws.id, id))!;
}

/** The "execute_approval" job: an approval that was given, still holds, and that nobody started on. Everything is checked again. */
export async function resumeApproval(ws: WorkspaceRow, id: string): Promise<string> {
  await tidyApprovals(ws);
  const a = await findApproval(ws.id, id);
  if (a?.status === "approved" && !a.execution_started_at) await carryOut(ws, a, null, tools);
  return (await findApproval(ws.id, id))?.status ?? "gone";
}

/** Says no. The conversation stays with the owner, who may still answer it. */
export async function reject(ws: WorkspaceRow, id: string, note: string | null, by: Person): Promise<ApprovalRow> {
  const a = await openRequest(ws, id, by);
  const moved = await moveApproval(ws.id, id, "pending", { status: "rejected", decided_by: by.id, decided_at: now(), note }, { fresh: true });
  if (!moved) throw decided((await findApproval(ws.id, id)) ?? a);
  await audit(ws, "approval_rejected", moved, by.id);
  if (moved.draft_id && (await getDraft(moved.draft_id)).status === "pending") {
    await updateDraft(moved.draft_id, { status: "rejected", decided_at: now() });
    await updateConversation(moved.conversation_id, { status: "needs_owner", decision_reason: REASON.replyRejected });
  }
  return moved;
}

/** Takes back a request, or an approval that was not carried out. */
export async function cancel(ws: WorkspaceRow, id: string, note: string | null, by: Person): Promise<ApprovalRow> {
  const a = await openRequest(ws, id, by);
  const moved = (await moveApproval(ws.id, id, "pending", { status: "cancelled", note }, { fresh: true })) ?? (await moveApproval(ws.id, id, "approved", { status: "cancelled", note }, { fresh: true }));
  if (!moved) throw decided((await findApproval(ws.id, id)) ?? a);
  await audit(ws, "approval_cancelled", moved, by.id);
  return moved;
}

/** Why the action no longer makes sense, though it was approved. */
async function outdated(a: ApprovalRow, place: Place | null): Promise<string | null> {
  if (!place) return "the conversation or its channel is gone";
  if (place.channel.status !== "active") return "the channel is not connected";
  if (a.message_id !== (place.msg?.id ?? null)) return "the person wrote again since";
  const draft = a.draft_id ? await getDraft(a.draft_id) : null;
  if (draft && draft.status !== "pending") return "the draft was replaced or dropped";
  if (a.draft_id && settledByOwner(place.conv)) return "the conversation was answered or closed since";
  // What is approved is the assistant's words. Someone who changed them since stands behind their own.
  if (draft && (a.input as { text?: unknown }).text === draft.text && (await changedSources(place.ws.id, brandOf(place.ws), draft.sources)).length) return "the information it was written from changed since";
  return null;
}

async function carryOut(ws: WorkspaceRow, a: ApprovalRow, by: string | null, registry: ToolRegistry) {
  // Without having used the approval up, only one nobody has started on may be ended: another call may be carrying it out right now.
  const settle = async (patch: Parameters<typeof moveApproval>[3] & { status: ApprovalStatus }, used = false) => {
    const moved = await moveApproval(ws.id, a.id, "approved", patch, { fresh: !used });
    // A reply that went out is marked by lib/outbound.ts first.
    if (moved || (used && patch.status === "executed")) await audit(ws, `approval_${patch.status}`, a, by, patch.error_code ? { code: patch.error_code } : {});
  };
  // Left over from a call that was cut off. The draft stays, for someone to send from the inbox.
  if (!by && observing()) return settle({ status: "cancelled", note: "observe mode: nothing is carried out without a person" });
  const conv = await findConversation(ws.id, a.conversation_id);
  const channel = conv && (await findOwnChannel(ws.id, conv.channel_id));
  const place: Place | null = conv && channel ? { ws, channel, conv, msg: await lastInboundMessage(conv.id) } : null;
  let why = await outdated(a, place);
  let read: Captured | null = null;
  if (!why && place?.msg && versioned(place.conv)) {
    // The request was made for one exact state of the chat. A person asked, so an answered chat is fine.
    const c = await captureWork(place.channel, place.conv, place.msg, { follow: true });
    if ("state" in c) why = c.state === "deleted" || c.state === "pending_deletion" ? "the message was deleted" : "the conversation changed since";
    else if (String(a.context_rev) !== c.work.context) why = "the conversation changed since";
    else read = c;
  }
  if (why || !place?.msg) return settle({ status: "cancelled", note: why ?? "there is no message to act on" });

  const r = await executeTool(registry, {
    tool: a.tool,
    input: a.input,
    scope: {
      ...place, msg: read?.msg ?? place.msg, work: read?.work, brand: brandOf(ws), history: [], rules: null, recalled: { knowledge: [], customer: null, notes: [] }, draftOnly: false,
      classification: place.conv.classification as Classification | null, ownerActed: async () => settledByOwner(await getConversation(place.conv.id)),
    },
    granted: new Set(a.permissions as Permission[]),
    approvalId: a.id,
    executor: by,
  });
  await settle(ended(r), r.approvalUsed);
}

function ended(r: ToolResult) {
  if (!r.ok) return { status: "execution_failed" as const, error: r.error.message.slice(0, 500), error_code: r.error.code };
  if (r.outcome === "unknown") return { status: "execution_failed" as const, error: "it may or may not have gone through", error_code: "unknown_outcome" };
  if (r.outcome === "not_done") return { status: "execution_failed" as const, error: r.detail.slice(0, 500), error_code: "not_done" };
  return { status: "executed" as const, executed_at: now() };
}

// ---------- The inbox ----------

/** The open request of a draft someone is about to act on. Undefined: it could not be read. */
export async function openRequestOf(draft: DraftRow, by: Someone): Promise<ApprovalRow | null | undefined> {
  try {
    return await pendingApprovalOf(draft.id);
  } catch (err) {
    if (by.role === "member") throw err; // it may be why they are not allowed to
    log.error("[approval] not read:", err); // who may decide anything decided: only the record is missing
    return undefined;
  }
}

/**
 * A reply that needs an admin first: it waits as a draft with a request of its own, in the name
 * of whoever wrote it, and is sent by approving that. Asking again for the same words finds the
 * request that is there. Returns the request's id.
 */
export async function askApproval(place: Place, text: string, draft: DraftRow | null, open: ApprovalRow | null, author: string | null): Promise<string> {
  const { conv } = place;
  if (conv.kind === "message" && !canReplyPrivately(conv.last_inbound_at)) throw new AppError(422, "مر أكتر من 24 ساعة على آخر رسالة من الشخص، فميتا مش هتسمح بالرد من هنا. رد عليه من التطبيق نفسه.", "reply_window_closed");
  const there = draft ?? (await pendingDraft(conv.id));
  if (there && there.text.trim() === text) {
    const asked = open ?? (await pendingApprovalOf(there.id));
    if (asked && Date.parse(asked.expires_at) > Date.now()) return asked.id;
    if (await wasRejected(there.id)) throw new ConflictError("المسودة دي اتعاملت خلاص", "draft_already_handled");
  }
  const { draftId, approvalId } = await proposeReply(place, { text, model: PERSON, confidence: 1, reason: "written by a member: an admin decides", risk: replyRisk(place, text), createdBy: author });
  if (approvalId) return approvalId;
  // Without a request nobody would know that it waits.
  await dropDraft(await getDraft(draftId));
  throw new Error("the request for approval could not be recorded");
}

/**
 * Someone who may decide presses "send" on a draft in the inbox: that is a decision too, on the
 * words as they are now. The same words approve the open request. Changed words end it, and are
 * put on record as an action of their own. Returns the request it is sent on, and what to call when the sending is over.
 * Whether they may was asked before this, and is asked again at the door (deliver.ts).
 */
export async function decideInInbox(place: Place, draft: DraftRow, text: string, by: Someone, author: string | null, open: ApprovalRow | null) {
  const { ws, conv } = place;
  const risk = replyRisk(place, text);
  const tool = replyToolFor(place.channel, conv);
  const input = { text };
  const mine = { status: "approved" as const, decided_by: by.id, decided_at: now(), execution_started_at: now(), executed_by: by.id };

  // A "no" ends the request first and the draft a moment later: in between, the draft still looks open.
  if (!open && text === draft.text && (await wasRejected(draft.id).catch(() => false))) throw new ConflictError("المسودة دي اتعاملت خلاص", "draft_already_handled");

  let row: ApprovalRow | null;
  if (open && open.fingerprint === fingerprintOf(place, tool, input) && Date.parse(open.expires_at) > Date.now()) {
    row = await moveApproval(ws.id, open.id, "pending", mine, { fresh: true });
  } else {
    if (open) {
      const late = Date.parse(open.expires_at) <= Date.now();
      const ended = await moveApproval(ws.id, open.id, "pending", late ? { status: "expired" } : { status: "cancelled", note: "the reply was changed before it was sent" });
      if (ended) await audit(ws, late ? "approval_expired" : "approval_cancelled", ended, by.id);
    }
    row = await putRequest(place, { tool, input, content: text, reason: "sent by a person from the inbox", risk, permissions: ["reply:send"], draftId: draft.id, createdBy: author }, mine);
  }
  if (!row) throw new ConflictError("الرد ده حد تاني بيتعامل معاه دلوقتي", "send_in_progress");
  const mineRow = row;
  await audit(ws, "approval_approved", mineRow, by.id);

  const end = async (out: SendOutcome["status"] | "gone" | { error: unknown }) => {
    const patch =
      typeof out === "object"
        ? { status: "execution_failed" as const, error: String(out.error).slice(0, 500), error_code: "execution_failed" }
        : out === "sent" || out === "already_sent"
          ? { status: "executed" as const, executed_at: now() }
          : out === "unknown"
            ? { status: "execution_failed" as const, error: "it may or may not have gone through", error_code: "unknown_outcome" }
            : { status: "execution_failed" as const, error: out, error_code: "not_done" };
    // The reply is out (or not) by now: failing to write that down must not look like a failure to send.
    try {
      if ((await moveApproval(ws.id, mineRow.id, "approved", patch)) || patch.status === "executed") await audit(ws, `approval_${patch.status}`, mineRow, by.id);
    } catch (err) {
      log.error("[approval] ending not recorded:", err);
    }
  };
  return { approvalId: mineRow.id, end };
}
