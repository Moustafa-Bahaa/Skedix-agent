import type { Purpose } from "@/lib/llm/types";
import type { Ending } from "@/modules/agent/state";
import type { ToolName } from "@/modules/tools/catalog";
import type { Permission } from "@/modules/tools/tool";
import type { ApprovalStatus } from "@/shared/types";

/** Names on screen for what the agent's records hold. */

export const ENDING: Record<Ending | "running", { label: string; tone: "ok" | "wait" | "bad" | "" }> = {
  running: { label: "شغال دلوقتي", tone: "" },
  completed: { label: "خلصها لوحده", tone: "ok" },
  awaiting_approval: { label: "ساب مسودة", tone: "ok" },
  escalated: { label: "حولها ليك", tone: "wait" },
  yielded: { label: "حد من الفريق سبقه", tone: "" },
  uncertain: { label: "مش مؤكد وصلت", tone: "bad" },
  failed: { label: "حصل خطأ", tone: "bad" },
  timed_out: { label: "طوّل ووقف", tone: "bad" },
  limit_reached: { label: "وصل للحد", tone: "bad" },
  cancelled: { label: "اتوقف", tone: "" },
  interrupted: { label: "اتقطع", tone: "bad" },
};

export const TOOL: Record<ToolName, { label: string; what: string }> = {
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
};
export const toolLabel = (name: string) => (Object.hasOwn(TOOL, name) ? TOOL[name as ToolName].label : name === "classify" ? "يفهم الرسالة" : name);

export const PURPOSE: Record<Purpose, string> = {
  classify: "فهم الرسايل",
  draft: "كتابة المسودات",
  assist: "مساعد الردود",
  caption: "الكابشن",
  plan: "خطة الأسبوع",
  report: "التقرير الأسبوعي",
};

export const PERMISSION: Record<Permission, string> = {
  "conversation:read": "قراية المحادثات",
  "conversation:write": "تعديل حالة المحادثة",
  "customer:read": "قراية تاريخ الشخص",
  "knowledge:read": "قراية المعلومات",
  "memory:read": "قراية الملاحظات",
  "reply:draft": "كتابة مسودات",
  "reply:send": "إرسال ردود",
  "owner:notify": "إرسال تنبيه ليك",
  "content:moderate": "إخفاء كلام الناس",
};

export const APPROVAL: Record<ApprovalStatus, { label: string; tone: "ok" | "wait" | "bad" | "" }> = {
  pending: { label: "مستنية قرارك", tone: "wait" },
  approved: { label: "اتوافق عليها وبتتنفذ", tone: "" },
  executed: { label: "اتنفذت", tone: "ok" },
  execution_failed: { label: "ماتنفذتش", tone: "bad" },
  rejected: { label: "اترفضت", tone: "" },
  expired: { label: "وقتها خلص", tone: "" },
  cancelled: { label: "اتلغت", tone: "" },
};
