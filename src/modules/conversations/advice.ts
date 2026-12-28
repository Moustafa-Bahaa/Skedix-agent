import type { ConversationRow } from "@/shared/types";
import type { Classification } from "./classification";
import { canReplyPrivately, isStuck, REASON } from "./rules";

/**
 * What a person could do next with a conversation, and why. Plain rules over what is already
 * known: nothing is asked of the model, and nothing here acts.
 */

export type Act = "send" | "redraft" | "assign_me" | "spam" | "hide" | "done" | "settle" | "reconnect" | "answer_faq";

/** Why, by name. The words are in i18n/text/inbox.ts, in the language of whoever reads them. */
export type Why = "settle_first" | "account_broken" | "looks_spam" | "hide_from_people" | "needs_person" | "write_answer_once" | "draft_ready" | "no_draft" | "window_closed" | "no_reply_needed";
export type Urgent = "unknown_send" | "hostile" | "complaint" | "job_request";

export interface Advice {
  act: Act;
  why: Why;
}

export interface AdviceInput {
  conv: Pick<ConversationRow, "status" | "kind" | "category" | "decision_reason" | "last_inbound_at" | "assigned_to">;
  classification: Classification | null;
  hasDraft: boolean;
  unknownSend: boolean;
  channelActive: boolean;
  userId: string;
}

/** Why this one shouldn't wait, or null. */
export function escalation({ conv, classification: c, unknownSend }: Pick<AdviceInput, "conv" | "classification" | "unknownSend">): Urgent | null {
  if (conv.status === "done" || conv.status === "ignored" || conv.status === "replied" || conv.status === "auto_replied") return null;
  if (unknownSend) return "unknown_send";
  if (c?.isHostile) return "hostile";
  if (conv.category === "complaint") return "complaint";
  if (conv.category === "job_request") return "job_request";
  return null;
}

/** In the order a careful person would do them. At most three. */
export function advise(i: AdviceInput): Advice[] {
  const { conv, classification: c } = i;
  const open = ["new", "pending_approval", "needs_owner", "error"].includes(conv.status);
  if (!open) return [];
  const out: Advice[] = [];
  if (i.unknownSend) return [{ act: "settle", why: "settle_first" }];
  if (!i.channelActive) out.push({ act: "reconnect", why: "account_broken" });
  if (conv.category === "spam" || (conv.decision_reason ?? "").startsWith("might be spam")) {
    out.push({ act: "spam", why: "looks_spam" });
    if (conv.kind === "comment") out.push({ act: "hide", why: "hide_from_people" });
  }
  if (escalation(i) && conv.assigned_to !== i.userId) out.push({ act: "assign_me", why: "needs_person" });
  if (conv.category === "faq" && conv.decision_reason === "faq answer is missing or not filled in") out.push({ act: "answer_faq", why: "write_answer_once" });
  const canSend = conv.kind === "comment" || canReplyPrivately(conv.last_inbound_at);
  if (i.hasDraft && canSend && i.channelActive) out.push({ act: "send", why: "draft_ready" });
  else if (!i.hasDraft && conv.category !== "spam" && (conv.status === "error" || isStuck(conv) || conv.decision_reason === REASON.replyRejected)) out.push({ act: "redraft", why: "no_draft" });
  if (!canSend) out.push({ act: "done", why: "window_closed" });
  if (c && c.category === "other" && !i.hasDraft) out.push({ act: "done", why: "no_reply_needed" });
  return out.slice(0, 3);
}
