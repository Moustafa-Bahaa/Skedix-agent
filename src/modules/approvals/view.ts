import { countPendingApprovals, latestApprovalOf } from "@/lib/approval-store";
import { findConversationsById, textsOfMessages } from "@/lib/db";
import { mayDecide } from "@/modules/policy/settings";
import { log } from "@/shared/log";
import type { ApprovalRow, ApprovalStatus, ConversationRow, Role, WorkspaceRow } from "@/shared/types";
import { listApprovals } from "./decisions";

/** Approvals as the screens show them. Reads only; decisions go through /api/approvals. */

export interface ApprovalView {
  request: ApprovalRow;
  /** Null when the conversation is gone. */
  conversation: Pick<ConversationRow, "id" | "platform" | "kind" | "contact_name" | "post_text"> | null;
  /** What the person wrote, that this answers. */
  message: string | null;
  mayDecide: boolean;
}

export async function approvalQueue(ws: WorkspaceRow, role: Role, status: ApprovalStatus | null): Promise<ApprovalView[]> {
  const rows = await listApprovals(ws, status);
  const ids = [...new Set(rows.map((a) => a.conversation_id))];
  const [convs, messages] = await Promise.all([findConversationsById(ws.id, ids), textsOfMessages(ws.id, rows.flatMap((a) => a.message_id ?? []))]);
  const byId = new Map(convs.map((c) => [c.id, c]));
  return rows.map((request) => {
    const c = byId.get(request.conversation_id);
    return {
      request,
      conversation: c ? { id: c.id, platform: c.platform, kind: c.kind, contact_name: c.contact_name, post_text: c.post_text } : null,
      message: (request.message_id && messages.get(request.message_id)) || null,
      mayDecide: mayDecide(ws, role, request.risk),
    };
  });
}

export const latestApproval = (ws: WorkspaceRow, conversationId: string) => latestApprovalOf(ws.id, conversationId);

/** For the badge in the menu. A failure there must not take the page down. */
export const pendingApprovals = (ws: WorkspaceRow) => countPendingApprovals(ws.id).catch((err) => (log.error("[approval] not counted:", err), 0));
