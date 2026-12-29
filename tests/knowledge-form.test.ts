import { describe, expect, it } from "vitest";
import { blank, problemsIn, toInput, valuesOf, type Entry, type Values } from "../src/app/(app)/knowledge/form";
import { readTextFile } from "../src/app/(app)/knowledge/textFile";
import { datesOf, DRAFT_FROM, draftFrom, KnowledgeInput } from "../src/modules/knowledge/item";

/** Between the form a business owner fills in and what is kept. */
const fill = (form: Values["form"], o: Partial<Values>) => ({ ...blank(form), title: "x", ...o });
const entry = (i: KnowledgeInput, o: object = {}) => ({ id: "k", version: 3, state: "active", kind: i.kind, title: i.title, body: i.body, data: ("data" in i ? i.data : undefined) ?? {}, source_ref: i.sourceRef, valid_from: i.validFrom, valid_until: i.validUntil, dates: { from: i.validFrom, until: i.validUntil }, ...o }) as unknown as Entry;

const CASES: [string, Values][] = [
  ["a product with options", fill("product", { aliases: "هودي، hoodie", sku: "B-1", many: true, rows: [{ name: "S", amount: "300", stock: "available" }, { name: "L", amount: "", stock: "unknown" }] })],
  ["a service with one price", fill("service", { amount: "75", per: "قطعة", stock: "limited", conditions: "a\nb" })],
  ["a product nobody priced", fill("product", {})],
  ["shipping", fill("shipping", { areas: "القاهرة، Giza", min: "1", max: "3", fee: "0", free: "500" })],
  ["payment", fill("payment", { methods: "كاش، فيزا" })],
  ["a refund", fill("refund", { max: "14", conditions: "unused\nreceipt", exceptions: "socks", appliesTo: "clothes" })],
  ["an offer", fill("offer", { code: "WIN", until: "2027-01-10" })],
  ["an old policy", fill("policy", { body: "text" })], ["business information", fill("business", { body: "9 to 5", also: "when?\nhours?" })], ["a price alone", fill("pricing", { amount: "5", per: "month" })],
  ["a restricted topic", fill("restricted_topic", { words: "a1، b2" })], ["a rule", fill("guideline", {})],
];
describe("the form", () => {
  it.each(CASES)("%s is accepted as it is filled in, and comes back the same", (_, v) => {
    expect(problemsIn(v)).toEqual([]);
    const kept = KnowledgeInput.parse(toInput(v, false));
    const again = valuesOf(entry(kept));
    expect(KnowledgeInput.parse(toInput(again, false))).toEqual(kept);
    expect([again.form, again.version]).toEqual([v.form, 3]);
  });
  it("an empty box says nothing: not zero, not false, not 'available'", () => {
    expect(toInput(fill("product", { currency: "USD" }), false)).toMatchObject({ data: { type: "product" } });
    expect(Object.keys((toInput(fill("product", {}), false) as { data: object }).data)).toEqual(["type"]);
    expect(valuesOf(entry(KnowledgeInput.parse({ kind: "product", title: "x", data: { available: true } }))).stock).toBe("unknown");
    expect(valuesOf(entry(KnowledgeInput.parse({ kind: "product", title: "x", data: { available: false } }))).stock).toBe("unavailable");
  });
  it("says what is wrong before anything is sent", () => {
    const why = (v: Values) => problemsIn(v).map((b) => b.why);
    expect(why(fill("refund", {}))).toEqual(["empty"]);
    expect(why(fill("shipping", { min: "5", max: "2", free: "100" }))).toEqual(["days", "fee"]);
    expect(why(fill("product", { many: true, amount: "5", rows: [{ name: "A", amount: "6", stock: "unknown" }, { name: "a", amount: "", stock: "unknown" }] }))).toEqual(["price", "twice"]);
  });
  it("a draft's mark isn't shown as a date of the owner's, and the dates inside it are", () => {
    const later = KnowledgeInput.parse({ kind: "question", title: "x", body: "y", draft: true, validFrom: "2031-03-04T00:00:00.000Z", validUntil: "2031-04-05T00:00:00.000Z" });
    const dates = datesOf({ valid_from: draftFrom(later.validFrom), valid_until: later.validUntil });
    expect(dates).toEqual({ from: "2031-03-04T00:00:00.000Z", until: "2031-04-05T00:00:00.000Z" });
    expect(valuesOf(entry(later, { state: "draft", valid_from: draftFrom(later.validFrom), dates }))).toMatchObject({ from: "2031-03-04", until: "2031-04-05" });
    expect(valuesOf(entry(KnowledgeInput.parse({ kind: "question", title: "x", body: "y" }), { state: "draft", valid_from: DRAFT_FROM, dates: datesOf({ valid_from: DRAFT_FROM, valid_until: null }) })).from).toBe("");
  });
});

describe("a file somebody picks", () => {
  const file = (name: string, bytes: Uint8Array | string, size?: number) => { const b = typeof bytes === "string" ? new TextEncoder().encode(bytes) : bytes; return { name, size: size ?? b.length, arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.length) as ArrayBuffer }; };
  it("text is read, in UTF-8, UTF-16 and the old Arabic encoding", async () => {
    expect(await readTextFile(file("سياسة.txt", "\ufeffأهلا"))).toEqual({ ok: true, text: "أهلا", title: "سياسة", old: false });
    expect(await readTextFile(file("a.md", new Uint8Array([0xff, 0xfe, 0x47, 0x06])))).toMatchObject({ ok: true, text: "ه".replace("ه", "\u0647") });
    expect(await readTextFile(file("a.txt", new Uint8Array([0xc3, 0xe5, 0xe1, 0xc7])))).toMatchObject({ ok: true, text: "أهلا", old: true });
  });
  it("anything else is refused with its reason", async () => {
    const why = async (f: ReturnType<typeof file>) => { const r = await readTextFile(f); return r.ok ? null : [r.why, r.type]; };
    expect(await why(file("a.pdf", "%PDF"))).toEqual(["type", "PDF"]);
    expect(await why(file("a", "x"))).toEqual(["type", ""]);
    expect(await why(file("word.txt", new Uint8Array([0x50, 0x4b, 3, 4, 0, 0])))).toEqual(["unreadable", "TXT"]);
    expect(await why(file("big.txt", "x", 200_001))).toEqual(["size", "TXT"]);
    expect(await why(file("long.txt", "a".repeat(50_001)))).toEqual(["size", "TXT"]);
    expect(await why(file("blank.txt", "  \n"))).toEqual(["empty", "TXT"]);
  });
});
