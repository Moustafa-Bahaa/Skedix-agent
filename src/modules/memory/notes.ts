import { z } from "zod";
import { findConversation, logAction } from "@/lib/db";
import { findLinks, plainText } from "@/lib/links";
import { countMemories, deleteMemory, insertMemory, listMemoryRows } from "@/lib/memory-store";
import { AppError, NotFoundError } from "@/shared/errors";
import { log } from "@/shared/log";
import { isUuid, storable } from "@/shared/text";
import type { WorkspaceRow } from "@/shared/types";

/**
 * Long-term memory: short notes about the business that a person chose to keep ("the
 * giveaway ends Friday"). Background for whoever answers, not facts to quote: those are
 * knowledge. The agent reads them and can't write them.
 */

const MAX_NOTES = 50;

export const NoteInput = z.strictObject({
  text: z.string().trim().min(1).max(300),
  expiresAt: z.iso.datetime({ offset: true }).nullable().default(null),
  /** The conversation it came from: the note is deleted with it. */
  conversationId: z.uuid().nullable().default(null),
});
export type NoteInput = z.infer<typeof NoteInput>;

/** A phone number, an email or a chat link belongs to a person, and has no place in a note about the business. */
const personal = (t: string) => findLinks(t).some((l) => l.kind === "contact") || /\+?\d[\d\s-]{7,}\d/.test(plainText(t));

export async function addNote(ws: WorkspaceRow, input: NoteInput, actor: string) {
  if (personal(input.text)) throw new AppError(400, "شيل رقم التليفون أو الإيميل: الملاحظات دي عن الشغل، مش بيانات ناس", "note_has_personal_data");
  if (input.expiresAt && Date.parse(input.expiresAt) <= Date.now()) throw new AppError(400, "تاريخ الانتهاء عدّى خلاص", "date_in_past");
  if (input.conversationId && !(await findConversation(ws.id, input.conversationId))) throw new NotFoundError();
  if ((await countMemories(ws.id)) >= MAX_NOTES) throw new AppError(422, `وصلت لأقصى عدد ملاحظات (${MAX_NOTES}). امسح حاجة قديمة الأول`, "notes_limit", { max: MAX_NOTES });
  const row = await insertMemory({ workspace_id: ws.id, text: storable(input.text), conversation_id: input.conversationId, created_by: actor, expires_at: input.expiresAt });
  await logAction(ws, "memory_added", row.id, { actor }).catch((e) => log.error("[audit]", e));
  return row;
}

/** The notes in use now, newest first. */
export const listNotes = (ws: Pick<WorkspaceRow, "id">, limit = MAX_NOTES) => listMemoryRows(ws.id, limit);

export async function removeNote(ws: WorkspaceRow, id: string, actor: string) {
  if (!isUuid(id) || !(await deleteMemory(ws.id, id))) throw new NotFoundError();
  await logAction(ws, "memory_deleted", id, { actor }).catch((e) => log.error("[audit]", e));
}
