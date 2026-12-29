import { findOwnChannel, getDraft, getWorkspace, lastInboundMessage, repliedSince, updateConversation, updateDraft } from "@/lib/db";
import type { MessageWork } from "@/lib/message-work";
import { hideOnce } from "@/lib/moderation";
import { draftKey, sendOnce, textKey, type SendOutcome } from "@/lib/outbound";
import { observing } from "@/lib/processing-mode";
import { REASON } from "@/modules/conversations/rules";
import { platformOf } from "@/modules/integrations";
import { AppError, isGone, PageNotLiveError } from "@/shared/errors";
import { log, reason } from "@/shared/log";
import type { ApprovalRow, ChannelRow, ConversationRow, DraftRow, MessageRow, WorkspaceRow } from "@/shared/types";
import { maySend, type Person } from "./authority";

/** Carrying out what a person decided, whether they pressed the button in the inbox or approved a request. */

/**
 * Whether the person wrote again after what the draft answers. Normally the agent then writes a new
 * draft in place of the old one. In observe mode nobody does, so the old one must not go out as an answer.
 */
export const outrun = (draft: DraftRow, latest: { id: string } | null) => observing() && draft.message_id !== (latest?.id ?? null);

export const needsApproval = () => new AppError(403, "الإجراء ده محتاج موافقة صاحب المساحة أو أدمن", "approval_role_required");

interface To {
  ws: WorkspaceRow;
  channel: ChannelRow;
  conv: ConversationRow;
  target: MessageRow | null;
  /** Private chats: what it was decided on (lib/message-work.ts). */
  work?: MessageWork;
}

/**
 * On whose word a reply leaves: an approval the tool engine has just used up (it checked who gave
 * it), or the person sending it, who must be allowed to send it without one.
 */
export type Authority = { approval: { id: string; by: string | null; author: string | null; executor: string | null } } | { person: Person; author: string | null; open: ApprovalRow | null; approvalId?: string | null };

/**
 * The one door for a reply a person stands behind, whether they pressed the button in the inbox,
 * sent it to many, or approved a request. Who may send is checked here once more, with the policy
 * as it is in the database now. The key is the draft's, so a draft goes out once whichever way it
 * was approved; and it doesn't go out if another reply did since it was written. Throws only when
 * the reply certainly was not posted: the draft then stays, with the words as the person left
 * them, to be sent again.
 */
export async function sendDecidedReply({ ws, channel, conv, target, work }: To, text: string, draft: DraftRow | null, on: Authority): Promise<SendOutcome | { status: "gone" }> {
  const since = draft?.created_at ?? new Date().toISOString();
  if ("person" in on && !maySend((await getWorkspace(ws.id)) ?? { policy: { unreadable: true } }, on.person, { ws, channel, conv, msg: target }, text, draft, on.open)) throw needsApproval();
  const by = "person" in on ? { actor: on.person.id, createdBy: on.author, approvedBy: on.person.id, approvalId: on.approvalId } : { actor: on.approval.executor, createdBy: on.approval.author, approvedBy: on.approval.by, approvalId: on.approval.id };
  try {
    return await sendOnce({
      ws, channel, conv, target, work, kind: "owner_reply", text, draftId: draft?.id, ...by,
      key: draft ? draftKey(draft.id) : textKey(conv.id, target?.id ?? null, text),
      stillWanted: async () => (!draft || ((await getDraft(draft.id)).status === "pending" && !outrun(draft, await lastInboundMessage(conv.id)))) && !(await repliedSince(conv.id, since)),
    });
  } catch (err) {
    if (conv.kind === "comment" && isGone(err)) {
      if (draft) await updateDraft(draft.id, { status: "rejected", error: reason(err), decided_at: new Date().toISOString() });
      await updateConversation(conv.id, { status: "ignored", error: null, decision_reason: REASON.deletedOnPlatform });
      return { status: "gone" };
    }
    // With `work`, the words were kept together with the outcome, if the draft was still there to keep them.
    if (draft && !work) await updateDraft(draft.id, { final_text: text, error: reason(err) }).catch((e) => log.error("[draft] failed attempt not noted:", e));
    throw err;
  }
}

/** Hides a comment on the platform and closes it in the inbox. Recorded before the platform is asked (lib/moderation.ts). */
export async function hideComment({ ws, channel: { id }, conv, target, actor }: To & { actor: string | null }) {
  // Read again right before: with the page's own token, and only while this workspace has the page.
  const channel = await findOwnChannel(ws.id, id);
  if (channel?.status !== "active") throw new PageNotLiveError(channel && !channel.moved_at ? "channel_not_connected" : "page_moved");
  await hideOnce({ ws, channel, conv, commentId: target?.external_id ?? conv.thread_key, actor });
}
