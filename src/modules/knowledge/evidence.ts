import { fold, keywords } from "@/lib/words";
import type { Intent } from "@/modules/conversations/intents";
import type { Snippet } from "./rank";

/** Whether the facts that were found are enough for what was asked. Plain rules over approved facts; the model isn't asked. Pure. */

/** What an answer would need to say, and no approved fact does. */
export const GAPS = ["price", "stock", "delivery", "order_status", "return_policy", "refund_policy", "payment_methods", "offers", "answer"] as const;
export type Gap = (typeof GAPS)[number];

const says = (re: RegExp) => (facts: Snippet[]) => facts.some((f) => re.test(fold(`${f.title}\n${f.text}`)));
const MONEY = /\d[\d.,]*\s*(?:egp|usd|sar|aed|kwd|eur|جنيه|دولار|ريال|درهم|دينار|\$|€|£)|(?:egp|usd|sar|aed|\$|€|£)\s*\d/;

/** Words of a price question that don't say what it is about. */
const ASKING = keywords("سعر سعره سعرها السعر اسعار بكام بكم تمن تمنه ثمن كام جنيه لوسمحت سمحت فضلك طيب تمام اوك price prices cost costs much please does");

/** What was asked, and what "it" may be: the post, and what was said before. */
export interface Question {
  text: string;
  about?: string | null;
}

/** A price backs an answer only when it is for the thing that was asked about, not for another product. */
function priceFits(facts: Snippet[], q: Question): boolean {
  const priced = facts.filter((f) => f.kind === "pricing" || MONEY.test(fold(`${f.title}\n${f.text}`)));
  if (!priced.length) return false;
  const named = [...keywords(q.text)].filter((w) => !ASKING.has(w));
  const shares = (words: Iterable<string>) => priced.some((f) => { const t = keywords(`${f.title}\n${f.text}`); return [...words].some((w) => t.has(w)); });
  return shares(named.length ? named : keywords(q.about ?? "")) || (!named.length && !q.about?.trim() && priced.length === 1);
}

/** Each intent that states something about the business, and what must back it. Null: nothing can, because nobody told Skedix. */
const NEEDS: Partial<Record<Intent, { gap: Gap; backed: ((facts: Snippet[], q: Question) => boolean) | null }>> = {
  pricing: { gap: "price", backed: priceFits },
  availability: { gap: "stock", backed: says(/متوفر|متاح|موجود|خلص|نفد|available|in stock|sold out|out of stock/) },
  shipping: { gap: "delivery", backed: says(/شحن|توصيل|بنوصل|نوصل|deliver|shipping/) },
  order_tracking: { gap: "order_status", backed: null }, // there is no order system to look in
  return: { gap: "return_policy", backed: says(/ارجاع|ترجع|ترجيع|استرجاع|مرتجع|return/) },
  exchange: { gap: "return_policy", backed: says(/استبدال|تبدل|تبديل|بدل|exchange/) },
  refund: { gap: "refund_policy", backed: says(/استرداد|استرجاع|فلوس|refund|money back/) },
  payment: { gap: "payment_methods", backed: says(/الدفع|دفع|فيزا|كاش|تقسيط|محفظه|\bpay|cash|visa|card|installment/) },
  discount: { gap: "offers", backed: says(/خصم|عرض|عروض|كوبون|discount|offer|coupon/) },
  product_info: { gap: "answer", backed: (f) => f.length > 0 },
};
/** Asked of the business itself, inside a general question. A question about the world ("why is it undefined?") needs no approved fact. */
const ABOUT_US = /مواعيد|بتفتح|بتقفل|فاتحين|العنوان|عنوانكم|مكانكم|فرع|فروع|\bopen(?:ing)?\b|\bhours\b|\baddress\b|\blocated\b|\bbranch(?:es)?\b/;

/** What the owner has not told us, among the things that were asked. */
export function gapsIn(intents: Intent[], facts: Snippet[], q: Question): Gap[] {
  const out = intents.flatMap((i) => (NEEDS[i] && !NEEDS[i].backed?.(facts, q) ? [NEEDS[i].gap] : []));
  if (ABOUT_US.test(fold(q.text)) && !says(ABOUT_US)(facts)) out.push("answer");
  return [...new Set(out)];
}

const priceOf = (f: Snippet) => fold(`${f.title}\n${f.text}`).match(MONEY)?.[0].match(/\d[\d.,]*/)?.[0].replace(/[.,]+$/, "") ?? null;

/** Two approved prices for the same thing. Neither may be said until a person settles it. */
export function conflictIn(facts: Snippet[]): [string, string] | null {
  const priced = facts.flatMap((f) => (f.kind === "pricing" ? [{ id: f.id, words: [...keywords(f.title)].sort().join(" "), price: priceOf(f) }] : []));
  for (const [i, a] of priced.entries()) for (const b of priced.slice(i + 1)) if (a.words && a.words === b.words && a.price !== b.price) return [a.id, b.id];
  return null;
}
