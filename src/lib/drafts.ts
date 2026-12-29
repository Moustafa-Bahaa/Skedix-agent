import { log } from "@/shared/log";
import type { ConversationRow, DraftRow, DraftSource } from "@/shared/types";
import { cancelApprovalsOf } from "./approval-store";
import { insertDraftRow, pendingDraft, rejectPendingDrafts, updateDraft } from "./db";
import { assertReadFrom, saveDraft, versioned, type MessageWork } from "./message-work";

/** Drafts and the approvals asked for them change together. The draft leads: failing to cancel is logged, and approving checks the draft again. */

const cancel = (ids: string[], note: string) => cancelApprovalsOf(ids, note).catch((err) => log.error("[approval] not cancelled:", err));

interface NewDraft {
  text: string;
  model: string;
  confidence: number;
  sources?: DraftSource[];
}

/** A newer draft replaces any pending one for the same conversation. In a private chat it is only good for the `work` it was written on. */
export async function insertDraft(conv: Pick<ConversationRow, "id" | "kind">, messageId: string | null, d: NewDraft, work?: MessageWork): Promise<DraftRow> {
  if (versioned(conv)) {
    if (!work) throw new Error("a private draft needs the work it was written on");
    assertReadFrom(work, { conv, msg: messageId ? { id: messageId } : null });
    return saveDraft(work, d);
  }
  await cancel(await rejectPendingDrafts(conv.id), "replaced by a newer reply");
  return insertDraftRow({ conversation_id: conv.id, message_id: messageId, ...d });
}

/** This draft, if it still waits, is no longer needed. */
export async function dropDraft(draft: DraftRow, note = "the conversation was answered or closed") {
  await updateDraft(draft.id, { status: "rejected", decided_at: new Date().toISOString() });
  await cancel([draft.id], note);
}

/** The waiting draft, if any, is no longer needed: someone answered or closed the conversation. */
export async function dropPendingDraft(conversationId: string) {
  const draft = await pendingDraft(conversationId);
  if (draft) await dropDraft(draft);
}
