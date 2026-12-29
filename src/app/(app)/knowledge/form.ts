import type { Template } from "@/i18n/text/knowledge";
import type { listKnowledge } from "@/modules/knowledge/manage";
import type { Availability, PolicyData, ProductData } from "@/modules/knowledge/item";

/** Between an item as it is kept (modules/knowledge/item.ts) and the form a business owner fills in. No screen here. */

export type Entry = Awaited<ReturnType<typeof listKnowledge>>[number];
/** What the form is for. "policy" is one from before policies had a topic, or one that fits none. */
export type Form = "guideline" | "restricted_topic" | "policy" | Template;
export const TEMPLATES: Template[] = ["product", "service", "business", "faq", "shipping", "payment", "return", "exchange", "refund", "offer", "pricing"];
/** The policies with a topic, in the engine's own words. */
export const POLICIES = ["shipping", "payment", "return", "exchange", "refund", "offer"] as const;
export const isPolicy = (f: Form) => f === "policy" || (POLICIES as readonly string[]).includes(f);
/** "unknown" is an answer here; what is kept is that nothing was said. */
export type Stock = Availability | "unknown";
export const STOCKS: Stock[] = ["unknown", "available", "limited", "preorder", "unavailable"];

export interface Row { name: string; amount: string; stock: Stock; sku?: string }

/** A date box gives a day; the person means their own day, start or end of it. */
export const toIso = (d: string, end: boolean) => (d ? new Date(`${d}T${end ? "23:59:59" : "00:00:00"}`).toISOString() : null);
export const toDay = (iso: string | null) => (iso ? new Intl.DateTimeFormat("en-CA").format(new Date(iso)) : "");
const list = (x: string) => x.split(/[،,\n]/).map((w) => w.trim()).filter(Boolean);
const lines = (x: string) => x.split("\n").map((w) => w.trim()).filter(Boolean);

export const blank = (form: Form) => ({
  id: null as string | null, version: 0, state: null as Entry["state"] | null, form, title: "", body: "", source: "", from: "", until: "",
  amount: "", currency: "EGP", per: "", aliases: "", sku: "", stock: "unknown" as Stock, many: false, rows: [] as Row[], url: "",
  areas: "", min: "", max: "", fee: "", free: "", methods: "", conditions: "", exceptions: "", appliesTo: "", code: "", also: "", words: "",
});
export type Values = ReturnType<typeof blank>;

function formFor(k: Entry): Form {
  const d = k.data as { type?: string; topic?: string };
  if (k.kind === "product") return d.type === "service" ? "service" : "product";
  if (k.kind === "policy") return (d.topic as PolicyData["topic"]) ?? "policy";
  if (k.kind === "question") return d.topic === "business" ? "business" : "faq";
  return k.kind as "pricing" | "guideline" | "restricted_topic";
}

const num = (x: number | undefined) => x?.toString() ?? "";

export function valuesOf(k: Entry): Values {
  const p = k.data as ProductData;
  const y = k.data as PolicyData;
  const q = k.data as { also?: string[]; words?: string[] };
  // A draft and something put away keep their state in their dates: those are no dates of the owner's.
  const dated = k.state !== "draft" && k.state !== "archived";
  return {
    ...blank(formFor(k)), id: k.id, version: k.version, state: k.state, title: k.title, body: k.body, source: k.source_ref ?? "",
    from: dated ? toDay(k.valid_from) : "", until: k.state === "archived" ? "" : toDay(k.valid_until),
    amount: num(p.amount), currency: p.currency ?? y.fee?.currency ?? "EGP", per: p.per ?? "", aliases: p.aliases?.join("، ") ?? "", sku: p.sku ?? "", url: p.url ?? "",
    stock: p.availability ?? (p.available === false ? "unavailable" : "unknown"), many: Boolean(p.variants?.length), rows: p.variants?.map((v) => ({ name: v.name, amount: num(v.amount), stock: v.availability ?? "unknown", sku: v.sku })) ?? [],
    areas: y.areas?.join("، ") ?? "", min: num(y.days?.min), max: num(y.days?.max), fee: num(y.fee?.amount), free: num(y.freeOver), methods: y.methods?.join("، ") ?? "", conditions: y.conditions?.join("\n") ?? "", exceptions: y.exceptions?.join("\n") ?? "",
    appliesTo: y.appliesTo ?? "", code: y.code ?? "", also: q.also?.join("\n") ?? "", words: q.words?.join("، ") ?? "",
  };
}

/** Only what was filled in: an empty box says nothing, not zero. */
const some = <T extends object>(o: T) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== "" && !(Array.isArray(v) && !v.length)));
const n = (x: string) => (x.trim() === "" ? undefined : Number(x));

/** What a problem is, by the name of its sentence (text/knowledge.ts, `bad`), and by the field it belongs to. */
export type Bad = { field: "price" | "rows" | "body" | "days" | "fee" | "from"; why: "price" | "twice" | "empty" | "days" | "fee" | "draftStart" };

export function problemsIn(v: Values, draft: boolean): Bad[] {
  const out: Bad[] = [];
  if (v.many && v.amount.trim() && v.rows.some((r) => r.amount.trim())) out.push({ field: "price", why: "price" });
  const names = v.rows.map((r) => r.name.trim().toLowerCase()).filter(Boolean);
  if (v.many && new Set(names).size < names.length) out.push({ field: "rows", why: "twice" });
  if (isPolicy(v.form)) {
    const says = [v.body, v.areas, v.max, v.fee, v.methods, v.conditions, v.exceptions, v.code].some((x) => x.trim());
    if (!says) out.push({ field: "body", why: "empty" });
    if (v.min.trim() && v.max.trim() && Number(v.min) > Number(v.max)) out.push({ field: "days", why: "days" });
    if (v.free.trim() && !v.fee.trim()) out.push({ field: "fee", why: "fee" });
  }
  if (draft && v.from) out.push({ field: "from", why: "draftStart" });
  return out;
}

/** What /api/knowledge takes (KnowledgeInput). */
export function toInput(v: Values, draft: boolean) {
  const f = v.form;
  const currency = v.currency.trim().toUpperCase();
  const stock = (s: Stock) => (s === "unknown" ? undefined : s);
  const base = { title: v.title, body: v.body, sourceRef: v.source.trim() || null, validFrom: toIso(v.from, false), validUntil: toIso(v.until, true), ...(draft ? { draft } : {}) };
  if (f === "pricing") return { kind: "pricing", ...base, data: { amount: Number(v.amount), ...some({ currency, per: v.per.trim() }) } };
  if (f === "guideline") return { kind: f, ...base };
  if (f === "restricted_topic") return { kind: f, ...base, data: { words: list(v.words) } };
  if (f === "faq" || f === "business") return { kind: "question", ...base, data: { topic: f, ...some({ also: lines(v.also) }) } };
  if (f === "product" || f === "service") {
    const rows = v.many ? v.rows.filter((r) => r.name.trim()) : [];
    const priced = Boolean(v.amount.trim()) || rows.some((r) => r.amount.trim());
    return {
      kind: "product", ...base,
      data: {
        type: f,
        ...some({
          aliases: list(v.aliases), sku: v.sku.trim(), amount: n(v.amount), currency: priced ? currency : "", per: priced ? v.per.trim() : "", url: v.url.trim(), conditions: lines(v.conditions), availability: rows.length ? undefined : stock(v.stock),
          variants: rows.map((r) => ({ name: r.name.trim(), ...some({ amount: n(r.amount), availability: stock(r.stock), sku: r.sku ?? "" }) })),
        }),
      },
    };
  }
  const days = v.max.trim() ? { max: Number(v.max), ...(f === "shipping" && v.min.trim() ? { min: Number(v.min) } : {}) } : undefined;
  return {
    kind: "policy", ...base,
    data: some({
      topic: f === "policy" ? undefined : f, appliesTo: v.appliesTo.trim(), conditions: lines(v.conditions), exceptions: lines(v.exceptions),
      ...(f === "shipping" ? { areas: list(v.areas), days, fee: v.fee.trim() ? { amount: Number(v.fee), currency } : undefined, freeOver: n(v.free) } : {}),
      ...(["return", "exchange", "refund"].includes(f) ? { days } : {}), ...(f === "payment" ? { methods: list(v.methods) } : {}), ...(f === "offer" ? { code: v.code.trim() } : {}),
    }),
  };
}
