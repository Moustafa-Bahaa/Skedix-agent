import { fold, keywords } from "@/lib/words";
import type { Intent } from "@/modules/conversations/intents";
import type { Snippet } from "./rank";

/** Whether the facts that were found are enough for what was asked. Plain rules over approved facts; the model isn't asked. Pure. */

/** What an answer would need to say, and no approved fact does. */
export const GAPS = ["price", "stock", "delivery", "order_status", "return_policy", "refund_policy", "payment_methods", "offers", "answer"] as const;
export type Gap = (typeof GAPS)[number];

const says = (re: RegExp) => (facts: Snippet[]) => facts.some((f) => re.test(fold(`${f.title}\n${f.text}`)));
const MONEY = /\d[\d.,]*\s*(?:egp|usd|sar|aed|kwd|eur|جنيه|دولار|ريال|درهم|دينار|\$|€|£)|(?:egp|usd|sar|aed|\$|€|£)\s*\d/;

/** What was asked, and what "it" may be: the post, then what the person said before, each on lines of its own, the latest last. */
export interface Question {
  text: string;
  about?: string | null;
}

/** Said around a question about a price or stock, and never what it is about. */
const AROUND = keywords(
  "سعر سعره سعرها السعر اسعار اسعاركم بكام بكم تمن تمنه تمنها ثمن كام جنيه لوسمحت سمحت فضلك طيب تمام اوك شكرا اهلا سلام عليكم اعرف اسال سؤال استفسار ابغي اريد نفسي عندكم عندكو متوفر متوفره متاح متاحه موجود موجوده حاليا دلوقتي لسه فاضل منه منها هو هي حابب محتاجه " +
  "price prices pricing cost costs much please does hello thanks tell know want need like there available stock still now right currently sell selling get buy these those your one ones",
);
/** What a thing is like, or what kind of thing it is. Two products share these all the time, so they never say which one is meant. */
const ATTRIBUTES = keywords(
  "اسود اسوده سودا ابيض بيضا احمر حمرا ازرق زرقا اخضر خضرا اصفر صفرا رمادي بني بيج كحلي زهري روز موف برتقالي دهبي فضي غامق فاتح ساده قطن جلد صوف حرير جينز كتان خشب معدن " +
  "صغير صغيره كبير كبيره وسط متوسط مقاس مقاسات لون الوان جديد جديده قديم اصلي رجالي حريمي اطفال شبابي طويل قصير خفيف تقيل عادي مميز رخيص غالي حلو منتج منتجات حاجه قطعه موديل نوع ماركه براند " +
  "black white red blue green yellow grey gray brown beige navy pink purple orange gold silver dark light plain cotton leather wool silk denim linen wooden metal " +
  "small large medium big size sizes color colour colors colours new old original men women mens womens kids long short classic basic premium cheap product products item items piece model type brand",
);
/** Asked beside a price, not part of a product's name. */
const SERVICE = keywords("توصيل شحن دفع استبدال استرجاع بياخد بيوصل يوم ايام امتي delivery deliver shipping ship payment exchange return take takes days when arrive");
/** Two things in one question: "the hoodie and the jacket". */
const AND = /(?:^|\s)(?:and|or|او|&|\+)\s|\s(?:و(?!صل|زن|قت)\p{L}{3,})/u;

const single = (w: string) => (/^[a-z]{4,}s$/.test(w) && !w.endsWith("ss") ? w.slice(0, -1) : w);
const naming = (t: string) => new Set([...keywords(t)].filter((w) => !AROUND.has(w) && !/^\d+$/.test(w)).map(single));
const names = (words: Iterable<string>) => [...words].some((w) => !ATTRIBUTES.has(w) && !ATTRIBUTES.has(`${w}s`));
const within = (a: Set<string>, b: Set<string>) => [...a].every((w) => b.has(w));

export interface Match {
  /** The facts about the very thing that was asked for. Empty unless that is established. */
  fits: Snippet[];
  /** It isn't, and the person can settle it: they named nothing, or something several facts could be. */
  unclear: boolean;
}

/**
 * Which facts are about the product that was asked for. A word in common isn't enough: a black jacket is no
 * black hoodie. Either the person said the fact's whole name, or everything they said is in it, and it says
 * more than what the thing looks like. A word list, not understanding: when in doubt nothing fits, and
 * someone is asked.
 */
export function matchProduct(facts: Snippet[], q: Question, speaks: RegExp = MONEY): Match {
  const options = facts.flatMap((fact) => {
    const lines = fact.text.split("\n").filter((l) => speaks.test(fold(l)));
    if (fact.kind !== "pricing" && !lines.length && !speaks.test(fold(fact.title))) return [];
    // A price list names its products line by line.
    const titles = fact.kind === "document" ? lines.map((l) => fold(l).replace(new RegExp(speaks.source, "g"), " ")) : [fact.title];
    return titles.map((t) => ({ fact, name: naming(t) })).filter((o) => names(o.name));
  });
  const nothing = (unclear: boolean): Match => ({ fits: [], unclear });
  const same = (a: Set<string>, b: Set<string>) => within(a, b) && within(b, a);
  const kinds = (list: typeof options) => list.filter((o, i) => list.findIndex((x) => same(x.name, o.name)) === i).length;
  const chosen = (list: typeof options): Match => ({ fits: [...new Set(list.map((o) => o.fact))], unclear: false });

  const find = (said: Set<string>, onlyOne: boolean): Match => {
    // Its whole name was said. "Black hoodie" is then not also the "hoodie".
    const whole = options.filter((o) => within(o.name, said)).filter((o, _, all) => !all.some((x) => x.name.size > o.name.size && within(o.name, x.name)));
    if (whole.length) return onlyOne && kinds(whole) > 1 ? nothing(true) : chosen(whole);
    const partly = options.filter((o) => within(said, o.name));
    if (kinds(partly) === 1) return chosen(partly);
    return nothing(partly.length > 1);
  };

  const said = naming(q.text);
  if (names(said)) {
    const all = find(said, false);
    const rest = new Set([...said].filter((w) => !SERVICE.has(w)));
    const found = all.fits.length || all.unclear || !names(rest) ? all : find(rest, false);
    if (!found.fits.length || !AND.test(fold(q.text))) return found;
    // Two were asked about, and only one is known: what is known must not pass for both.
    const known = new Set(options.filter((o) => found.fits.includes(o.fact)).flatMap((o) => [...o.name]));
    return names([...rest].filter((w) => !known.has(w))) ? nothing(false) : found;
  }
  // "How much is it?", or "and the black one?": the last thing they talked about, and nothing before it.
  for (const line of (q.about ?? "").split("\n").reverse()) {
    const before = naming(line);
    if (names(before)) return find(new Set([...before, ...said]), true);
  }
  return nothing(options.length > 0);
}

const amountsIn = (t: string) => [...fold(t).matchAll(new RegExp(MONEY.source, "g"))].map((m) => m[0].match(/\d[\d.,]*/)![0].replace(/[.,]+$/, ""));

/** A price on file, said in a reply, that isn't established as the price of what was asked for. Being on file doesn't make it this product's. */
export function misplacedPrice(reply: string, facts: Snippet[], q: Question): string | null {
  const said = fold(reply).match(/\d[\d.,]*/g)?.map((n) => n.replace(/[.,]+$/, "")) ?? [];
  if (!said.length) return null;
  const { fits } = matchProduct(facts, q);
  const right = new Set(fits.flatMap((f) => fold(`${f.title}\n${f.text}`).match(/\d[\d.,]*/g) ?? []).map((n) => n.replace(/[.,]+$/, "")));
  const others = new Set(facts.filter((f) => f.kind === "pricing" && !fits.includes(f)).flatMap((f) => amountsIn(f.text)));
  return said.find((n) => others.has(n) && !right.has(n)) ?? null;
}

const STOCK = /متوفر|متاح|موجود|خلص|نفد|available|in stock|sold out|out of stock/;

/** Each intent that states something about the business, and what must back it. Null: nothing can, because nobody told Skedix. */
const NEEDS: Partial<Record<Intent, { gap: Gap; backed: ((facts: Snippet[], q: Question) => boolean) | null }>> = {
  pricing: { gap: "price", backed: (f, q) => matchProduct(f, q).fits.length > 0 },
  availability: { gap: "stock", backed: (f, q) => matchProduct(f.filter((x) => STOCK.test(fold(`${x.title}\n${x.text}`))), q, STOCK).fits.length > 0 },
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

/** They asked for a price or stock, and only they can say of what. */
export const asksOfWhat = (intents: Intent[], facts: Snippet[], q: Question): boolean =>
  (intents.includes("pricing") && matchProduct(facts, q).unclear) || (intents.includes("availability") && !intents.includes("pricing") && !names(naming(q.text)) && !names(naming(q.about ?? "")));

const priceOf = (f: Snippet) => fold(`${f.title}\n${f.text}`).match(MONEY)?.[0].match(/\d[\d.,]*/)?.[0].replace(/[.,]+$/, "") ?? null;

/** Two approved prices for the same thing. Neither may be said until a person settles it. */
export function conflictIn(facts: Snippet[]): [string, string] | null {
  const priced = facts.flatMap((f) => (f.kind === "pricing" ? [{ id: f.id, words: [...keywords(f.title)].sort().join(" "), price: priceOf(f) }] : []));
  for (const [i, a] of priced.entries()) for (const b of priced.slice(i + 1)) if (a.words && a.words === b.words && a.price !== b.price) return [a.id, b.id];
  return null;
}
