import { getDraft, logAction, updateConversation, updateDraft } from "@/lib/db";
import { dropPendingDraft } from "@/lib/drafts";
import { draftKey, sendOnce, textKey, type SendOutcome } from "@/lib/outbound";
import { REASON } from "@/modules/conversations/rules";
import { platformOf } from "@/modules/integrations";
import { isGone } from "@/shared/errors";
import { log } from "@/shared/log";
import type { ChannelRow, ConversationRow, DraftRow, MessageRow, WorkspaceRow } from "@/shared/types";

/** Carrying out what a person decided, whether they pressed the button in the inbox or approved a request. */

interface To {
  ws: WorkspaceRow;
  channel: ChannelRow;
  conv: ConversationRow;
  target: MessageRow | null;
  actor: string | null;
}

/**
 * Sends a reply a person stands behind. The key is the draft's, so a draft goes out once
 * whichever way it was approved. Throws only when the reply certainly was not posted: the
 * draft then stays, with the words as the person left them, to be sent again.
 */
export async function sendDecidedReply({ ws, channel, conv, target, actor }: To, text: string, draft: DraftRow | null): Promise<SendOutcome | { status: "gone" }> {
  try {
    return await sendOnce({
      ws, channel, conv, target, kind: "owner_reply", text, draftId: draft?.id, actor,
      key: draft ? draftKey(draft.id) : textKey(conv.id, target?.id ?? null, text),
      stillWanted: draft ? async () => (await getDraft(draft.id)).status === "pending" : undefined,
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
export async function hideComment({ ws, channel, conv, target, actor }: To) {
  await platformOf(channel).hideComment(channel, target?.external_id ?? conv.thread_key);
  await dropPendingDraft(conv.id);
  await updateConversation(conv.id, { status: "ignored", decision_reason: REASON.hiddenByOwner });
  await logAction(ws, "hide_comment", conv.id, { platform: channel.platform, actor });
}
