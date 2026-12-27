import { findOwnChannel, getDraft, getWorkspace, logAction, repliedSince, updateConversation, updateDraft } from "@/lib/db";
import { dropPendingDraft } from "@/lib/drafts";
import { draftKey, sendOnce, textKey, type SendOutcome } from "@/lib/outbound";
import { REASON } from "@/modules/conversations/rules";
import { platformOf } from "@/modules/integrations";
import { AppError, isGone, PageNotLiveError } from "@/shared/errors";
import { log } from "@/shared/log";
import type { ApprovalRow, ChannelRow, ConversationRow, DraftRow, MessageRow, WorkspaceRow } from "@/shared/types";
import { maySend, type Person } from "./authority";

/** Carrying out what a person decided, whether they pressed the button in the inbox or approved a request. */

export const needsApproval = () => new AppError(403, "الإجراء ده محتاج موافقة صاحب المساحة أو أدمن", "approval_role_required");

interface To {
  ws: WorkspaceRow;
  channel: ChannelRow;
  conv: ConversationRow;
  target: MessageRow | null;
}

/**
 * On whose word a reply leaves: an approval the tool engine has just used up (it checked who gave
 * it), or the person sending it, who must be allowed to send it without one.
 */
export type Authority = { approval: { by: string | null; author: string | null; executor: string | null } } | { person: Person; author: string | null; open: ApprovalRow | null };

/**
 * The one door for a reply a person stands behind, whether they pressed the button in the inbox,
 * sent it to many, or approved a request. Who may send is checked here once more, with the policy
 * as it is in the database now. The key is the draft's, so a draft goes out once whichever way it
 * was approved; and it doesn't go out if another reply did since it was written. Throws only when
 * the reply certainly was not posted: the draft then stays, with the words as the person left
 * them, to be sent again.
 */
export async function sendDecidedReply({ ws, channel, conv, target }: To, text: string, draft: DraftRow | null, on: Authority): Promise<SendOutcome | { status: "gone" }> {
  const since = draft?.created_at ?? new Date().toISOString();
  if ("person" in on && !maySend((await getWorkspace(ws.id)) ?? { policy: { unreadable: true } }, on.person, { ws, channel, conv, msg: target }, text, draft, on.open)) throw needsApproval();
  const by = "person" in on ? { actor: on.person.id, createdBy: on.author, approvedBy: on.person.id } : { actor: on.approval.executor, createdBy: on.approval.author, approvedBy: on.approval.by };
  try {
    return await sendOnce({
      ws, channel, conv, target, kind: "owner_reply", text, draftId: draft?.id, ...by,
      key: draft ? draftKey(draft.id) : textKey(conv.id, target?.id ?? null, text),
      stillWanted: async () => (!draft || (await getDraft(draft.id)).status === "pending") && !(await repliedSince(conv.id, since)),
    });
  } catch (err) {
    if (conv.kind === "comment" && isGone(err)) {
      if (draft) await updateDraft(draft.id, { status: "rejected", error: String(err), decided_at: new Date().toISOString() });
      await updateConversation(conv.id, { status: "ignored", error: null, decision_reason: REASON.deletedOnPlatform });
      return { status: "gone" };
    }
    if (draft) await updateDraft(draft.id, { final_text: text, error: String(err) }).catch((e) => log.error("[draft] failed attempt not noted:", e));
    throw err;
  }
}

/** Hides a comment on the platform and closes it in the inbox. Hiding twice changes nothing. */
export async function hideComment({ ws, channel: { id }, conv, target, actor }: To & { actor: string | null }) {
  // Read again right before: with the page's own token, and only while this workspace has the page.
  const channel = await findOwnChannel(ws.id, id);
  if (channel?.status !== "active") throw new PageNotLiveError(channel && !channel.moved_at ? "channel_not_connected" : "page_moved");
  await platformOf(channel).hideComment(channel, target?.external_id ?? conv.thread_key);
  await dropPendingDraft(conv.id);
  await updateConversation(conv.id, { status: "ignored", decision_reason: REASON.hiddenByOwner });
  await logAction(ws, "hide_comment", conv.id, { platform: channel.platform, actor });
}
