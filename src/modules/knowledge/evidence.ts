import { fold, keywords, tokens } from "@/lib/words";
import type { Detail, Intent } from "@/modules/conversations/intents";
import { AROUND, canon, codeOf, codesIn, isColour, keyOf, MONEY, nameOf, names, naming, numbersIn, picking, same, SERVICE, STOCK, within } from "./identity";
import { amountOf, availabilityOf, policyOf, productOf, type Availability, type PolicyData, type PolicyTopic, type ProductData, type Variant } from "./item";
import type { Snippet } from "./rank";

/** Whether the facts that were found are enough for what was asked. Plain rules over approved facts; the model isn't asked. Pure. */

/** What an answer would need to say, and no approved fact does. */
export const GAPS = ["price", "stock", "delivery", "delivery_fee", "delivery_time", "delivery_area", "order_status", "return_policy", "refund_policy", "payment_methods", "offers", "answer"] as const;
export type Gap = (typeof GAPS)[number];


/** What was asked, and what "it" may be: the post, then what the person said before, each on lines of its own, the latest last. */
export interface Question {
  text: string;
  about?: string | null;
}

// ---------- Which product ----------

/** Two things in one question: "the hoodie and the jacket". */
const AND = /(?:^|\s)(?:and|or|او|&|\+)\s|\s(?:و(?!صل|زن|قت)\p{L}{3,})/u;

/** What is looked for about it. */
type Sense = "price" | "stock";
type Product = NonNullable<ReturnType<typeof productOf>>;

/** One name something on file goes by. */
interface Option {
  fact: Snippet;
  label: string;
  words: Set<string>;
  /** Set for a product with parts of its own: it has other names, and variants. */
  product: Product | null;
}

/** The thing that was meant, by which of its names, and which variant of it. */
export interface Pick {
  fact: Snippet;
  name: string;
  variant: Variant | null;
}

export interface Match {
  /** The facts about the very thing that was asked for. Empty unless that is established. */
  fits: Snippet[];
  /** It isn't, and the person can settle it: they named nothing, or something several facts could be. */
  unclear: boolean;
  /** What to ask them, when it is unclear. */
  ask: Extract<Detail, "which_product" | "variant"> | null;
  /** What they meant, also when nothing on file says what they want to know about it. */
  picks: Pick[];
  /** The names it could be, when it is unclear. */
  among: string[];
}

const NOTHING: Match = { fits: [], unclear: false, ask: null, picks: [], among: [] };

function optionsOf(facts: Snippet[], sense: Sense): Option[] {
  const speaks = sense === "price" ? MONEY : STOCK;
  return facts.flatMap((fact): Option[] => {
    const product = productOf(fact);
    if (product?.structured) return [fact.title, ...(product.aliases ?? [])].map((label) => ({ fact, label, words: nameOf(label), product }));
    const lines = fact.text.split("\n").filter((l) => speaks.test(fold(l)));
    if (!(fact.kind === "pricing" && sense === "price") && !lines.length && !speaks.test(fold(fact.title))) return [];
    // A price list names its products line by line.
    const titles = fact.kind === "document" ? lines.map((l) => fold(l).replace(new RegExp(speaks.source, "g"), " ")) : [fact.title];
    return titles.map((label) => ({ fact, label: fact.kind === "document" ? fact.title : label, words: nameOf(label), product: null }));
  }).filter((o) => names(o.words));
}

/** Words that tell a product's variants apart. */
const vocabulary = (p: Product | null) => new Set(p?.variants?.flatMap((v) => [...nameOf(v.name)]) ?? []);

/** What they said, with the numbers that are part of a name: "iPhone 17" isn't on file when only 15 is. "2 hoodies" is a quantity. */
function saidIn(text: string, options: Option[]): Set<string> {
  const known = new Set(options.flatMap((o) => [...o.words, ...vocabulary(o.product)]));
  const numbered = new Set(options.filter((o) => [...o.words].some((w) => /^\d+$/.test(w))).flatMap((o) => [...o.words]));
  return new Set([...naming(text), ...numbersIn(text).filter((x) => known.has(x.n) || (x.after && numbered.has(x.after))).map((x) => x.n)]);
}

/**
 * Which of a product's variants were meant. All of them when nothing said which; none when they named one it
 * doesn't come in.
 */
function variantsMeant(p: Product, base: Set<string>, said: Set<string>): Variant[] {
  const all = p.variants ?? [];
  const words = vocabulary(p);
  // A colour that is part of the product's own name picks no variant.
  const asked = new Set([...said].filter((w) => words.has(w) && (!base.has(w) || picking([w]).length === 0)));
  for (const w of picking([...said].filter((x) => !base.has(x)))) if (picking(words).some((x) => isColour(x) === isColour(w))) asked.add(w);
  if (!asked.size) return all;
  const exact = all.filter((v) => within(nameOf(v.name), new Set([...said, ...base])));
  const most = exact.filter((v) => !exact.some((x) => nameOf(x.name).size > nameOf(v.name).size && within(nameOf(v.name), nameOf(x.name))));
  const pool = most.length ? most : all;
  return pool.filter((v) => within(asked, new Set([...nameOf(v.name), ...base])));
}

const valueOf = (p: ProductData, v: Variant | null, sense: Sense) => (sense === "price" ? amountOf(p, v) : availabilityOf(p, v));

/** From the names that were said to the facts that answer, variant by variant. */
function settle(list: Option[], said: Set<string>, sense: Sense): Match {
  const picks: Pick[] = [];
  const fits: Snippet[] = [];
  let among: string[] = [];
  for (const fact of new Set(list.map((o) => o.fact))) {
    const mine = list.filter((o) => o.fact === fact);
    const o = mine.reduce((a, b) => (b.words.size > a.words.size ? b : a));
    if (!o.product) {
      picks.push({ fact, name: o.label, variant: null });
      fits.push(fact);
      continue;
    }
    if (!o.product.variants?.length) {
      picks.push({ fact, name: o.label, variant: null });
      if (valueOf(o.product, null, sense) !== undefined) fits.push(fact);
      continue;
    }
    const meant = variantsMeant(o.product, o.words, said);
    const values = new Set(meant.map((v) => valueOf(o.product!, v, sense)));
    if (meant.length > 1 && values.size > 1) {
      // Several, and it matters which.
      picks.push({ fact, name: o.label, variant: null });
      among = [...among, ...meant.map((v) => v.name)];
    } else {
      picks.push({ fact, name: o.label, variant: meant.length === 1 ? meant[0] : null });
      if (meant.length && !values.has(undefined)) fits.push(fact);
    }
  }
  // One that is settled doesn't settle the other.
  return among.length ? { fits: [], unclear: true, ask: "variant", picks, among } : { fits, unclear: false, ask: null, picks, among };
}

/** The same thing: one fact, or one name. Two products somebody gave one nickname stay two. */
const alike = (a: Option, b: Option) => (a.fact === b.fact && a.fact.kind !== "document") || (same(a.words, b.words) && !(a.product && b.product && !same(nameOf(a.fact.title), nameOf(b.fact.title))));
const kinds = (list: Option[]) => list.filter((o, i) => list.findIndex((x) => alike(x, o)) === i);

/**
 * Which facts are about the product that was asked for. A word in common isn't enough: a black jacket is no
 * black hoodie. Either the person said the fact's whole name (or another name the owner gave it), or everything
 * they said is in it, and it says more than what the thing looks like. A word list, not understanding: when in
 * doubt nothing fits, and someone is asked.
 */
export function matchProduct(facts: Snippet[], q: Question, sense: Sense = "price"): Match {
  const options = optionsOf(facts, sense);
  const unsure = (list: Option[]): Match => ({ ...NOTHING, unclear: true, ask: "which_product", among: [...new Set(kinds(list).map((o) => o.fact.title))] });

  // A reference is one thing, whatever else was said.
  const codes = codesIn(q.text);
  if (codes.size) {
    for (const o of options) {
      const variant = o.product?.variants?.find((v) => v.sku && codes.has(codeOf(v.sku)));
      if (o.product && (variant || (o.product.sku && codes.has(codeOf(o.product.sku))))) return settle([o], new Set([...o.words, ...(variant ? nameOf(variant.name) : saidIn(q.text, options))]), sense);
    }
  }

  const find = (said: Set<string>, onlyOne: boolean): Match => {
    // Its whole name was said. "Black hoodie" is then not also the "hoodie".
    const whole = options.filter((o) => within(o.words, said)).filter((o, _, all) => !all.some((x) => x.fact !== o.fact && x.words.size > o.words.size && within(o.words, x.words)));
    if (whole.length) {
      const nicknamed = whole.filter((o) => o.product);
      return (onlyOne && kinds(whole).length > 1) || nicknamed.some((a) => nicknamed.some((b) => a.fact !== b.fact && same(a.words, b.words) && !alike(a, b))) ? unsure(whole) : settle(whole, said, sense);
    }
    const partly = options.filter((o) => {
      const rest = new Set([...said].filter((w) => o.words.has(w) || !vocabulary(o.product).has(w)));
      return names(rest) && within(rest, o.words);
    });
    if (kinds(partly).length === 1) return settle(partly, said, sense);
    return partly.length ? unsure(partly) : NOTHING;
  };

  const said = saidIn(q.text, options);
  if (names(said)) {
    const all = find(said, false);
    const rest = new Set([...said].filter((w) => !SERVICE.has(w)));
    const found = all.picks.length || all.unclear || !names(rest) ? all : find(rest, false);
    if (!found.fits.length || !AND.test(fold(q.text))) return found;
    // Two were asked about, and only one is known: what is known must not pass for both.
    const known = new Set(options.filter((o) => found.picks.some((p) => p.fact === o.fact)).flatMap((o) => [...o.words, ...vocabulary(o.product)]));
    return names([...rest].filter((w) => !known.has(w))) ? NOTHING : found;
  }
  // "How much is it?", or "and the black one?": the last thing they talked about, and nothing before it.
  for (const line of (q.about ?? "").split("\n").reverse()) {
    const before = saidIn(line, options);
    if (names(before)) return find(new Set([...before, ...said]), true);
  }
  return options.length ? unsure(options) : NOTHING;
}

// ---------- What a reply says about it ----------

const numbers = (t: string) => (fold(t).match(/\d[\d.,]*/g) ?? []).map((n) => n.replace(/[.,]+$/, ""));
const amountsIn = (t: string) => [...fold(t).matchAll(new RegExp(MONEY.source, "g"))].map((m) => m[0].match(/\d[\d.,]*/)![0].replace(/[.,]+$/, ""));
const pricesOf = (p: ProductData) => [p.amount, ...(p.variants?.map((v) => v.amount) ?? [])].filter((a) => a !== undefined).map(String);

/**
 * A price on file, said in a reply, that isn't established as the price of what was asked for. Being on file
 * doesn't make it this product's, and one variant's price isn't another's.
 */
export function misplacedPrice(reply: string, facts: Snippet[], q: Question): string | null {
  const said = numbers(reply);
  if (!said.length) return null;
  const { fits, picks } = matchProduct(facts, q);
  const right = new Set(
    fits.flatMap((f) => {
      const p = productOf(f);
      if (!p?.structured) return numbers(`${f.title}\n${f.text}`);
      const amount = amountOf(p, picks.find((x) => x.fact === f)!.variant ?? (p.variants?.length ? p.variants[0] : null));
      const prices = new Set(pricesOf(p));
      return [...(amount === undefined ? [] : [String(amount)]), ...numbers(`${f.title}\n${f.text}`).filter((n) => !prices.has(n))];
    }),
  );
  const others = new Set(
    facts.flatMap((f) => {
      const p = productOf(f);
      return p?.structured ? pricesOf(p) : f.kind === "pricing" && !fits.includes(f) ? amountsIn(f.text) : [];
    }),
  );
  return said.find((n) => others.has(n) && !right.has(n)) ?? null;
}

const NOT_THERE = /(?:مش|غير|مو|ليس)\s+(?:متوفر|متاح|موجود)|(?<!\p{L})(?:خلص|نفد)|sold out|out of stock|unavailable|(?:not|isn't|aren't|no longer)\s+(?:currently\s+)?(?:available|in stock)/gu;
/**
 * A reply that says something about stock which the owner's own word on that very product doesn't bear out. Only
 * where the owner has a word on it to go by: a product with parts of its own.
 */
export function misstatedStock(reply: string, facts: Snippet[], q: Question): boolean {
  const said = fold(reply);
  const gone = new RegExp(NOT_THERE.source, "u").test(said);
  const there = STOCK.test(said.replace(NOT_THERE, " "));
  if (!gone && !there) return false;
  const { picks, unclear } = matchProduct(facts, q, "stock");
  const mine = picks.filter((p) => productOf(p.fact)?.structured);
  if (!mine.length) return false;
  if (unclear) return true;
  return mine.some(({ fact, variant }) => {
    const p = productOf(fact)!;
    const known: Availability | undefined = availabilityOf(p, variant ?? p.variants?.[0] ?? null);
    return !known || (gone && known !== "unavailable") || (there && (known === "unavailable" || known === "preorder"));
  });
}

/**
 * Of the products and prices that were found, the ones this reply leaves out: it is established which product was
 * meant, it isn't them, and neither their names nor their amounts are in the words.
 */
export function asideIn(reply: string, facts: Snippet[], q: Question): Set<string> {
  const meant = new Set([...matchProduct(facts, q).picks, ...matchProduct(facts, q, "stock").picks].map((p) => p.fact.id));
  if (!meant.size) return meant;
  const words = new Set([...naming(reply), ...numbersIn(reply).map((x) => x.n)]);
  const said = new Set(numbers(reply));
  return new Set(
    facts.filter((f) => {
      if ((f.kind !== "product" && f.kind !== "pricing") || meant.has(f.id)) return false;
      const p = productOf(f);
      return ![f.title, ...(p?.aliases ?? [])].some((n) => within(nameOf(n), words)) && ![...(p ? pricesOf(p) : []), ...amountsIn(f.text)].some((n) => said.has(n));
    }).map((f) => f.id),
  );
}

// ---------- What is missing ----------

const says = (re: RegExp) => (facts: Snippet[]) => facts.some((f) => re.test(fold(`${f.title}\n${f.text}`)));
/** A policy speaks for its own topic only: that something may be returned doesn't say that the money is. */
const speaksOf = (topic: PolicyTopic, f: Snippet) => {
  const own = policyOf(f)?.topic;
  return own ? own === topic : OF_TOPIC[topic].test(fold(`${f.title}\n${f.text}`));
};
const covers = (topic: PolicyTopic) => (facts: Snippet[]) => facts.some((f) => speaksOf(topic, f));

const OF_TOPIC: Record<PolicyTopic, RegExp> = {
  shipping: /شحن|توصيل|بنوصل|نوصل|deliver|shipping/, return: /ارجاع|ترجع|ترجيع|استرجاع|مرتجع|return/, exchange: /استبدال|تبدل|تبديل|بدل|exchange/, refund: /استرداد|استرجاع|فلوس|refund|money back/,
  payment: /الدفع|دفع|فيزا|كاش|تقسيط|محفظه|\bpay|cash|visa|card|installment/, offer: /خصم|عرض|عروض|كوبون|discount|offer|coupon/,
};
const FREE = /مجان|ببلاش|\bfree\b/;
const DURATION = /\d+\s*(?:لـ?\s*\d+\s*)?(?:ايام|يوم|ساعه|ساعات|اسبوع|اسابيع|(?:working |business )?days?|hours?|weeks?)|يومين|اسبوع|ساعتين|نفس اليوم|same day|next day|a week/;
const ASKS_FEE = /(?:بكام|سعر|مصاريف|رسوم|تكلف\S*|how much(?: is| does| for)?|cost of|price of|fee for)\s*(?:\S+\s+)?(?:ال)?(?:توصيل|شحن|deliver|shipping)|(?:توصيل|شحن|delivery|shipping)\s*(?:\S+\s+)?(?:بكام|كام(?!\s*يوم)|سعره|مصاريف\S*|fees?|costs?|price)/;
const ASKS_WHEN = /(?:توصيل|شحن|يوصل|توصل|deliver\S*|shipping|arrive)[^?؟.،,]{0,25}(?:امتي|قد ايه|كام يوم|ياخد|بياخد|take|long|when)|(?:امتي|قد ايه|كام يوم|when|how long)[^?؟.،,]{0,25}(?:توصيل|شحن|يوصل|توصل|deliver|shipping|arrive)/;

/** Places people ask about, in the names both languages have for them. A place that isn't here is left to the person who reads the draft. */
const PLACES = [
  "القاهره cairo", "الجيزه giza", "الاسكندريه اسكندريه alexandria alex", "القليوبيه qalyubia", "الشرقيه sharqia", "الدقهليه dakahlia", "المنصوره mansoura", "الغربيه gharbia", "طنطا tanta", "المنوفيه monufia", "البحيره beheira",
  "كفرالشيخ", "دمياط damietta", "بورسعيد portsaid", "الاسماعيليه ismailia", "السويس suez", "مطروح matrouh", "الفيوم fayoum", "المنيا minya", "اسيوط assiut", "سوهاج sohag", "قنا qena", "الاقصر luxor", "اسوان aswan", "الغردقه hurghada", "شرم sharm", "سيناء sinai",
  "الرياض riyadh", "جده jeddah", "الدمام dammam", "دبي dubai", "ابوظبي abudhabi", "الكويت kuwait", "الدوحه doha", "السعوديه saudi ksa", "الامارات uae emirates",
].map((l) => keywords(l));
const EVERYWHERE = /كل (?:ال)?(?:محافظ|جمهوري|مصر|مناطق|مدن)|جميع (?:ال)?(?:محافظ|مناطق|مدن)|انحاء|every (?:governorate|city|area)|all (?:over )?(?:governorates|cities|areas|egypt)|nationwide|anywhere|worldwide/;

/** "Do you deliver to X", in both languages: what stands where a place does. */
const TO_PLACE = /(?:deliver\w*|ship\w*)\s+(?:\S+\s+){0,2}?(?:to|in)\s+(\p{L}[\p{L} '-]*)|(?:بتوصل\S*|توصلو\S*|بتشحن\S*|تشحنو\S*)\s+(?:(?:الي|لحد|في)\s+)?(\p{L}[\p{L} ]*)|(?:توصيل|شحن)\s+(?:(?:الي|لحد|في)\s+|(?=ل))(\p{L}[\p{L} ]*)/u;
const NO_PLACE = keywords("كام يوم ايام خلال امتي بكام البيت المنزل العنوان الباب كل حاجه برضه ولا النهارده بكره مجاني طلب الطلب home door house address time days free today tomorrow order orders person your");
/** They name somewhere this has never heard of, and no fact mentions it. It isn't taken for one of the places on file. */
function unknownPlace(facts: Snippet[], about: Snippet[], q: Question): boolean {
  const m = fold(q.text).match(TO_PLACE);
  const place = tokens(m?.slice(1).find(Boolean) ?? "").filter((w) => w.length > 2 && !AROUND.has(w) && !SERVICE.has(w) && !NO_PLACE.has(w)).slice(0, 2);
  if (!place.length) return false;
  const known = new Set(facts.flatMap((f) => [...tokens(`${f.title}\n${f.text}`)]));
  return !about.some((f) => EVERYWHERE.test(fold(`${f.title}\n${f.text}`))) && !place.some((w) => known.has(w) || (w.startsWith("ل") && known.has(w.slice(1))));
}

function deliveryGaps(facts: Snippet[], q: Question): Gap[] {
  const about = facts.filter((f) => speaksOf("shipping", f));
  if (!about.length) return ["delivery"];
  const asked = fold(q.text);
  const stated = (re: RegExp, own: (d: PolicyData) => boolean) => about.some((f) => own(policyOf(f) ?? {}) || re.test(fold(`${f.title}\n${f.text}`)));
  const places = PLACES.filter((p) => [...keywords(q.text)].some((w) => p.has(w)));
  const reached = (p: Set<string>) => about.some((f) => { const t = `${f.title}\n${f.text}`; return EVERYWHERE.test(fold(t)) || [...keywords(t)].some((w) => p.has(w)); });
  return [
    ...(places.some((p) => !reached(p)) || (!places.length && unknownPlace(facts, about, q)) ? (["delivery_area"] as const) : []),
    ...(ASKS_FEE.test(asked) && !stated(new RegExp(`${MONEY.source}|${FREE.source}`), (d) => d.fee !== undefined) ? (["delivery_fee"] as const) : []),
    ...(ASKS_WHEN.test(asked) && !stated(DURATION, (d) => d.days !== undefined) ? (["delivery_time"] as const) : []),
  ];
}

/** Each intent that states something about the business, and what must back it. Null: nothing can, because nobody told Skedix. */
const NEEDS: Partial<Record<Intent, { gap: Gap; backed: ((facts: Snippet[], q: Question) => boolean) | null }>> = {
  pricing: { gap: "price", backed: (f, q) => matchProduct(f, q).fits.length > 0 },
  availability: { gap: "stock", backed: (f, q) => matchProduct(f, q, "stock").fits.length > 0 },
  order_tracking: { gap: "order_status", backed: null }, // there is no order system to look in
  return: { gap: "return_policy", backed: covers("return") },
  exchange: { gap: "return_policy", backed: covers("exchange") },
  refund: { gap: "refund_policy", backed: covers("refund") },
  payment: { gap: "payment_methods", backed: covers("payment") },
  discount: { gap: "offers", backed: covers("offer") },
  product_info: { gap: "answer", backed: (f) => f.length > 0 },
};
/** Asked of the business itself, inside a general question. A question about the world ("why is it undefined?") needs no approved fact. */
const ABOUT_US = /مواعيد|بتفتح|بتقفل|فاتحين|العنوان|عنوانكم|مكانكم|فرع|فروع|\bopen(?:ing)?\b|\bhours\b|\baddress\b|\blocated\b|\bbranch(?:es)?\b/;

/** "How much is delivery?" asks for a fee. No product is meant, and none is missing. */
const asksFeeOnly = (q: Question) => ASKS_FEE.test(fold(q.text)) && !names([...naming(q.text)].filter((w) => !SERVICE.has(w) && !PLACES.some((p) => p.has(w))));

/** What the owner has not told us, among the things that were asked. */
export function gapsIn(intents: Intent[], facts: Snippet[], q: Question): Gap[] {
  const out = intents.flatMap((i): Gap[] => {
    if (i === "shipping" || (i === "pricing" && asksFeeOnly(q))) return deliveryGaps(facts, q);
    return NEEDS[i] && !NEEDS[i].backed?.(facts, q) ? [NEEDS[i].gap] : [];
  });
  if (ABOUT_US.test(fold(q.text)) && !says(ABOUT_US)(facts)) out.push("answer");
  return [...new Set(out)];
}

/** They asked for a price or stock, and only they can say of what, or of which variant. */
export function asksOfWhat(intents: Intent[], facts: Snippet[], q: Question): Match["ask"] {
  if (intents.includes("pricing") && !asksFeeOnly(q)) return matchProduct(facts, q).ask;
  if (!intents.includes("availability")) return null;
  if (!names(naming(q.text)) && !names(naming(q.about ?? ""))) return "which_product";
  // An older fact has no variants to choose from, and says of one product only what it says.
  const { ask, picks, among } = matchProduct(facts, q, "stock");
  return ask === "variant" || (ask && among.length > 1 && !picks.length && facts.some((f) => productOf(f)?.structured)) ? ask : null;
}

/**
 * The facts an answer could rest on, among all that were found by their words. Sharing a word makes a fact a
 * candidate; it is evidence only when it speaks of the very thing that was asked.
 */
export function supportingIn(intents: Intent[], facts: Snippet[], q: Question): Snippet[] {
  const out = new Set<Snippet>();
  const add = (list: Snippet[]) => list.forEach((f) => out.add(f));
  let general = !intents.length;
  for (const i of intents) {
    if (i === "shipping" || (i === "pricing" && asksFeeOnly(q))) add(deliveryGaps(facts, q).length ? [] : facts.filter((f) => speaksOf("shipping", f)));
    else if (i === "pricing") add(matchProduct(facts, q).fits);
    else if (i === "availability") add(matchProduct(facts, q, "stock").fits);
    else if (TOPIC_OF[i]) add(facts.filter((f) => speaksOf(TOPIC_OF[i]!, f)));
    else if (i === "product_info") { const { picks } = matchProduct(facts, q); if (picks.length) add(picks.map((p) => p.fact)); else general = true; }
    else if (i !== "order_tracking") general = true;
  }
  // Nothing says what kind of question it is: at least half of what it is made of has to be in the fact.
  if (general && !out.size) {
    const asked = [...keywords(q.text)];
    add(facts.filter((f) => { const has = keywords(`${f.title}\n${f.text}`); return asked.length > 0 && asked.filter((w) => has.has(w)).length * 2 >= asked.length; }));
  }
  return facts.filter((f) => out.has(f));
}
const TOPIC_OF: Partial<Record<Intent, PolicyTopic>> = { return: "return", exchange: "exchange", refund: "refund", payment: "payment", discount: "offer" };

// ---------- Conditions ----------

/** A policy that only holds for some people, and what it asks of them. */
export interface Conditional {
  id: string;
  title: string;
  topic: PolicyTopic;
  appliesTo: string | null;
  days: number | null;
  conditions: string[];
  exceptions: string[];
}
const TOPICS_OF: Partial<Record<Intent, PolicyTopic[]>> = { return: ["return"], exchange: ["exchange"], refund: ["refund"], discount: ["offer"] };

/**
 * The conditions behind an answer. Whether this person meets them is nowhere on file, so they always count as not
 * established: the rule may be told, and nothing may be promised on it.
 */
export function conditionsIn(intents: Intent[], facts: Snippet[]): Conditional[] {
  const topics = new Set(intents.flatMap((i) => TOPICS_OF[i] ?? []));
  return facts.flatMap((f) => {
    const d = policyOf(f);
    if (!d?.topic || !topics.has(d.topic) || !(d.conditions?.length || d.exceptions?.length || d.appliesTo || (d.days && d.topic !== "offer"))) return [];
    return [{ id: f.id, title: f.title, topic: d.topic, appliesTo: d.appliesTo ?? null, days: d.days?.max ?? null, conditions: d.conditions ?? [], exceptions: d.exceptions ?? [] }];
  });
}

/** The same for the model's eyes: one line for each thing that has to hold. */
export const conditionLines = (c: Conditional): string[] => [
  ...(c.days === null ? [] : [`${c.title}: within ${c.days} days`]), ...(c.appliesTo ? [`${c.title}: only for ${c.appliesTo}`] : []),
  ...c.conditions.map((x) => `${c.title}: ${x}`), ...c.exceptions.map((x) => `${c.title}: not for ${x}`),
];

// ---------- Facts that disagree ----------

export type Disagreement = "price" | "stock" | "delivery_fee" | "delivery_time" | "period" | "text";
export interface Conflict {
  about: Disagreement;
  a: { id: string; title: string; says: string };
  b: { id: string; title: string; says: string };
}

const CURRENCY: Record<string, string> = { جنيه: "egp", دولار: "usd", $: "usd", ريال: "sar", درهم: "aed", دينار: "kwd", "€": "eur", "£": "gbp" };
interface Claim { f: Snippet; key: string; says: string; amount: string | null; currency: string | null; per: string | null; /** Of one variant, under the name of them all. */ part: boolean; /** Under another name than its title. */ nickname: boolean }

function priceClaims(f: Snippet): Claim[] {
  const p = productOf(f);
  if (p?.structured) {
    return [f.title, ...(p.aliases ?? [])].flatMap((label, i) => {
      const base = nameOf(label);
      const claim = (words: Set<string>, v: Variant | null, part: boolean): Claim[] => {
        const amount = amountOf(p, v);
        return amount === undefined || !words.size ? [] : [{ f, key: keyOf(words), says: `${amount} ${p.currency ?? ""}`.trim(), amount: String(amount), currency: p.currency?.toLowerCase() ?? null, per: p.per ? fold(p.per) : null, part, nickname: i > 0 }];
      };
      if (!p.variants?.some((v) => v.amount !== undefined)) return claim(base, null, false);
      return p.variants.flatMap((v) => [...claim(new Set([...base, ...nameOf(v.name)]), v, false), ...claim(base, v, true)]);
    });
  }
  if (f.kind !== "pricing") return [];
  const found = fold(`${f.title}\n${f.text}`).match(MONEY)?.[0];
  const amount = found?.match(/\d[\d.,]*/)?.[0].replace(/[.,]+$/, "") ?? null;
  const unit = found?.replace(/[\d.,\s]+/g, "") ?? null;
  const per = f.text.split("\n")[0].split(" / ")[1];
  return [{ f, key: keyOf(nameOf(f.title)), says: f.text.split("\n")[0], amount, currency: unit && (CURRENCY[unit] ?? unit), per: per ? fold(per) : null, part: false, nickname: false }];
}

const disagree = (x: Claim, y: Claim) => !(x.per && y.per && x.per !== y.per) && (x.amount !== y.amount || Boolean(x.currency && y.currency && x.currency !== y.currency));

function stockClaims(f: Snippet): { f: Snippet; key: string; stock: Availability }[] {
  const p = productOf(f);
  if (!p?.structured) return [];
  const base = nameOf(f.title);
  const list = p.variants?.some((v) => v.availability) ? p.variants : [null];
  return list.flatMap((v) => { const stock = availabilityOf(p, v); return stock ? [{ f, key: keyOf(new Set([...base, ...(v ? nameOf(v.name) : [])])), stock }] : []; });
}

const list = (x: string[] | undefined) => new Set((x ?? []).map((a) => keyOf(keywords(a))).filter(Boolean));
/** Two policies about the same people and places. One for "electronics" is an exception to the general one, not against it. */
function sameScope(a: PolicyData, b: PolicyData): boolean {
  if (keyOf(keywords(a.appliesTo ?? "")) !== keyOf(keywords(b.appliesTo ?? ""))) return false;
  const [x, y] = [list(a.areas), list(b.areas)];
  return (!x.size && !y.size) || [...x].some((w) => y.has(w));
}
const span = (d: PolicyData["days"]) => (d ? `${d.min !== undefined && d.min !== d.max ? `${d.min}-` : ""}${d.max}` : "");

function policyConflicts(x: Snippet, y: Snippet): Conflict[] {
  const [a, b] = [policyOf(x)!, policyOf(y)!];
  const out = (about: Disagreement, p: string, q: string): Conflict => ({ about, a: { id: x.id, title: x.title, says: p }, b: { id: y.id, title: y.title, says: q } });
  if (a.topic && b.topic) {
    if (a.topic !== b.topic || !sameScope(a, b)) return [];
    const fee = (d: PolicyData) => `${d.fee!.amount} ${d.fee!.currency}`;
    return [
      ...(a.fee && b.fee && fee(a) !== fee(b) ? [out("delivery_fee", fee(a), fee(b))] : []),
      ...(a.days && b.days && span(a.days) !== span(b.days) ? [out(a.topic === "shipping" ? "delivery_time" : "period", span(a.days), span(b.days))] : []),
    ];
  }
  // Written as plain text: only two with the very same title can be told to be about one thing.
  const title = keyOf(keywords(x.title));
  if (!title || title !== keyOf(keywords(y.title))) return [];
  const [p, q] = [new Set(numbers(x.text)), new Set(numbers(y.text))];
  return p.size && q.size && ![...p].every((n) => q.has(n)) && ![...q].every((n) => p.has(n)) ? [out("text", [...p].join(", "), [...q].join(", "))] : [];
}

/**
 * Approved facts that say two things about one. Neither may be said until a person settles it. With the question:
 * once it is established which product was meant, a disagreement about another one's price is left out.
 */
export function conflictsIn(facts: Snippet[], q?: Question): Conflict[] {
  const out: Conflict[] = [];
  const add = (c: Conflict) => !out.some((x) => x.about === c.about && x.a.id === c.a.id && x.b.id === c.b.id) && out.push(c);
  const prices = facts.flatMap(priceClaims);
  for (const [i, x] of prices.entries()) for (const y of prices.slice(i + 1)) {
    if (x.f === y.f || !x.key || x.key !== y.key || (x.part && y.part) || !disagree(x, y)) continue;
    // Two products that share a nickname are two products: which one is meant is asked, not settled here.
    if ((x.nickname || y.nickname) && x.f.kind === "product" && y.f.kind === "product") continue;
    add({ about: "price", a: { id: x.f.id, title: x.f.title, says: x.says }, b: { id: y.f.id, title: y.f.title, says: y.says } });
  }
  const stock = facts.flatMap(stockClaims);
  for (const [i, x] of stock.entries()) for (const y of stock.slice(i + 1)) if (x.f !== y.f && x.key && x.key === y.key && x.stock !== y.stock) add({ about: "stock", a: { id: x.f.id, title: x.f.title, says: x.stock }, b: { id: y.f.id, title: y.f.title, says: y.stock } });
  const policies = facts.filter((f) => f.kind === "policy");
  for (const [i, x] of policies.entries()) for (const y of policies.slice(i + 1)) policyConflicts(x, y).forEach(add);
  if (!q || !out.length) return out;
  const meant = new Set(matchProduct(facts, q).picks.map((p) => p.fact.id));
  return meant.size ? out.filter((c) => !["price", "stock"].includes(c.about) || meant.has(c.a.id) || meant.has(c.b.id)) : out;
}

export const conflictIn = (facts: Snippet[], q?: Question): [string, string] | null => {
  const [first] = conflictsIn(facts, q);
  return first ? [first.a.id, first.b.id] : null;
};
