import { z } from "zod";
import { fold, keywords, mentions } from "@/lib/words";
import type { DraftSource, KnowledgeRow } from "@/shared/types";
import { codeOf, MONEY, nameOf, STOCK } from "./identity";

/**
 * What a workspace can know, and when it may still be used. Pure: no database, no network.
 * The brand description, voice and FAQs are not here: they stay in the brand profile
 * (Settings), which every prompt already starts with.
 *
 * What was saved before products and policies had parts of their own has none, and is read as it always was.
 */

const line = (max: number) => z.string().trim().min(1).max(max);
const lines = (max: number, each = 200) => z.array(line(each)).max(max).optional();
const When = z.iso.datetime({ offset: true }).nullable().default(null);
const Amount = z.number().min(0).max(1e9);
const Currency = z.string().regex(/^[A-Z]{3}$/);
const base = {
  title: line(200),
  body: z.string().trim().max(2000).default(""),
  /** Where the owner has it from: a link, a file, a person. */
  sourceRef: line(500).nullable().default(null),
  validFrom: When,
  validUntil: When,
  /** Written down, but nobody has said yet that it is right: it is kept, and never used. */
  draft: z.boolean().optional(),
};

/** What the owner last said about it. Nothing here counts pieces: no answer means that nobody knows. */
export const AVAILABILITY = ["available", "limited", "preorder", "unavailable"] as const;
export type Availability = (typeof AVAILABILITY)[number];

const Variant = z.strictObject({ name: line(100), sku: line(60).optional(), amount: Amount.optional(), availability: z.enum(AVAILABILITY).optional() });
export type Variant = z.infer<typeof Variant>;

const ProductData = z
  .strictObject({
    type: z.enum(["product", "service"]).optional(),
    /** Other names people use for it, in any language. */
    aliases: lines(20, 100),
    sku: line(60).optional(),
    variants: z.array(Variant).max(30).optional(),
    /** One price for all of it. With prices of their own, the variants say theirs, and there is none here. */
    amount: Amount.optional(),
    currency: Currency.optional(),
    per: line(50).optional(),
    availability: z.enum(AVAILABILITY).optional(),
    conditions: lines(15),
    url: z.url({ protocol: /^https?$/ }).max(500).optional(),
    /** From before `availability`. The form had it on by itself, so only "false" was ever something the owner said. */
    available: z.boolean().optional(),
  })
  .refine((d) => d.currency || (d.amount === undefined && !d.variants?.some((v) => v.amount !== undefined)), { path: ["currency"], message: "a price needs a currency" })
  .refine((d) => d.amount === undefined || !d.variants?.some((v) => v.amount !== undefined), { path: ["amount"], message: "either one price for all, or a price for each variant" })
  .refine((d) => d.availability === undefined || !d.variants?.some((v) => v.availability), { path: ["availability"], message: "either for all, or for each variant" })
  .refine((d) => new Set(d.variants?.map((v) => [...nameOf(v.name)].sort().join(" ") || v.name.toLowerCase())).size === (d.variants?.length ?? 0), { path: ["variants"], message: "two variants have the same name" });
export type ProductData = z.infer<typeof ProductData>;

export const POLICY_TOPICS = ["shipping", "payment", "return", "exchange", "refund", "offer"] as const;
export type PolicyTopic = (typeof POLICY_TOPICS)[number];
const PolicyData = z
  .strictObject({
    topic: z.enum(POLICY_TOPICS).optional(),
    /** What it is limited to: a kind of product, a branch. Without it, it is the general rule. */
    appliesTo: line(200).optional(),
    /** Shipping: how long it takes. Return, exchange and refund: how long people have. */
    days: z.strictObject({ min: z.number().int().min(0).max(365).optional(), max: z.number().int().min(0).max(3650) }).refine((d) => d.min === undefined || d.min <= d.max, { path: ["min"], message: "must not be more than max" }).optional(),
    fee: z.strictObject({ amount: Amount, currency: Currency }).optional(),
    /** Shipping is free from this total up, in the fee's currency. */
    freeOver: Amount.optional(),
    /** Shipping: where to. None: everywhere, as far as this says. */
    areas: lines(40, 100),
    methods: lines(20, 100),
    /** All of these have to hold for the person who asks. That nobody has checked them is never left out. */
    conditions: lines(15),
    exceptions: lines(15),
    code: line(50).optional(),
  })
  .refine((d) => d.freeOver === undefined || d.fee, { path: ["fee"], message: "needs the usual fee as well" });
export type PolicyData = z.infer<typeof PolicyData>;

export const QUESTION_TOPICS = ["faq", "business"] as const;
/** `also`: other ways people ask it. */
const QuestionData = z.strictObject({ topic: z.enum(QUESTION_TOPICS).optional(), also: lines(20) });

const says = (d: Record<string, unknown>) => Object.keys(d).some((k) => k !== "topic" && k !== "appliesTo");

export const KnowledgeInput = z
  .discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("product"), ...base, data: ProductData.default({}) }),
    z.strictObject({ kind: z.literal("pricing"), ...base, data: z.strictObject({ amount: Amount, currency: Currency, per: line(50).optional() }) }),
    z.strictObject({ kind: z.literal("policy"), ...base, data: PolicyData.optional() }),
    /** A question people ask, with its answer. For drafts; the ones that may be answered automatically are the FAQs in Settings. */
    z.strictObject({ kind: z.literal("question"), ...base, body: line(2000), data: QuestionData.optional() }),
    /** How to answer. The title is the rule. */
    z.strictObject({ kind: z.literal("guideline"), ...base }),
    /** What the page doesn't talk about. A message with one of the words goes to the owner. */
    z.strictObject({
      kind: z.literal("restricted_topic"), ...base,
      data: z.strictObject({ words: z.array(line(100).refine((w) => mentions(w, [w]), "needs letters or digits")).min(1).max(30) }),
    }),
  ])
  .refine((i) => i.kind !== "policy" || i.body || says(i.data ?? {}), { path: ["body"], message: "a policy has to say something" })
  .refine((i) => !i.validFrom || !i.validUntil || Date.parse(i.validFrom) < Date.parse(i.validUntil), { path: ["validUntil"], message: "must be after validFrom" });
export type KnowledgeInput = z.infer<typeof KnowledgeInput>;

export const DocumentInput = z
  .strictObject({ title: line(200), content: line(50_000), sourceRef: base.sourceRef, validFrom: When, validUntil: When, draft: base.draft })
  .refine((i) => !i.validFrom || !i.validUntil || Date.parse(i.validFrom) < Date.parse(i.validUntil), { path: ["validUntil"], message: "must be after validFrom" });
export type DocumentInput = z.infer<typeof DocumentInput>;

/** Rules are always applied. Everything else is a fact, looked up when it fits. */
export const RULE_KINDS = ["guideline", "restricted_topic"] as const;

export interface WorkspaceRules {
  guidelines: { id: string; title: string; text: string; version: number }[];
  restricted: { id: string; title: string; words: string[] }[];
}

/** The restricted topic a text touches, or null. */
export const restrictedTopic = (rules: WorkspaceRules, text: string): string | null => rules.restricted.find((t) => mentions(text, t.words))?.title ?? null;

// ---------- Where it stands ----------

/** Prices change quietly: after this long without a person confirming one, it is no longer used. */
const PRICE_GOOD_FOR_MS = 90 * 86400_000;
/**
 * A draft hasn't started yet, and won't until someone approves it; what was put away has long ended. Written
 * in the dates every version of the code already obeys, so none of them, an older one included, can take
 * either for a fact.
 */
export const DRAFT_FROM = "9999-01-01T00:00:00.000Z";
export const PUT_AWAY = "1970-01-01T00:00:00.000Z";
// A little to spare, so that a date an older form moved by a day is still what it was.
const isDraft = (from: string | null) => Boolean(from && Date.parse(from) >= Date.parse("9000-01-01T00:00:00Z"));
const isPutAway = (until: string | null) => Boolean(until && Date.parse(until) <= Date.parse("1973-01-01T00:00:00Z"));

/**
 * The date the owner meant is kept inside the mark, so that it comes back with the item: every second of it is
 * a thousandth of one after the mark. The mark alone means that there was none.
 */
const marked = (mark: string, date: string | null) => new Date(Date.parse(mark) + (date ? Math.max(1, Math.floor(Date.parse(date) / 1000)) : 0)).toISOString();
const inside = (mark: string, date: string) => { const kept = Date.parse(date) - Date.parse(mark); return kept > 0 ? new Date(kept * 1000).toISOString() : null; };
export const draftFrom = (from: string | null) => marked(DRAFT_FROM, from);
export const putAway = (until: string | null) => marked(PUT_AWAY, until);
/** The dates as the owner gave them, whatever state the item is in. */
export const datesOf = (k: { valid_from: string | null; valid_until: string | null }) => ({
  from: k.valid_from && isDraft(k.valid_from) ? inside(DRAFT_FROM, k.valid_from) : k.valid_from,
  until: k.valid_until && isPutAway(k.valid_until) ? inside(PUT_AWAY, k.valid_until) : k.valid_until,
});

export const STATES = ["active", "draft", "scheduled", "expired", "needs_confirming", "archived"] as const;
export type State = (typeof STATES)[number];

/** Whether it may be used now, and why not. */
export function stateOf(k: Pick<KnowledgeRow, "kind" | "valid_from" | "valid_until" | "confirmed_at"> & { data?: KnowledgeRow["data"] }, now = Date.now()): State {
  if (isPutAway(k.valid_until)) return "archived";
  if (isDraft(k.valid_from)) return "draft";
  if (k.valid_until && Date.parse(k.valid_until) <= now) return "expired";
  if (k.valid_from && Date.parse(k.valid_from) > now) return "scheduled";
  const ages = k.kind === "pricing" || (k.kind === "product" && goesStale((k.data ?? {}) as ProductData));
  return ages && now - Date.parse(k.confirmed_at) > PRICE_GOOD_FOR_MS ? "needs_confirming" : "active";
}
/** The same for a document, which has no price of its own to grow old. */
export const documentState = (d: { valid_from: string | null; valid_until: string | null }, now = Date.now()): State => stateOf({ kind: "document", valid_from: d.valid_from, valid_until: d.valid_until, confirmed_at: new Date(now).toISOString() }, now);

const goesStale = (d: ProductData) => d.amount !== undefined || d.availability !== undefined || d.available === false || Boolean(d.variants?.some((v) => v.amount !== undefined || v.availability));

const unspoken = (body: string) => body.split(/(?<=\n)|(?<=[.!?؟])\s+/).filter((s) => !MONEY.test(fold(s)) && !STOCK.test(fold(s))).join(" ").trim();

/**
 * The item as it may be used now, or null. A product nobody confirmed for a long time is still that product, so
 * it stays without its price and its stock: they are then unknown, not what they were. What its text says of
 * either goes with them, and so does the switch from before `availability`.
 */
export function usable<K extends KnowledgeRow>(k: K, now = Date.now()): K | null {
  const state = stateOf(k, now);
  if (state === "active") return k;
  if (state !== "needs_confirming" || k.kind !== "product") return null;
  const { amount: _a, currency: _c, per: _p, availability: _v, available: _o, variants, ...rest } = k.data as ProductData;
  return { ...k, body: unspoken(k.body), data: { ...rest, ...(variants ? { variants: variants.map(({ name, sku }) => ({ name, ...(sku ? { sku } : {}) })) } : {}) } };
}

// ---------- In words ----------

/** A product's own parts, or null for anything else. `structured`: saved with parts of its own, so its silence means "unknown". */
export function productOf(k: { kind: string; data?: Record<string, unknown> }): (ProductData & { structured: boolean }) | null {
  if (k.kind !== "product") return null;
  const d = (k.data ?? {}) as ProductData;
  return { ...d, ...(d.availability === undefined && d.available === false ? { availability: "unavailable" as const } : {}), structured: Object.keys(d).some((key) => key !== "available" && key !== "url") };
}
export const policyOf = (k: { kind: string; data?: Record<string, unknown> }): PolicyData | null => (k.kind === "policy" ? ((k.data ?? {}) as PolicyData) : null);

/** What one variant costs. Another variant's price, or none, is never taken for it. */
export const amountOf = (p: ProductData, v: Variant | null): number | undefined => (p.variants?.some((x) => x.amount !== undefined) ? v?.amount : p.amount);
export const availabilityOf = (p: ProductData, v: Variant | null): Availability | undefined => (p.variants?.some((x) => x.availability) ? v?.availability : p.availability);

// In both languages, because the reply may be in either and is checked against these words (lib/policy.ts).
const IN_STOCK: Record<Availability, string> = { available: "available now / متوفر", limited: "limited quantity, available now / متوفر بكمية محدودة", preorder: "by pre-order only / بالطلب المسبق", unavailable: "not available now / غير متوفر" };
const money = (amount: number, d: { currency?: string; per?: string }) => `${amount} ${d.currency ?? ""}${d.per ? ` / ${d.per}` : ""}`.trim();

function productText(d: ProductData & { structured: boolean }): string[] {
  if (!d.structured) return [d.available === false ? "not available now" : "", d.url ?? ""];
  const of = (v: Variant | null) => {
    const amount = amountOf(d, v);
    const stock = availabilityOf(d, v);
    return [amount === undefined ? "price not known" : money(amount, d), stock ? IN_STOCK[stock] : "stock not known", v?.sku ? `ref ${v.sku}` : ""].filter(Boolean).join(", ");
  };
  return [
    d.aliases?.length ? `Also called: ${d.aliases.join(", ")}` : "",
    d.sku ? `ref ${d.sku}` : "",
    ...(d.variants?.length ? d.variants.map((v) => `- ${v.name}: ${of(v)}`) : [of(null)]),
    d.conditions?.length ? `Only if / بشرط: ${d.conditions.join("; ")}` : "",
    d.url ?? "",
  ];
}

const LABEL: Record<PolicyTopic, string> = {
  shipping: "Delivery / التوصيل والشحن", payment: "Payment / الدفع", return: "Return / إرجاع المنتج", exchange: "Exchange / استبدال المنتج", refund: "Refund / استرداد الفلوس", offer: "Offer, discount / عرض وخصم",
};
function policyText(d: PolicyData, until: string | null | undefined): string[] {
  const days = d.days && `${d.days.min !== undefined && d.days.min !== d.days.max ? `${d.days.min}-` : ""}${d.days.max} days / أيام`;
  return [
    d.topic ? LABEL[d.topic] : "",
    d.appliesTo ? `Only for / خاص بـ: ${d.appliesTo}` : "",
    d.areas?.length ? `Areas / المناطق: ${d.areas.join(", ")}` : "",
    days ? `${d.topic === "shipping" ? "Takes / المدة" : "Within / خلال"}: ${days}` : "",
    d.fee ? `Fee / المصاريف: ${d.fee.amount === 0 ? "free / مجاني" : money(d.fee.amount, d.fee)}${d.freeOver !== undefined ? `, free / مجاني from ${money(d.freeOver, d.fee)}` : ""}` : "",
    d.methods?.length ? `Ways to pay / طرق الدفع: ${d.methods.join(", ")}` : "",
    d.code ? `Code / الكود: ${d.code}` : "",
    d.conditions?.length ? `Only if / بشرط: ${d.conditions.join("; ")}` : "",
    d.exceptions?.length ? `Not for / ماعدا: ${d.exceptions.join("; ")}` : "",
    d.topic === "offer" && until ? `Until / لحد: ${until.slice(0, 10)}` : "",
  ];
}

/** The item in words, structured part included. */
export function textOf(k: Pick<KnowledgeRow, "kind" | "title" | "body" | "data"> & { valid_until?: string | null }): string {
  const product = productOf(k);
  const policy = policyOf(k);
  if (product?.structured) return [k.body, ...productText(product)].filter(Boolean).join("\n");
  if (policy) return [k.body, ...policyText(policy, k.valid_until)].filter(Boolean).join("\n");
  const d = k.data as { amount?: number; currency?: string; per?: string };
  const facts = [...(k.kind === "pricing" ? [money(d.amount ?? 0, d)] : []), ...(product ? productText(product) : [])].filter(Boolean);
  return [facts.join(", "), k.body].filter(Boolean).join("\n");
}

/** What it is looked up by: what the owner wrote, not the words around it that every product has. */
function searchText(k: Pick<KnowledgeRow, "kind" | "title" | "body" | "data">): string {
  const p = productOf(k);
  if (p?.structured) return [k.body, ...(p.aliases ?? []), ...(p.variants?.map((v) => v.name) ?? []), ...(p.conditions ?? [])].join("\n");
  const d = policyOf(k);
  if (d) return [k.body, d.topic ? LABEL[d.topic] : "", d.appliesTo, ...(d.areas ?? []), ...(d.methods ?? []), ...(d.conditions ?? []), ...(d.exceptions ?? []), d.code].filter(Boolean).join("\n");
  if (k.kind === "question") return [k.body, ...((k.data as { also?: string[] }).also ?? [])].join("\n");
  return textOf(k);
}

/** Marks an FAQ's words, which have no version of their own: other words, another mark. */
export const markOf = (text: string) => [...text].reduce((h, c) => (Math.imul(h, 31) + c.codePointAt(0)!) | 0, 7) >>> 0;
/** An FAQ as the source of a draft. */
export const faqSource = (id: string, title: string, answer: string): DraftSource => ({ type: "knowledge", id, kind: "faq", title, version: markOf(answer) });

/** The words an item is found by. */
export const termsOf = (title: string, body: string) => [...keywords(`${title}\n${body}`)].slice(0, 400);
/** The same for an item with all its parts: its other names and references too. */
export function termsOfItem(k: Pick<KnowledgeRow, "kind" | "title" | "body" | "data">): string[] {
  const p = productOf(k);
  const codes = p ? [p.sku, ...(p.variants?.map((v) => v.sku) ?? [])].filter((x) => x !== undefined).map(codeOf).filter(Boolean) : [];
  return [...new Set([...codes, ...termsOf(k.title, searchText(k))])];
}

const PART = 700;

/** Splits a document where it breathes: paragraphs, then sentences, then words. */
export function splitDocument(content: string): string[] {
  const pieces = content
    .replace(/\r\n?/g, "\n")
    .split(/\n\s*\n/)
    .flatMap((p) => (p.length <= PART ? [p] : p.split(/(?<=[.!?؟\n])\s+/)))
    .flatMap((s) => (s.length <= PART ? [s] : (s.match(new RegExp(`[\\s\\S]{1,${PART}}(?=\\s|$)|[\\s\\S]{1,${PART}}`, "gu")) ?? [])))
    .map((s) => s.trim())
    .filter(Boolean);
  const parts: string[] = [];
  for (const p of pieces) {
    const last = parts.at(-1);
    if (last !== undefined && last.length + p.length + 1 <= PART) parts[parts.length - 1] = `${last}\n${p}`;
    else parts.push(p);
  }
  return parts;
}
