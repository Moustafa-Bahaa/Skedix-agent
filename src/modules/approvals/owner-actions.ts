import { processConversation } from "@/lib/agent";
import { brandOf } from "@/lib/brand";
import { findConversation, findOwnChannel, getDraft, getWorkspace, lastInboundMessage, logAction, pendingDraft, updateConversation } from "@/lib/db";
import { dropDraft, dropPendingDraft } from "@/lib/drafts";
import { captureForPerson, versioned } from "@/lib/message-work";
import { resolveUnknown, SendConflictError, UnknownSendError, type Resolution } from "@/lib/outbound";
import { REASON } from "@/modules/conversations/rules";
import { changedSources } from "@/modules/knowledge/retrieve";
import { AppError, ConflictError, NotFoundError, PageNotLiveError } from "@/shared/errors";
import { log } from "@/shared/log";
import type { ChannelRow, ConversationRow, Role, WorkspaceRow } from "@/shared/types";
import { maySend } from "./authority";
import { askApproval, decideInInbox, openRequestOf } from "./decisions";
import { hideComment, sendDecidedReply } from "./deliver";

/**
 * What a person does from the inbox: approve or write a reply, settle an unknown one, close,
 * reopen, hide, or ask for another draft. Sending still goes through lib/outbound.ts.
 */

/** Every action starts here: an id from a request is only good inside the person's own workspace, and only while the page is this workspace's. What moved away can be read, no more. */
async function ownConversation(ws: WorkspaceRow, id: string): Promise<{ conv: ConversationRow; channel: ChannelRow }> {
  const conv = await findConversation(ws.id, id);
  const channel = conv && (await findOwnChannel(ws.id, conv.channel_id));
  if (!conv) throw new NotFoundError();
  if (!channel || channel.moved_at) throw new PageNotLiveError("page_moved");
  return { conv, channel };
}

/** The same, for what reaches the platform: the page must be connected too. */
async function onLivePage(ws: WorkspaceRow, id: string) {
  const at = await ownConversation(ws, id);
  if (at.channel.status !== "active") throw new PageNotLiveError("channel_not_connected");
  return at;
}

/** The comment was deleted (or hidden) on the platform, so it can't be answered any more. */
export class CommentGoneError extends AppError {
  constructor() {
    super(410, "الكومنت ده اتمسح من على المنصة، فاتقفل هنا", "comment_gone");
  }
}

export type Replied = { ok: true; id: string } | { ok: true; pending: true; approvalId: string };

/**
 * Someone answers from the inbox: a draft as it is, edited, or words of their own; one
 * conversation or many. If the policy says an admin must agree first, the reply becomes a
 * request and nothing is sent. Otherwise it goes out, on record with who wrote and approved it.
 */
export async function sendOwnerReply(ws: WorkspaceRow, conversationId: string, text: string, draftId?: string, actor: string | null = null, role: Role = "member"): Promise<Replied> {
  const { conv, channel } = await onLivePage(ws, conversationId);
  const body = text.trim();
  if (!body) throw new AppError(400, "الرد فاضي", "reply_empty");
  let draft = draftId ? await getDraft(draftId) : null;
  if (draft && (draft.conversation_id !== conv.id || draft.status !== "pending")) throw new ConflictError("المسودة دي اتعاملت خلاص", "draft_already_handled");

  const now = (await getWorkspace(ws.id)) ?? ws; // the policy as it is, not as it was when the page was opened
  // Sent as the assistant wrote it, from something that has changed since. Whoever edits it, or writes their own, has read it and stands behind it.
  if (draft && body === draft.text.trim()) {
    const changed = await changedSources(ws.id, brandOf(now), draft.sources);
    if (changed.length) throw new SendConflictError(`المعلومة اللي الرد اتكتب منها اتغيرت: ${changed[0]}. راجع الرد وعدّله قبل ما تبعته.`, "draft_outdated", { name: changed[0] });
  }

  let target = await lastInboundMessage(conv.id);
  let work;
  if (versioned(conv)) {
    if (!target) throw new AppError(400, "مفيش رسالة نرد عليها", "nothing_to_answer");
    ({ work, msg: target } = await captureForPerson(channel, conv, target, 1));
    // From before drafts knew their context: the words are the person's now, and the draft ends with them.
    if (draft && (draft.context_rev ?? null) === null) draft = null;
    else if (draft && String(draft.context_rev) !== work.context) throw new SendConflictError("المسودة دي اتغيرت أو اتقفلت. حدّث الصفحة وشوف آخر نسخة.", "draft_changed");
  }
  const place = { ws: now, channel, conv, msg: target, work };
  const person = { id: actor, role };
  const asked = draft ? await openRequestOf(draft, person) : null;
  const open = asked ?? null;
  if (!maySend(now, person, place, body, draft, open)) return { ok: true, pending: true, approvalId: await askApproval(place, body, draft, open, actor) };

  /** The agent's draft, if this isn't it: an answer of the person's own ends it. */
  const other = draft ? null : await pendingDraft(conv.id);
  const author = draft && body === draft.text.trim() ? (open?.created_by ?? null) : actor;
  const ended = draft && asked !== undefined ? await decideInInbox(place, draft, body, person, author, open) : null;
  // Two people (or two clicks) sending at once: the database lets one through.
  const out = await sendDecidedReply({ ws: now, channel, conv, target, work }, body, draft, { person, author, open, approvalId: ended?.approvalId }).catch(async (error) => {
    await ended?.end({ error });
    throw error;
  });
  await ended?.end(out.status);
  if (out.status === "sent") {
    if (other) await dropDraft(other).catch((err) => log.error("[draft] not dropped:", err)); // approving it checks again anyway
    return { ok: true, id: out.id };
  }
  if (out.status === "gone") throw new CommentGoneError();
  if (out.status === "unknown") throw new UnknownSendError();
  if (out.status === "superseded") throw new SendConflictError("المسودة دي اتغيرت أو اتقفلت. حدّث الصفحة وشوف آخر نسخة.", "draft_changed");
  if (out.status === "already_sent") throw new SendConflictError("الرد ده اتبعت قبل كده", "already_sent");
  throw new SendConflictError("فيه رد تاني في المحادثة دي بيتبعت أو لسه مش متأكدين منه. افتحها وشوف حصل إيه.", "send_in_progress");
}

/** The owner settles a reply whose outcome is unknown (see outbound.ts). */
export async function settleUnknownSend(ws: WorkspaceRow, conversationId: string, how: Resolution, actor: string | null) {
  const { conv, channel } = await (how === "check" ? onLivePage : ownConversation)(ws, conversationId);
  return resolveUnknown(ws, channel, conv, how, actor);
}

export async function setConversationDone(ws: WorkspaceRow, conversationId: string) {
  const { conv } = await ownConversation(ws, conversationId);
  await dropPendingDraft(conv.id);
  await updateConversation(conv.id, { status: "done", decision_reason: REASON.doneByOwner });
}

/**
 * Opens a closed conversation again: it goes back to the queue and gets a fresh draft
 * (never an automatic reply). Used for "not spam" and for anything closed by mistake.
 */
export async function reopenConversation(ws: WorkspaceRow, conversationId: string) {
  const { conv } = await ownConversation(ws, conversationId);
  await updateConversation(conv.id, { status: "new", category: null, error: null, decision_reason: REASON.backlog });
  await logAction(ws, "reopen", conv.id, {});
}

/** Closes a conversation as spam in Skedix only (the comment stays on the platform). */
export async function markSpam(ws: WorkspaceRow, conversationId: string) {
  const { conv } = await ownConversation(ws, conversationId);
  await dropPendingDraft(conv.id);
  await updateConversation(conv.id, { status: "ignored", category: "spam", decision_reason: REASON.spamByOwner });
  await logAction(ws, "mark_spam", conv.id, {});
}

/** Hides a spam comment on the platform and drops it from the inbox. */
export async function hideSpam(ws: WorkspaceRow, conversationId: string, actor: string | null = null) {
  const { conv, channel } = await onLivePage(ws, conversationId);
  if (conv.kind !== "comment") throw new AppError(400, "الكومنتات بس هي اللي ينفع تتخفي", "comments_only");
  await hideComment({ ws, channel, conv, target: await lastInboundMessage(conv.id), actor });
}

/** Writes a fresh draft for a conversation (the "write another reply" button). */
export async function redraft(ws: WorkspaceRow, conversationId: string) {
  const { conv, channel } = await onLivePage(ws, conversationId);
  const msg = await lastInboundMessage(conv.id);
  if (!msg) throw new AppError(400, "مفيش رسالة نرد عليها", "nothing_to_answer");
  if (versioned(conv)) await captureForPerson(channel, conv, msg, 1); // says why, before a model is asked
  return processConversation({ ...ws, auto_reply_enabled: false }, channel, conv, msg, { draftOnly: true, reviewed: true });
}
