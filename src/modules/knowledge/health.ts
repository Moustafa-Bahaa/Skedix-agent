import { approvedAnswer, type BrandProfile } from "@/lib/brand";
import { fold } from "@/lib/words";
import type { DocumentRow, KnowledgeRow } from "@/shared/types";
import { conflictsIn, MONEY, STOCK, type Conflict } from "./evidence";
import { nameOf, names, keyOf } from "./identity";
import { amountOf, availabilityOf, documentState, policyOf, productOf, RULE_KINDS, stateOf, textOf, usable, type PolicyTopic, type State } from "./item";
import type { Snippet } from "./rank";

/**
 * What a business owner should look at in their own knowledge. Each check is one plain question about what is on
 * file, with the items it is about; there is no score, because nobody could say what one would mean. Pure.
 */

/** Where an item belongs, in the order a business owner thinks of them. */
export const SECTIONS = ["business", "product", "service", "pricing", "shipping", "payment", "returns", "refund", "offers", "faq"] as const;
export type Section = (typeof SECTIONS)[number];

/** Policies from before they had a topic are sorted by their title, for finding them. Nothing is decided by it. */
const BY_WORDS: [Section, RegExp][] = [
  ["offers", /عرض|عروض|خصم|كوبون|offer|discount|promo|coupon/], ["shipping", /شحن|توصيل|shipping|deliver/], ["refund", /استرداد|فلوس|المبلغ|refund|money back/],
  ["returns", /ارجاع|استرجاع|مرتجع|استبدال|تبديل|return|exchange/], ["payment", /دفع|تقسيط|payment|installment/],
];
const OF_TOPIC: Record<PolicyTopic, Section> = { shipping: "shipping", payment: "payment", return: "returns", exchange: "returns", refund: "refund", offer: "offers" };

export function sectionOf(k: Pick<KnowledgeRow, "kind" | "title" | "body" | "data">): Section {
  if (k.kind === "product") return productOf(k)?.type === "service" ? "service" : "product";
  if (k.kind === "pricing") return "pricing";
  const topic = policyOf(k)?.topic;
  if (topic) return OF_TOPIC[topic];
  if (k.kind === "policy") return BY_WORDS.find(([, re]) => re.test(fold(k.title)))?.[0] ?? "business";
  return (k.data as { topic?: string }).topic === "business" ? "business" : "faq";
}

/** What most customers ask about. Missing: nothing in use speaks of it, as an item, an FAQ or a document. */
const EXPECTED = ["products", "business", "shipping", "payment", "returns", "refund"] as const;
export type Expected = (typeof EXPECTED)[number];
const SPEAKS: Record<Exclude<Expected, "products">, RegExp> = {
  business: /مواعيد|عنوان|بنفتح|فاتحين|فرع|hours|address|open|location|branch/, shipping: BY_WORDS[1][1], payment: /دفع|كاش|فيزا|تقسيط|\bpay|cash|visa/,
  returns: /ارجاع|استرجاع|مرتجع|استبدال|تبديل|return|exchange/, refund: /استرداد|فلوس|المبلغ|refund|money back/,
};

export const CHECKS = ["conflict", "no_price", "to_confirm", "expired", "draft", "shared_name", "vague_name", "no_stock", "ending_soon", "no_end"] as const;
export type Check = (typeof CHECKS)[number];
/** Two of these stop the assistant from answering, or make it answer from nothing. The rest can wait. */
export const URGENT: readonly Check[] = ["conflict", "no_price", "to_confirm", "expired", "shared_name"];

export interface About { id: string; title: string; kind: string }
export interface Problem { check: Check; items: (About & { detail?: string })[]; conflict?: Conflict }
export interface Health {
  counts: { active: number; state: Record<State, number>; section: Record<Section, number>; documents: number; rules: number };
  problems: Problem[];
  missing: Expected[];
}

const SOON_MS = 7 * 86400_000;
const about = (k: KnowledgeRow, detail?: string) => ({ id: k.id, title: k.title, kind: k.kind, ...(detail ? { detail } : {}) });
const snippet = (k: KnowledgeRow): Snippet => ({ id: k.id, part: null, kind: k.kind, title: k.title, text: textOf(k), version: k.version, updatedAt: k.updated_at, source: { type: k.source_type, ref: k.source_ref }, data: k.data });

/** `rows`: every item of the workspace but document parts. */
export function checkHealth(brand: BrandProfile, rows: KnowledgeRow[], documents: Pick<DocumentRow, "id" | "title" | "valid_from" | "valid_until">[], now = Date.now()): Health {
  const isRule = (k: KnowledgeRow) => (RULE_KINDS as readonly string[]).includes(k.kind);
  const facts = rows.filter((k) => !isRule(k));
  const at = new Map(rows.map((k) => [k.id, stateOf(k, now)]));
  const inState = (s: State, list = rows) => list.filter((k) => at.get(k.id) === s);
  const live = facts.flatMap((k) => usable(k, now) ?? []);
  const docs = documents.map((d) => ({ ...d, state: documentState(d, now) }));
  const doc = (d: { id: string; title: string }) => ({ id: d.id, title: d.title, kind: "document" });

  const products = live.flatMap((k) => { const p = productOf(k); return p ? [{ k, p }] : []; });
  const priced = new Set(live.filter((k) => k.kind === "pricing").map((k) => keyOf(nameOf(k.title))));
  const stale = new Set(inState("needs_confirming").map((k) => k.id));
  /** The product's own names, and which of its variants have no value. */
  const lacking = (p: (typeof products)[number]["p"], value: typeof amountOf | typeof availabilityOf) => {
    const none = (p.variants ?? []).filter((v) => value(p, v) === undefined);
    return p.variants?.length ? (none.length ? none.map((v) => v.name) : null) : value(p, null) === undefined ? [] : null;
  };
  const without = (value: typeof amountOf | typeof availabilityOf, inText: RegExp, elsewhere: (k: KnowledgeRow, names: string[]) => boolean) =>
    products.flatMap(({ k, p }) => {
      const none = lacking(p, value);
      return !none || stale.has(k.id) || (!p.structured && inText.test(fold(`${k.title}\n${k.body}`))) || elsewhere(k, [k.title, ...(p.aliases ?? [])]) ? [] : [about(k, none.length ? none.join(", ") : undefined)];
    });

  const called = new Map<string, KnowledgeRow[]>();
  for (const { k, p } of products) for (const n of new Set([k.title, ...(p.aliases ?? [])].map((x) => keyOf(nameOf(x))))) if (n) called.set(n, [...(called.get(n) ?? []), k]);
  const shared = [...called.values()].filter((list) => new Set(list.map((k) => keyOf(nameOf(k.title)))).size > 1);
  const pairs = new Set<string>();

  const conflicts = conflictsIn(live.map(snippet));
  const byId = new Map(rows.map((k) => [k.id, k]));
  const some = (check: Check, items: Problem["items"]): Problem[] => (items.length ? [{ check, items }] : []);
  const problems: Problem[] = [
    ...conflicts.map((c): Problem => ({ check: "conflict", items: [about(byId.get(c.a.id)!, c.a.says), about(byId.get(c.b.id)!, c.b.says)], conflict: c })),
    ...some("no_price", without(amountOf, MONEY, (_, own) => own.some((n) => priced.has(keyOf(nameOf(n)))))),
    ...some("to_confirm", inState("needs_confirming").map((k) => about(k))),
    ...some("expired", [...inState("expired").map((k) => about(k)), ...docs.filter((d) => d.state === "expired").map(doc)]),
    ...some("draft", [...inState("draft").map((k) => about(k)), ...docs.filter((d) => d.state === "draft").map(doc)]),
    ...shared.flatMap((list): Problem[] => { const key = list.map((k) => k.id).sort().join(); return pairs.has(key) ? [] : (pairs.add(key), [{ check: "shared_name", items: list.map((k) => about(k)) }]); }),
    ...some("vague_name", products.filter(({ k, p }) => ![k.title, ...(p.aliases ?? [])].some((n) => names(nameOf(n)))).map(({ k }) => about(k))),
    ...some("no_stock", without(availabilityOf, STOCK, () => false).filter((x) => productOf(byId.get(x.id)!)?.type !== "service")),
    ...some("ending_soon", live.filter((k) => k.valid_until && Date.parse(k.valid_until) - now < SOON_MS).map((k) => about(k))),
    ...some("no_end", live.filter((k) => policyOf(k)?.topic === "offer" && !k.valid_until).map((k) => about(k))),
  ];

  const spoken = [...live.filter((k) => k.kind !== "product" && k.kind !== "pricing").map((k) => fold(`${k.title}\n${textOf(k)}`)), ...brand.faqs.filter((f) => approvedAnswer(f)).map((f) => fold(`${f.question}\n${f.answer}`)), ...docs.filter((d) => d.state === "active").map((d) => fold(d.title))];
  const sections = new Set(live.map(sectionOf));
  const topics = new Set(live.map((k) => policyOf(k)?.topic));
  const known: Record<Expected, () => boolean> = {
    products: () => products.length > 0 || sections.has("pricing"),
    business: () => live.some((k) => (k.data as { topic?: string }).topic === "business") || spoken.some((t) => SPEAKS.business.test(t)),
    shipping: () => sections.has("shipping") || spoken.some((t) => SPEAKS.shipping.test(t)),
    payment: () => sections.has("payment") || spoken.some((t) => SPEAKS.payment.test(t)),
    returns: () => topics.has("return") || topics.has("exchange") || spoken.some((t) => SPEAKS.returns.test(t)),
    // That a product can be returned doesn't say that the money comes back, so the words of a structured policy on returns don't count.
    refund: () => topics.has("refund") || live.some((k) => k.kind !== "product" && !policyOf(k)?.topic && SPEAKS.refund.test(fold(`${k.title}\n${k.body}`))) || brand.faqs.some((f) => approvedAnswer(f) && SPEAKS.refund.test(fold(`${f.question}\n${f.answer}`))),
  };
  const count = <T extends string>(all: readonly T[], n: (x: T) => number) => Object.fromEntries(all.map((x) => [x, n(x)])) as Record<T, number>;
  return {
    counts: {
      active: live.length, documents: docs.filter((d) => d.state === "active").length, rules: inState("active").filter(isRule).length,
      state: count(["active", "draft", "scheduled", "expired", "needs_confirming", "archived"], (s) => inState(s, facts).length + docs.filter((d) => d.state === s).length),
      section: count(SECTIONS, (s) => live.filter((k) => sectionOf(k) === s).length),
    },
    problems, missing: EXPECTED.filter((x) => !known[x]()),
  };
}
