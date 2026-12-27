import type { Purpose } from "@/lib/llm/types";
import type { Ending } from "@/modules/agent/state";
import type { ToolName } from "@/modules/tools/catalog";
import type { Permission } from "@/modules/tools/tool";
import type { ApprovalStatus } from "@/shared/types";
import { text } from "..";

interface Records {
  ending: Record<Ending | "running", string>;
  tool: Record<ToolName, { label: string; what: string }>;
  thought: Record<string, string>;
  purpose: Record<Purpose, string>;
  permission: Record<Permission, string>;
  approval: Record<ApprovalStatus, string>;
}

/** Names for what the agent's records hold. */
export const records = text<Records>(
  {
    ending: {
      running: "شغال دلوقتي", completed: "خلصها لوحده", awaiting_approval: "ساب مسودة", escalated: "حولها ليك", yielded: "حد من الفريق سبقه", uncertain: "مش مؤكد وصلت",
      failed: "حصل خطأ", timed_out: "طوّل ووقف", limit_reached: "وصل للحد", cancelled: "اتوقف", interrupted: "اتقطع",
    },
    tool: {
      get_conversation: { label: "يقرا المحادثة", what: "الرسايل والبوست وحالة المحادثة" },
      get_customer: { label: "يفتكر الشخص", what: "محادثاته اللي فاتت على نفس الحساب" },
      search_brand_knowledge: { label: "يدوّر في معلوماتك", what: "الأسئلة المتكررة والأسعار والسياسات والمستندات" },
      recall_memory: { label: "يراجع ملاحظاتك", what: "الملاحظات اللي كتبتها عن الشغل" },
      read_post: { label: "يقرا البوست", what: "نص البوست اللي عليه الكومنت" },
      generate_reply_draft: { label: "يكتب مسودة", what: "رد بأسلوبك، من غير ما يبعته" },
      reply_to_facebook_comment: { label: "يرد على كومنت فيسبوك", what: "رد علني على الصفحة" },
      reply_to_instagram_comment: { label: "يرد على كومنت إنستجرام", what: "رد علني على الحساب" },
      reply_to_private_message: { label: "يرد على رسالة خاصة", what: "في خلال 24 ساعة من رسالة الشخص" },
      hide_comment: { label: "يخفي كومنت", what: "المساعد مايقدرش يعملها لوحده أبدًا" },
      request_approval: { label: "يطلب موافقتك", what: "يحط الرد قدامك قبل ما يتبعت" },
      send_telegram_notification: { label: "ينبهك على تليجرام", what: "لما ييجي طلب شغل أو شكوى" },
      mark_conversation_handled: { label: "يقفل محادثة", what: "في صندوق الوارد بس" },
      escalate_conversation: { label: "يحوّلها ليك", what: "لما الموضوع محتاج شخص" },
    },
    thought: { classify: "يفهم الرسالة" },
    purpose: { classify: "فهم الرسايل", draft: "كتابة المسودات", assist: "مساعد الردود", caption: "الكابشن", plan: "خطة الأسبوع", report: "التقرير الأسبوعي" },
    permission: {
      "conversation:read": "قراية المحادثات", "conversation:write": "تعديل حالة المحادثة", "customer:read": "قراية تاريخ الشخص", "knowledge:read": "قراية المعلومات", "memory:read": "قراية الملاحظات",
      "reply:draft": "كتابة مسودات", "reply:send": "إرسال ردود", "owner:notify": "إرسال تنبيه ليك", "content:moderate": "إخفاء كلام الناس",
    },
    approval: { pending: "مستنية قرارك", approved: "اتوافق عليها وبتتنفذ", executed: "اتنفذت", execution_failed: "ماتنفذتش", rejected: "اترفضت", expired: "وقتها خلص", cancelled: "اتلغت" },
  },
  {
    ending: {
      running: "Working now", completed: "Finished on its own", awaiting_approval: "Left a draft", escalated: "Handed to you", yielded: "Someone on the team was faster", uncertain: "Not sure it arrived",
      failed: "Error", timed_out: "Took too long and stopped", limit_reached: "Reached a limit", cancelled: "Stopped", interrupted: "Cut off",
    },
    tool: {
      get_conversation: { label: "Reads the conversation", what: "Messages, the post, and where it stands" },
      get_customer: { label: "Remembers the person", what: "Their earlier conversations on the same account" },
      search_brand_knowledge: { label: "Searches your information", what: "Common questions, prices, policies and documents" },
      recall_memory: { label: "Checks your notes", what: "The notes you wrote about the business" },
      read_post: { label: "Reads the post", what: "The text of the post under which someone commented" },
      generate_reply_draft: { label: "Writes a draft", what: "A reply in your style, without sending it" },
      reply_to_facebook_comment: { label: "Answers a Facebook comment", what: "A public reply on the page" },
      reply_to_instagram_comment: { label: "Answers an Instagram comment", what: "A public reply on the account" },
      reply_to_private_message: { label: "Answers a private message", what: "Within 24 hours of the person's message" },
      hide_comment: { label: "Hides a comment", what: "The assistant can never do this on its own" },
      request_approval: { label: "Asks for your approval", what: "Puts the reply in front of you before it's sent" },
      send_telegram_notification: { label: "Alerts you on Telegram", what: "When a job request or a complaint comes in" },
      mark_conversation_handled: { label: "Closes a conversation", what: "In the inbox only" },
      escalate_conversation: { label: "Hands it to you", what: "When it needs a person" },
    },
    thought: { classify: "Understands the message" },
    purpose: { classify: "Understanding messages", draft: "Writing drafts", assist: "Reply helper", caption: "Captions", plan: "Weekly plan", report: "Weekly report" },
    permission: {
      "conversation:read": "Read conversations", "conversation:write": "Change a conversation's status", "customer:read": "Read the person's history", "knowledge:read": "Read information", "memory:read": "Read notes",
      "reply:draft": "Write drafts", "reply:send": "Send replies", "owner:notify": "Alert you", "content:moderate": "Hide what people wrote",
    },
    approval: { pending: "Waiting for you", approved: "Approved, being carried out", executed: "Carried out", execution_failed: "Not carried out", rejected: "Rejected", expired: "Expired", cancelled: "Cancelled" },
  },
);

type Words = (typeof records)["ar"];
/** A step's name, or the name as stored when it is one we don't know. */
export const stepLabel = (w: Words, name: string) => (Object.hasOwn(w.tool, name) ? w.tool[name as ToolName].label : (w.thought[name] ?? name));
export const endingLabel = (w: Words, status: string) => w.ending[status as Ending] ?? status;

export const ENDING_TONE: Record<Ending | "running", "success" | "warning" | "error" | "neutral"> = {
  running: "neutral", completed: "success", awaiting_approval: "success", escalated: "warning", yielded: "neutral", uncertain: "error", failed: "error", timed_out: "error", limit_reached: "error", cancelled: "neutral", interrupted: "error",
};
export const endingTone = (status: string) => ENDING_TONE[status as Ending] ?? "neutral";
