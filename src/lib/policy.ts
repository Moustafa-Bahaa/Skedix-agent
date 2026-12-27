import type { Classification } from "@/modules/conversations/classification";
import { personalizeReply } from "@/modules/conversations/rules";
import type { BrandProfile } from "./brand";
import { findLinks, plainText } from "./links";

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
  /** The owner lets the AI close what it is sure is spam (Settings). Off by default. */
  aiMayCloseSpam?: boolean;
}

/** The approved answer behind a faq, or null when there is no such faq or its answer was never filled in. */
export function verifiedAnswer(brand: BrandProfile, faqId: string | null): string | null {
  const answer = brand.faqs.find((f) => f.id === faqId)?.answer.trim();
  return answer && !/placeholder/i.test(answer) ? answer : null;
}

/**
 * The words an automatic reply may use, and no others: the approved faq answer as written,
 * or one of the owner's thanks. Empty when there are none.
 */
export function approvedReplies(brand: BrandProfile, cls: Pick<Classification, "category" | "faqId">, name: string | null): string[] {
  if (cls.category === "faq") {
    const answer = verifiedAnswer(brand, cls.faqId);
    return answer ? [answer] : [];
  }
  return cls.category === "praise" ? brand.praiseReplies.filter((r) => r.trim()).map((r) => personalizeReply(r, name)) : [];
}

/** Letters made uniform, so "أسعار" and "اسعار" read the same. */
const fold = (t: string) =>
  plainText(t)
    .toLowerCase()
    .replace(/[\u064b-\u0652\u0670\u0640]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي");

/** The words of a text that say something, without "ال" (or "وال", "بال") and the shortest ones. */
const keywords = (t: string) => new Set((fold(t).match(/[\p{L}\p{N}]+/gu) ?? []).map((w) => w.replace(/^[وفبك]?ال(?=..)/, "")).filter((w) => w.length > 2));

/** The approved answers whose question (or answer) shares the most words with `query`, best first. */
export function searchFaqs(brand: BrandProfile, query: string, limit = 5): { id: string; question: string; answer: string }[] {
  const wanted = [...keywords(query)];
  return brand.faqs
    .flatMap((f) => {
      const answer = verifiedAnswer(brand, f.id);
      if (!answer) return [];
      const asked = keywords([f.question, ...f.examples].join(" "));
      const said = keywords(answer);
      const score = wanted.reduce((n, w) => n + (asked.has(w) ? 3 : said.has(w) ? 1 : 0), 0);
      return score ? [{ score, hit: { id: f.id, question: f.question, answer } }] : [];
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.hit);
}

const BUSINESS_WORDS =
  /سعر|اسعار|بكام|بكم|تمنه|تمنها|ثمن|تكلف|جنيه|دولار|ريال|درهم|دينار|خصم|تخفيض|مجان|ببلاش|ضمان|مضمون|استرجاع|استرداد|متوفر|متاح|توصيل|الشحن|اوعدك|نوعدك|\b(?:price|prices|cost|costs|how much|discount|free|refund|guarantee|guaranteed|warranty|available|in stock|delivery|shipping|egp|usd|sar|aed)\b|[$€£]/g;

/** Asks about money, availability or guarantees, whatever the model thought of it. */
export function asksForBusinessFact(text: string): boolean {
  return fold(text).search(BUSINESS_WORDS) >= 0;
}

/** A number, price, availability or guarantee in a reply that the approved answer does not contain. */
export function unverifiedFact(reply: string, verified: string): string | null {
  const said = fold(reply);
  const source = fold(verified);
  const known = new Set(source.match(/\d+(?:[.,:]\d+)*/g) ?? []);
  // Digits stuck to a Latin word are part of its name (HTML5, ES6).
  for (const m of said.matchAll(/(?<![a-z\d.,:])\d+(?:[.,:]\d+)*/g)) if (!known.has(m[0])) return m[0];
  for (const m of said.matchAll(BUSINESS_WORDS)) if (!source.includes(m[0])) return m[0];
  return null;
}

/**
 * The single place that decides what the agent may do on its own.
 * Default is always "needs_approval"; automatic replies need every check to pass.
 */
export function decide(cls: Classification, brand: BrandProfile, ctx: PolicyContext): Decision {
  // Only obvious spam is closed silently; a short or odd comment the model calls spam
  // (a name, one word, a joke) waits for the owner instead of disappearing.
  // The owner decides what spam is. The AI only closes spam when the owner turned that on
  // and it is confident; otherwise a suspected spam comment waits, tagged.
  if (cls.category === "spam") {
    if (ctx.aiMayCloseSpam && cls.confidence >= 0.9) return { action: "ignore", reason: "spam (ai)" };
    return { action: "needs_approval", reason: "might be spam: owner decides" };
  }
  if (cls.category === "complaint" || cls.category === "job_request" || cls.isHostile) {
    return { action: "notify_only", reason: "complaint, job request or hostile comment: owner handles it" };
  }
  if (cls.mentionsMoneyOrPromise) {
    return { action: "needs_approval", reason: "mentions money, deadlines or a promise" };
  }
  if (ctx.text && asksForBusinessFact(ctx.text)) {
    return { action: "needs_approval", reason: "asks about price, availability or guarantees" };
  }

  const rules = brand.autoReply;
  const allowed = (rules.categories as string[]).includes(cls.category);
  if (!ctx.autoReplyEnabled) return { action: "needs_approval", reason: "auto-reply is turned off" };
  if (!allowed) return { action: "needs_approval", reason: `category "${cls.category}" needs approval` };
  if (cls.category === "faq" && !cls.faqId) return { action: "needs_approval", reason: "faq without a matching answer" };
  if (cls.category === "faq" && !verifiedAnswer(brand, cls.faqId)) return { action: "needs_approval", reason: "faq answer is missing or not filled in" };
  if (cls.category === "praise" && ctx.text && /[?؟]/.test(ctx.text)) return { action: "needs_approval", reason: "praise with a question in it" };
  if (cls.confidence < rules.minConfidence) return { action: "needs_approval", reason: "low classification confidence" };
  if (ctx.replyConfidence !== undefined && ctx.replyConfidence < rules.minConfidence) {
    return { action: "needs_approval", reason: "low reply confidence" };
  }
  if (ctx.autoRepliesLastHour >= rules.maxPerHour) {
    return { action: "needs_approval", reason: "hourly auto-reply limit reached" };
  }
  return { action: "auto_reply", reason: `${cls.category} within auto-reply rules` };
}

/**
 * Last line of defence before anything the model wrote is posted automatically.
 * `verified` is the approved answer it was written from ("" when there is none).
 */
export function violatesBrand(text: string, brand: BrandProfile, verified = ""): string | null {
  if (!text.trim()) return "empty reply";
  const lower = plainText(text).toLowerCase();
  for (const w of brand.bannedWords) {
    if (w && lower.includes(w.toLowerCase())) return `contains banned word "${w}"`;
  }
  const link = findLinks(text)[0];
  if (link) return link.kind === "web" ? "contains a link" : `contains a restricted link (${link.kind})`;
  if (/\+?\d[\d\s-]{7,}\d/.test(plainText(text))) return "contains a phone number";
  const fact = unverifiedFact(text, verified);
  if (fact) return `says "${fact}", which is not in an approved answer`;
  return null;
}
