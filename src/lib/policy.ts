import type { BrandProfile } from "./brand";
import type { Classification } from "./ai/comments";

export type Decision =
  | { action: "auto_reply"; reason: string }
  | { action: "needs_approval"; reason: string }
  | { action: "notify_only"; reason: string }
  | { action: "ignore"; reason: string };

export interface PolicyContext {
  autoReplyEnabled: boolean;
  autoRepliesLastHour: number;
  replyConfidence?: number;
  /** The comment itself, for checks that need the words (clear spam). */
  text?: string;
}

/** Links, phone numbers or "DM me to earn" style promotion: spam we can close without asking. */
export function isClearSpam(text: string): boolean {
  return (
    /(https?:\/\/|www\.|\b[a-z0-9-]+\.(com|net|io|me|link|ly|site|shop|store)\b|t\.me\/|wa\.me\/|bit\.ly)/i.test(text) ||
    /(\+?\d[\d\s-]{9,}\d)/.test(text)
  );
}

/**
 * The single place that decides what the agent may do on its own.
 * Default is always "needs_approval"; automatic replies need every check to pass.
 */
export function decide(cls: Classification, brand: BrandProfile, ctx: PolicyContext): Decision {
  // Only obvious spam is closed silently; a short or odd comment the model calls spam
  // (a name, one word, a joke) waits for the owner instead of disappearing.
  if (cls.category === "spam") {
    if (ctx.text !== undefined && isClearSpam(ctx.text)) return { action: "ignore", reason: "spam" };
    return { action: "needs_approval", reason: "might be spam: owner decides" };
  }
  if (cls.category === "complaint" || cls.category === "job_request" || cls.isHostile) {
    return { action: "notify_only", reason: "complaint, job request or hostile comment: owner handles it" };
  }
  if (cls.mentionsMoneyOrPromise) {
    return { action: "needs_approval", reason: "mentions money, deadlines or a promise" };
  }

  const rules = brand.autoReply;
  const allowed = (rules.categories as string[]).includes(cls.category);
  if (!ctx.autoReplyEnabled) return { action: "needs_approval", reason: "auto-reply is turned off" };
  if (!allowed) return { action: "needs_approval", reason: `category "${cls.category}" needs approval` };
  if (cls.category === "faq" && !cls.faqId) return { action: "needs_approval", reason: "faq without a matching answer" };
  if (cls.confidence < rules.minConfidence) return { action: "needs_approval", reason: "low classification confidence" };
  if (ctx.replyConfidence !== undefined && ctx.replyConfidence < rules.minConfidence) {
    return { action: "needs_approval", reason: "low reply confidence" };
  }
  if (ctx.autoRepliesLastHour >= rules.maxPerHour) {
    return { action: "needs_approval", reason: "hourly auto-reply limit reached" };
  }
  return { action: "auto_reply", reason: `${cls.category} within auto-reply rules` };
}

/** Last line of defence before anything is posted automatically. */
export function violatesBrand(text: string, brand: BrandProfile): string | null {
  const lower = text.toLowerCase();
  for (const w of brand.bannedWords) {
    if (w && lower.includes(w.toLowerCase())) return `contains banned word "${w}"`;
  }
  if (/https?:\/\//i.test(text)) return "contains a link";
  return null;
}
