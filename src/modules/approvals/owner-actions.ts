import { processConversation } from "@/lib/agent";
import { findConversation, getChannel, getDraft, lastInboundMessage, logAction, updateConversation } from "@/lib/db";
import { dropPendingDraft } from "@/lib/drafts";
import { resolveUnknown, SendConflictError, UnknownSendError, type Resolution } from "@/lib/outbound";
import { REASON } from "@/modules/conversations/rules";
import { AppError, ConflictError, NotFoundError } from "@/shared/errors";
import type { ConversationRow, Role, WorkspaceRow } from "@/shared/types";
import { decideInInbox } from "./decisions";
import { hideComment, sendDecidedReply } from "./deliver";

/**
 * What a person does from the inbox: approve or write a reply, settle an unknown one, close,
 * reopen, hide, or ask for another draft. Sending still goes through lib/outbound.ts.
 */

/** Every action starts here: an id from a request is only good inside the person's own workspace. */
async function ownConversation(ws: WorkspaceRow, id: string): Promise<ConversationRow> {
  const conv = await findConversation(ws.id, id);
  if (!conv) throw new NotFoundError();
  return conv;
}

/** The comment was deleted (or hidden) on the platform, so it can't be answered any more. */
export class CommentGoneError extends AppError {
  constructor() {
    super(410, "الكومنت ده اتمسح من على المنصة، فاتقفل هنا", "comment_gone");
  }
}

/**
 * Sends the owner's reply (an approved draft, edited or not, or their own text). Sending a
 * draft is a decision on what the agent proposed, so it is checked and recorded as one.
 */
export async function sendOwnerReply(ws: WorkspaceRow, conversationId: string, text: string, draftId?: string, actor: string | null = null, role: Role = "member") {
  const conv = await ownConversation(ws, conversationId);
  const body = text.trim();
  if (!body) throw new AppError(400, "الرد فاضي", "reply_empty");
  const channel = await getChannel(conv.channel_id);
  const draft = draftId ? await getDraft(draftId) : null;
  if (draft && (draft.conversation_id !== conv.id || draft.status !== "pending")) throw new ConflictError("المسودة دي اتعاملت خلاص", "draft_already_handled");

  const target = await lastInboundMessage(conv.id);
  const ended = draft ? await decideInInbox({ ws, channel, conv, msg: target }, draft, body, { id: actor, role }) : async () => {};
  // Two people (or two clicks) sending at once: the database lets one through.
  const out = await sendDecidedReply({ ws, channel, conv, target, actor }, body, draft).catch(async (error) => {
    await ended({ error });
    throw error;
  });
  await ended(out.status);
  if (out.status === "sent") return { ok: true as const, id: out.id };
  if (out.status === "gone") throw new CommentGoneError();
  if (out.status === "unknown") throw new UnknownSendError();
  if (out.status === "superseded") throw new SendConflictError("المسودة دي اتغيرت أو اتقفلت. حدّث الصفحة وشوف آخر نسخة.", "draft_changed");
  if (out.status === "already_sent") throw new SendConflictError("الرد ده اتبعت قبل كده", "already_sent");
  throw new SendConflictError("فيه رد تاني في المحادثة دي بيتبعت أو لسه مش متأكدين منه. افتحها وشوف حصل إيه.", "send_in_progress");
}

/** The owner settles a reply whose outcome is unknown (see outbound.ts). */
export async function settleUnknownSend(ws: WorkspaceRow, conversationId: string, how: Resolution, actor: string | null) {
  const conv = await ownConversation(ws, conversationId);
  return resolveUnknown(ws, await getChannel(conv.channel_id), conv, how, actor);
}

export async function setConversationDone(ws: WorkspaceRow, conversationId: string) {
  const conv = await ownConversation(ws, conversationId);
  await dropPendingDraft(conv.id);
  await updateConversation(conv.id, { status: "done", decision_reason: REASON.doneByOwner });
}

/**
 * Opens a closed conversation again: it goes back to the queue and gets a fresh draft
 * (never an automatic reply). Used for "not spam" and for anything closed by mistake.
 */
export async function reopenConversation(ws: WorkspaceRow, conversationId: string) {
  const conv = await ownConversation(ws, conversationId);
  await updateConversation(conv.id, { status: "new", category: null, error: null, decision_reason: REASON.backlog });
  await logAction(ws, "reopen", conv.id, {});
}

/** Closes a conversation as spam in Skedix only (the comment stays on the platform). */
export async function markSpam(ws: WorkspaceRow, conversationId: string) {
  const conv = await ownConversation(ws, conversationId);
  await dropPendingDraft(conv.id);
  await updateConversation(conv.id, { status: "ignored", category: "spam", decision_reason: REASON.spamByOwner });
  await logAction(ws, "mark_spam", conv.id, {});
}

/** Hides a spam comment on the platform and drops it from the inbox. */
export async function hideSpam(ws: WorkspaceRow, conversationId: string, actor: string | null = null) {
  const conv = await ownConversation(ws, conversationId);
  if (conv.kind !== "comment") throw new AppError(400, "الكومنتات بس هي اللي ينفع تتخفي", "comments_only");
  await hideComment({ ws, channel: await getChannel(conv.channel_id), conv, target: await lastInboundMessage(conv.id), actor });
}

/** Writes a fresh draft for a conversation (the "write another reply" button). */
export async function redraft(ws: WorkspaceRow, conversationId: string) {
  const conv = await ownConversation(ws, conversationId);
  const msg = await lastInboundMessage(conv.id);
  if (!msg) throw new AppError(400, "مفيش رسالة نرد عليها", "nothing_to_answer");
  const channel = await getChannel(conv.channel_id);
  return processConversation({ ...ws, auto_reply_enabled: false }, channel, conv, msg, { draftOnly: true });
}
