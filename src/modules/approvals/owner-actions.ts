import { processConversation } from "@/lib/agent";
import {
  findConversation,
  getChannel,
  getDraft,
  lastInboundMessage,
  logAction,
  updateConversation,
  updateDraft,
  dropPendingDraft,
} from "@/lib/db";
import {
  draftKey,
  resolveUnknown,
  SendConflictError,
  sendOnce,
  textKey,
  UnknownSendError,
  type Resolution,
} from "@/lib/outbound";
import { REASON } from "@/modules/conversations/rules";
import { platformOf } from "@/modules/integrations";
import { AppError, ConflictError, isGone, NotFoundError } from "@/shared/errors";
import type { ConversationRow, WorkspaceRow } from "@/shared/types";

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
    super(410, "الكومنت ده اتمسح من على المنصة، فاتقفل هنا");
  }
}

/** Sends the owner's reply (an approved draft, edited or not, or their own text). */
export async function sendOwnerReply(ws: WorkspaceRow, conversationId: string, text: string, draftId?: string, actor: string | null = null) {
  const conv = await ownConversation(ws, conversationId);
  const body = text.trim();
  if (!body) throw new AppError(400, "الرد فاضي");
  const channel = await getChannel(conv.channel_id);
  const draft = draftId ? await getDraft(draftId) : null;
  if (draft && (draft.conversation_id !== conv.id || draft.status !== "pending")) throw new ConflictError("المسودة دي اتعاملت خلاص");

  const target = await lastInboundMessage(conv.id);
  try {
    // Two people (or two clicks) approving at once: the database lets one through.
    const out = await sendOnce({
      ws, channel, conv, target, kind: "owner_reply", text: body, draftId: draft?.id, actor,
      key: draft ? draftKey(draft.id) : textKey(conv.id, target?.id ?? null, body),
      stillWanted: draft ? async () => (await getDraft(draft.id)).status === "pending" : undefined,
    });
    if (out.status === "unknown") throw new UnknownSendError();
    if (out.status === "superseded") throw new SendConflictError("المسودة دي اتغيرت أو اتقفلت. حدّث الصفحة وشوف آخر نسخة.");
    if (out.status === "already_sent") throw new SendConflictError("الرد ده اتبعت قبل كده");
    if (out.status === "busy") throw new SendConflictError("فيه رد تاني في المحادثة دي بيتبعت أو لسه مش متأكدين منه. افتحها وشوف حصل إيه.");
    return { ok: true as const, id: out.id };
  } catch (err) {
    if (err instanceof SendConflictError) throw err;
    if (conv.kind === "comment" && isGone(err)) {
      if (draft) await updateDraft(draft.id, { status: "rejected", error: String(err), decided_at: new Date().toISOString() });
      await updateConversation(conv.id, { status: "ignored", error: null, decision_reason: REASON.deletedOnPlatform });
      throw new CommentGoneError();
    }
    if (draft) await updateDraft(draft.id, { status: "failed", error: String(err) });
    throw err;
  }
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
export async function hideSpam(ws: WorkspaceRow, conversationId: string) {
  const conv = await ownConversation(ws, conversationId);
  if (conv.kind !== "comment") throw new AppError(400, "الكومنتات بس هي اللي ينفع تتخفي");
  const channel = await getChannel(conv.channel_id);
  const last = await lastInboundMessage(conv.id);
  await platformOf(channel).hideComment(channel, last?.external_id ?? conv.thread_key);
  await setConversationDone(ws, conv.id);
  await updateConversation(conv.id, { status: "ignored", decision_reason: REASON.hiddenByOwner });
  await logAction(ws, "hide_comment", conv.id, { platform: channel.platform });
}

/** Writes a fresh draft for a conversation (the "write another reply" button). */
export async function redraft(ws: WorkspaceRow, conversationId: string) {
  const conv = await ownConversation(ws, conversationId);
  const msg = await lastInboundMessage(conv.id);
  if (!msg) throw new AppError(400, "مفيش رسالة نرد عليها");
  const channel = await getChannel(conv.channel_id);
  return processConversation({ ...ws, auto_reply_enabled: false }, channel, conv, msg, { draftOnly: true });
}
