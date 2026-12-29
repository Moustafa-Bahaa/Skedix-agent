import { approvedAnswer, type BrandProfile } from "@/lib/brand";
import { asksPrice } from "@/lib/policy";
import { keywords } from "@/lib/words";
import type { KnowledgeRow } from "@/shared/types";
import { codeOf, codesIn, keyOf, nameOf, names, naming, SERVICE, sharesName, within } from "./identity";
import { amountOf, productOf, RULE_KINDS, stateOf, termsOfItem, textOf, usable, type WorkspaceRules } from "./item";

/** Which facts fit a question, and which rules are in force, given the rows. Pure: retrieve.ts reads them from the database. */

/** A fact found for a question, and where it comes from. Always written or approved by a person. */
export interface Snippet {
  /** The FAQ, the item, or the document (then `part` says which part of it). */
  id: string;
  part: number | null;
  kind: string;
  title: string;
  text: string;
  /** Goes up with every change. An FAQ has no version of its own: then it is a short mark of its words, which another wording changes. */
  version: number | null;
  updatedAt: string | null;
  source: { type: "settings" | "owner" | "import" | "document"; ref: string | null };
  /** The structured part, as far as it may be used now (item.ts). What was saved without one has none. */
  data?: Record<string, unknown>;
  /** The owner's own words beside those parts, for showing it to people. `text` is what the model reads. */
  body?: string;
  /** When a person last said it is true. */
  confirmedAt?: string | null;
}

/** Marks an FAQ's words, so that a draft written from others can be told apart (retrieve.ts). */
export const markOf = (text: string) => [...text].reduce((h, c) => (Math.imul(h, 31) + c.codePointAt(0)!) | 0, 7) >>> 0;

const MAX_CHARS = 5000;

/**
 * Words for one thing, in the two languages and the forms people use: "بتوصلوا" finds "الشحن والتوصيل", and
 * "delivery" does too. They weigh as little as the post's words, so a real match still comes first.
 */
const SAME_THING = [
  "توصيل توصل بتوصلوا بنوصل نوصل بيوصل شحن delivery deliver shipping ship",
  "استبدال تبديل ابدل بدل exchange swap", "استرجاع ارجاع ارجع مرتجع استرداد return returns refund refunds",
  "دفع ادفع فيزا كاش تقسيط pay payment cash visa card", "مواعيد فاتحين بتفتحوا بتقفلوا open opening hours",
  "خصم خصومات عرض عروض كوبون discount discounts offer offers coupon", "مقاس مقاسات size sizes",
].map((line) => keywords(line));

/** The words a question is looked up by. */
export function searchWords(query: string, about?: string | null) {
  const asked = keywords(query);
  // The post says what "it" is in "how much is it?", but weighs less than the question.
  const alike = SAME_THING.filter((words) => [...words].some((w) => asked.has(w))).flatMap((words) => [...words]);
  const around = new Set([...keywords((about ?? "").slice(0, 600)), ...alike].filter((w) => !asked.has(w)));
  const codes = codesIn(query);
  // What they call the thing, colours in one language: "الهودي الأسود" is {هودي, black}.
  const said = new Set([...naming(query)].filter((w) => !SERVICE.has(w)));
  return { asked, around, codes, said, /** What was talked about before. */ context: naming(about ?? ""), terms: [...codes, ...asked, ...around].slice(0, 80), wantsPrice: asksPrice(query) };
}

/** Every name a product or a price goes by, as sets of words. */
const namesOf = (k: Pick<KnowledgeRow, "kind" | "title" | "data">) => (k.kind === "product" || k.kind === "pricing" ? [k.title, ...(productOf(k)?.aliases ?? [])] : []).map(nameOf).filter((w) => w.size > 0);

/**
 * The best ones first. `rows` may hold more than fits: rules, and what is outdated, are left out here.
 * A product or a price whose own name was said comes before one that only shares a word, and one that shares
 * nothing but a colour or "cotton" with the thing they named comes last or not at all.
 */
export function rankKnowledge(brand: BrandProfile, rows: Iterable<KnowledgeRow>, { asked, around, wantsPrice, codes, said, context }: ReturnType<typeof searchWords>, limit = 5): Snippet[] {
  const score = (title: Set<string>, all: Set<string>) => {
    let n = 0;
    for (const w of asked) n += title.has(w) ? 3 : all.has(w) ? 2 : 0;
    for (const w of around) n += title.has(w) || all.has(w) ? 1 : 0;
    return n;
  };
  const hits: { score: number; hit: Snippet; names: Set<string>[]; named: boolean }[] = [];
  for (const f of brand.faqs) {
    const text = approvedAnswer(f);
    if (!text) continue;
    const n = score(keywords([f.question, ...f.examples].join(" ")), keywords(text));
    hits.push({ score: n, names: [], named: false, hit: { id: f.id, part: null, kind: "faq", title: f.question, text, version: markOf(text), updatedAt: null, source: { type: "settings", ref: null } } });
  }
  const specific = names(said);
  for (const row of rows) {
    if ((RULE_KINDS as readonly string[]).includes(row.kind)) continue;
    const k = usable(row);
    if (!k) continue;
    const product = productOf(k);
    // What was saved before other names and variants existed is found by the words it was saved with.
    const all = new Set(product?.structured ? [...k.terms, ...termsOfItem(k)] : k.terms);
    const own = namesOf(k);
    const coded = product ? [product.sku, ...(product.variants?.map((v) => v.sku) ?? [])].some((x) => x && codes.has(codeOf(x))) : false;
    const whole = own.some((w) => names(w) && within(w, said));
    let n = score(keywords(k.title), all) + (coded ? 8 : whole ? 4 : 0);
    const words = new Set([...all, ...own.flatMap((w) => [...w])]);
    if (own.length && specific && !coded && !sharesName(said, words) && !sharesName(context, words)) n = wantsPrice && n > 0 ? 2 : 0; // a price of something else is kept last, to be told apart from the right one
    else if (wantsPrice && (k.kind === "pricing" || (product && (amountOf(product, null) !== undefined || product.variants?.some((v) => v.amount !== undefined))))) n += 2;
    hits.push({
      score: n, names: own, named: coded || whole,
      hit: {
        id: k.document_id ?? k.id, part: k.position, kind: k.kind, title: k.title, text: textOf(k), version: k.version, updatedAt: k.updated_at,
        source: { type: k.source_type, ref: k.source_ref }, ...(Object.keys(k.data ?? {}).length ? { data: k.data, body: k.body } : {}), confirmedAt: k.confirmed_at,
      },
    });
  }
  // Another item with the very same name, in whichever language: seen together, two that disagree can't hide behind each other.
  const twins = new Map<string, number>();
  for (const h of hits) if (h.named) for (const w of h.names) twins.set(keyOf(w), Math.max(twins.get(keyOf(w)) ?? 0, h.score));
  for (const h of hits) if (!h.named) for (const w of h.names) h.score = Math.max(h.score, (twins.get(keyOf(w)) ?? 0) - 1);
  let chars = 0;
  return hits
    .filter((h) => h.score >= 2) // one word shared with the post alone is chance
    .sort((a, b) => b.score - a.score || (b.hit.updatedAt ?? "").localeCompare(a.hit.updatedAt ?? ""))
    .slice(0, limit)
    .map((h) => h.hit)
    .filter((h) => (chars += h.text.length) <= MAX_CHARS);
}

export const rulesFrom = (rows: KnowledgeRow[]): WorkspaceRules => {
  const active = rows.filter((k) => stateOf(k) === "active");
  return {
    guidelines: active.filter((k) => k.kind === "guideline").map((k) => ({ id: k.id, title: k.title, text: k.body, version: k.version })),
    restricted: active.filter((k) => k.kind === "restricted_topic").map((k) => ({ id: k.id, title: k.title, words: (k.data as { words: string[] }).words })),
  };
};
