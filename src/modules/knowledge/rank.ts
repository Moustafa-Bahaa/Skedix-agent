import { approvedAnswer, type BrandProfile } from "@/lib/brand";
import { asksPrice } from "@/lib/policy";
import { keywords } from "@/lib/words";
import type { KnowledgeRow } from "@/shared/types";
import { RULE_KINDS, stateOf, textOf, type WorkspaceRules } from "./item";

/** Which facts fit a question, and which rules are in force, given the rows. Pure: retrieve.ts reads them from the database. */

/** A fact found for a question, and where it comes from. Always written or approved by a person. */
export interface Snippet {
  /** The FAQ, the item, or the document (then `part` says which part of it). */
  id: string;
  part: number | null;
  kind: string;
  title: string;
  text: string;
  version: number | null;
  updatedAt: string | null;
  source: { type: "settings" | "owner" | "import" | "document"; ref: string | null };
}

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
  return { asked, around, terms: [...asked, ...around].slice(0, 80), wantsPrice: asksPrice(query) };
}

/** The best ones first. `rows` may hold more than fits: rules, and what is outdated, are left out here. */
export function rankKnowledge(brand: BrandProfile, rows: Iterable<KnowledgeRow>, { asked, around, wantsPrice }: ReturnType<typeof searchWords>, limit = 5): Snippet[] {
  const score = (title: Set<string>, all: Set<string>) => {
    let n = 0;
    for (const w of asked) n += title.has(w) ? 3 : all.has(w) ? 2 : 0;
    for (const w of around) n += title.has(w) || all.has(w) ? 1 : 0;
    return n;
  };
  const hits: { score: number; hit: Snippet }[] = [];
  for (const f of brand.faqs) {
    const text = approvedAnswer(f);
    if (!text) continue;
    const n = score(keywords([f.question, ...f.examples].join(" ")), keywords(text));
    hits.push({ score: n, hit: { id: f.id, part: null, kind: "faq", title: f.question, text, version: null, updatedAt: null, source: { type: "settings", ref: null } } });
  }
  for (const k of rows) {
    if ((RULE_KINDS as readonly string[]).includes(k.kind) || stateOf(k) !== "active") continue;
    const n = score(keywords(k.title), new Set(k.terms)) + (wantsPrice && k.kind === "pricing" ? 2 : 0);
    hits.push({
      score: n,
      hit: {
        id: k.document_id ?? k.id, part: k.position, kind: k.kind, title: k.title, text: textOf(k), version: k.version, updatedAt: k.updated_at,
        source: { type: k.source_type, ref: k.source_ref },
      },
    });
  }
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
