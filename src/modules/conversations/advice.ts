import type { ConversationRow } from "@/shared/types";
import type { Classification } from "./classification";
import { canReplyPrivately, isStuck, REASON } from "./rules";

/**
 * What a person could do next with a conversation, and why. Plain rules over what is already
 * known: nothing is asked of the model, and nothing here acts.
 */

export type Act = "send" | "redraft" | "assign_me" | "spam" | "hide" | "done" | "settle" | "reconnect" | "answer_faq";

export interface Advice {
  act: Act;
  why: string;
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
export function escalation({ conv, classification: c, unknownSend }: Pick<AdviceInput, "conv" | "classification" | "unknownSend">): string | null {
  if (conv.status === "done" || conv.status === "ignored" || conv.status === "replied" || conv.status === "auto_replied") return null;
  if (unknownSend) return "فيه رد مش مؤكد إذا كان وصل. حسمه قبل أي حاجة.";
  if (c?.isHostile) return "الشخص متضايق. رد هادي منك إنت أحسن من أي رد جاهز.";
  if (conv.category === "complaint") return "دي شكوى قدام الناس. كل ما الرد يبقى أسرع، يبقى أحسن.";
  if (conv.category === "job_request") return "ده طلب شغل. كلّمه بنفسك.";
  return null;
}

/** In the order a careful person would do them. At most three. */
export function advise(i: AdviceInput): Advice[] {
  const { conv, classification: c } = i;
  const open = ["new", "pending_approval", "needs_owner", "error"].includes(conv.status);
  if (!open) return [];
  const out: Advice[] = [];
  if (i.unknownSend) return [{ act: "settle", why: "نتأكد الأول إن الرد اللي فات وصل" }];
  if (!i.channelActive) out.push({ act: "reconnect", why: "الحساب محتاج يتربط تاني قبل ما نقدر نرد" });
  if (conv.category === "spam" || (conv.decision_reason ?? "").startsWith("might be spam")) {
    out.push({ act: "spam", why: "شكله سبام" });
    if (conv.kind === "comment") out.push({ act: "hide", why: "يختفي من قدام الناس كمان" });
  }
  if (escalation(i) && conv.assigned_to !== i.userId) out.push({ act: "assign_me", why: "محتاجة شخص يتابعها" });
  if (conv.category === "faq" && conv.decision_reason === "faq answer is missing or not filled in") out.push({ act: "answer_faq", why: "اكتب إجابتها مرة، والمساعد يستخدمها بعد كده" });
  const canSend = conv.kind === "comment" || canReplyPrivately(conv.last_inbound_at);
  if (i.hasDraft && canSend && i.channelActive) out.push({ act: "send", why: "راجع المسودة وابعتها" });
  else if (!i.hasDraft && conv.category !== "spam" && (conv.status === "error" || isStuck(conv) || conv.decision_reason === REASON.replyRejected)) out.push({ act: "redraft", why: "مفيش مسودة جاهزة" });
  if (!canSend) out.push({ act: "done", why: "عدى 24 ساعة، وميتا مش هتسمح بالرد من هنا. رد من التطبيق نفسه واقفلها" });
  if (c && c.category === "other" && !i.hasDraft) out.push({ act: "done", why: "مش محتاجة رد غالبًا" });
  return out.slice(0, 3);
}
