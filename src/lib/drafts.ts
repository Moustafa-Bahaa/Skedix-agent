import { log } from "@/shared/log";
import type { DraftRow, DraftSource } from "@/shared/types";
import { cancelApprovalsOf } from "./approval-store";
import { insertDraftRow, pendingDraft, rejectPendingDrafts, updateDraft } from "./db";

/** Drafts and the approvals asked for them change together. The draft leads: failing to cancel is logged, and approving checks the draft again. */

const cancel = (ids: string[], note: string) => cancelApprovalsOf(ids, note).catch((err) => log.error("[approval] not cancelled:", err));

/** A newer draft replaces any pending one for the same conversation. */
export async function insertDraft(d: { conversation_id: string; message_id: string | null; text: string; model: string; confidence: number; sources?: DraftSource[] }): Promise<DraftRow> {
  await cancel(await rejectPendingDrafts(d.conversation_id), "replaced by a newer reply");
  return insertDraftRow(d);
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
