import { findConversation, findOwnChannel, logAction, memberRole, setAssignee, setReadUpTo } from "@/lib/db";
import { AppError, DatabaseError, NotFoundError, PageNotLiveError } from "@/shared/errors";
import { log } from "@/shared/log";
import { isUuid } from "@/shared/text";
import type { ConversationRow, WorkspaceRow } from "@/shared/types";

/** Working on the inbox together: who takes care of a conversation, and what was read. */

/** 42703 and PGRST204: the columns of migration 0012 are not there yet. */
const missing = (err: unknown) => err instanceof DatabaseError && ["42703", "PGRST204"].includes(err.code ?? "");

async function own(ws: WorkspaceRow, id: string): Promise<ConversationRow> {
  const conv = await findConversation(ws.id, id);
  if (!conv) throw new NotFoundError();
  return conv;
}

/** Gives it to a member of this workspace, or to nobody. */
export async function assign(ws: WorkspaceRow, conversationId: string, to: string | null, actor: string) {
  const conv = await own(ws, conversationId);
  if ((await findOwnChannel(ws.id, conv.channel_id))?.moved_at) throw new PageNotLiveError("page_moved");
  if (to && (!isUuid(to) || !(await memberRole(ws.id, to)))) throw new AppError(400, "الشخص ده مش في الفريق", "assignee_not_member");
  if ((conv.assigned_to ?? null) === to) return;
  await setAssignee(ws.id, conv.id, to).catch((err) => {
    throw missing(err) ? new AppError(503, "التوزيع على الفريق لسه مش جاهز على السيرفر", "assignment_unavailable") : err;
  });
  await logAction(ws, "assigned", conv.id, { actor, from: conv.assigned_to ?? null, to }).catch((e) => log.error("[audit]", e));
}

/** Read as far as the person could see (`upTo`), so a message that arrives meanwhile stays new. */
export async function markRead(ws: WorkspaceRow, conversationId: string, upTo: string | null) {
  const conv = await own(ws, conversationId);
  await setReadUpTo(ws.id, conv.id, upTo).catch((err) => {
    if (!missing(err)) throw err; // before the migration nothing is unread anyway
  });
}
