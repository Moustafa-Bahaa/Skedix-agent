import type { Classification } from "@/modules/conversations/classification";
import { personalizeReply } from "@/modules/conversations/rules";
import { evaluate, rulesThatApply, type ActionRequest, type PolicyDecision } from "@/modules/policy/engine";
import { detectRisks } from "@/modules/policy/risks";
import { PolicySettings, type ActionType, type Autonomy } from "@/modules/policy/settings";
import type { Platform } from "@/shared/types";
import { approvedAnswer, type BrandProfile } from "./brand";
import { findLinks, plainText } from "./links";
import { fold } from "./words";

export type Decision =
  | { action: "auto_reply"; reason: string }
  | { action: "needs_approval"; reason: string }
  | { action: "notify_only"; reason: string }
  | { action: "ignore"; reason: string };

export interface PolicyContext {
  autonomy: Autonomy;
  /** The workspace's own rules. Null: they could not be read, so nothing happens by itself. */
  settings?: PolicySettings | null;
  autoRepliesLastHour: number;
  replyConfidence?: number;
  /** The comment itself, for checks that need the words. */
  text?: string;
  /** What would be sent, once that is known. */
  outgoing?: string | null;
  action?: ActionType;
  platform?: Platform;
  kind?: "comment" | "message";
  /** The owner lets the AI close what it is sure is spam (Settings). Off by default. */
  aiMayCloseSpam?: boolean;
  /** The restricted topic the message touches, if any. */
  restrictedTopic?: string | null;
  /** The workspace's restricted topics could not be read, so nobody knows whether it touches one. */
  rulesUnread?: boolean;
}

/** The approved answer behind a faq, or null when there is no such faq or its answer was never filled in. */
export function verifiedAnswer(brand: BrandProfile, faqId: string | null): string | null {
  const faq = brand.faqs.find((f) => f.id === faqId);
  return faq ? approvedAnswer(faq) : null;
}

/** What a person has approved for this answer: the FAQ behind it and the facts that were found. Never an earlier reply or a note. */
export const approvedText = (brand: BrandProfile, cls: Pick<Classification, "category" | "faqId"> | null, facts: { title: string; text: string }[]) =>
  [cls?.category === "faq" ? (verifiedAnswer(brand, cls.faqId) ?? "") : "", ...facts.map((f) => `${f.title}\n${f.text}`)].join("\n");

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

const BUSINESS_WORDS =
  /سعر|اسعار|بكام|بكم|تمنه|تمنها|ثمن|تكلف|جنيه|دولار|ريال|درهم|دينار|خصم|تخفيض|مجان|ببلاش|ضمان|مضمون|استرجاع|استرداد|متوفر|متاح|توصيل|الشحن|اوعدك|نوعدك|\b(?:price|prices|cost|costs|how much|discount|free|refund|guarantee|guaranteed|warranty|available|in stock|delivery|shipping|egp|usd|sar|aed)\b|[$€£]/g;

/** Asks about money, availability or guarantees, whatever the model thought of it. */
export function asksForBusinessFact(text: string): boolean {
  return fold(text).search(BUSINESS_WORDS) >= 0;
}

/** Asks what something costs. */
export const asksPrice = (text: string) => /سعر|اسعار|بكام|بكم|ثمن|تمنه|تمنها|تكلف|كام جنيه|\b(?:price|prices|cost|costs|how much)\b/.test(fold(text));

/** A price is stored with its code; people, and drafts, call the money by its name. */
const MONEY = [["egp", "جنيه"], ["usd", "دولار", "$"], ["sar", "ريال"], ["aed", "درهم"], ["kwd", "دينار"], ["eur", "€"]];
const withMoneyNames = (source: string) => MONEY.filter((names) => names.some((n) => source.includes(n))).reduce((s, names) => `${s} ${names.join(" ")}`, source);

/** A number, price, availability or guarantee in a reply that the approved answer does not contain. */
export function unverifiedFact(reply: string, verified: string): string | null {
  const said = fold(reply);
  const source = withMoneyNames(fold(verified));
  const known = new Set(source.match(/\d+(?:[.,:]\d+)*/g) ?? []);
  // Digits stuck to a Latin word are part of its name (HTML5, ES6).
  for (const m of said.matchAll(/(?<![a-z\d.,:])\d+(?:[.,:]\d+)*/g)) if (!known.has(m[0])) return m[0];
  for (const m of said.matchAll(BUSINESS_WORDS)) if (!source.includes(m[0])) return m[0];
  return null;
}

/** A date, the state of an order, or money back: said to a customer, each is a promise somebody has to keep. */
const PROMISES =
  /(?:هيوصل|هتوصل|هنوصل|هيجيلك|هتستلم|هنسلم)\S*(?:\s+\S+){0,3}\s+(?:بكره|النهارده|الليله|خلال|بعد بكره)|(?:طلبك|الاوردر|شحنتك)\s+(?:\S+\s+)?(?:اتشحن|خرج|في الطريق|وصل|اتسلم)|هنرجع\S*\s+(?:\S+\s+)?(?:فلوس|المبلغ)|هنعوضك|سنعيد (?:لك )?(?:المبلغ|اموالك)|سيصل\S*(?:\s+\S+){0,3}\s+(?:غدا|اليوم|خلال)|\b(?:arrives?|delivered|get it|receive it|ship(?:s|ped)?)\b(?:\s+\S+){0,3}\s+(?:today|tomorrow|tonight|within)\b|\byour order (?:has (?:been )?|is |was )(?:already )?(?:shipped|dispatched|delivered|out for delivery|on (?:its|the) way)|\bwe(?:'ll| will) (?:refund|compensate|reimburse)\b/;

/** Every promise in it, also one that begins inside another, and whether it was said to be so or not to be so. */
function promisesIn(text: string): { said: string; denied: boolean }[] {
  const t = fold(text);
  return [...t.matchAll(new RegExp(`(?<!\\p{L})(?=(${PROMISES.source}))`, "gu"))].map((m) => ({ said: m[1], denied: /(?:^|\s)(?:مش|لا|لن|not|never|don't|won't|cannot|can't)\s+(?:\S+\s+)?$/.test(t.slice(0, m.index)) }));
}

/**
 * The first promise in a reply that the owner's words don't make: each one is looked at, so a true one can't
 * carry a made-up one along. Patterns find them, so an unusual wording can be missed: it helps the person who
 * reads the reply, and doesn't replace them.
 */
export function unsupportedPromise(reply: string, verified: string): string | null {
  const source = promisesIn(verified);
  return promisesIn(reply).find((p) => !source.some((s) => s.denied === p.denied && s.said.includes(p.said)))?.said ?? null;
}

/** The facts the policy engine needs, from what we know about a message. */
export function actionRequest(cls: Classification | null, brand: BrandProfile, ctx: PolicyContext): ActionRequest {
  return {
    action: ctx.action ?? "reply",
    platform: ctx.platform ?? "facebook",
    kind: ctx.kind ?? "comment",
    autonomy: ctx.autonomy,
    classification: cls,
    message: ctx.text ?? "",
    outgoing: ctx.outgoing ?? null,
    asksBusinessFact: Boolean(ctx.text && asksForBusinessFact(ctx.text)),
    restrictedTopic: ctx.restrictedTopic ?? null,
    rulesUnread: ctx.rulesUnread ?? false,
    answerKnown: verifiedAnswer(brand, cls?.faqId ?? null) !== null,
    replyConfidence: ctx.replyConfidence,
    actionsLastHour: ctx.autoRepliesLastHour,
    limits: brand.autoReply,
    risks: detectRisks(ctx.text ?? ""),
  };
}

/** Every rule the message meets, not only the one that decides: for showing a person why. */
export const review = (cls: Classification, brand: BrandProfile, ctx: PolicyContext): PolicyDecision[] =>
  rulesThatApply(actionRequest(cls, brand, ctx), ctx.settings === undefined ? PolicySettings.parse({}) : ctx.settings);

/**
 * What to do with a message: triage of spam first, then the policy engine
 * (modules/policy/engine.ts), which decides whether it may be answered by itself.
 */
export function decide(cls: Classification, brand: BrandProfile, ctx: PolicyContext): Decision {
  // The owner decides what spam is. The AI only closes spam when the owner turned that on
  // and it is confident; otherwise a suspected spam comment waits, tagged.
  if (cls.category === "spam") {
    if (ctx.aiMayCloseSpam && cls.confidence >= 0.9) return { action: "ignore", reason: "spam (ai)" };
    return { action: "needs_approval", reason: "might be spam: owner decides" };
  }
  const d = evaluate(actionRequest(cls, brand, ctx), ctx.settings === undefined ? PolicySettings.parse({}) : ctx.settings);
  return { action: d.effect === "allow" ? "auto_reply" : d.effect === "escalate" ? "notify_only" : "needs_approval", reason: d.reason };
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
  const promise = unsupportedPromise(text, verified);
  if (promise) return `promises "${promise}", which is not in an approved answer`;
  return null;
}
