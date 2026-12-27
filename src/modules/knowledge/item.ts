import { z } from "zod";
import { keywords, mentions } from "@/lib/words";
import type { KnowledgeRow } from "@/shared/types";

/**
 * What a workspace can know, and when it may still be used. Pure: no database, no network.
 * The brand description, voice and FAQs are not here: they stay in the brand profile
 * (Settings), which every prompt already starts with.
 */

const line = (max: number) => z.string().trim().min(1).max(max);
const When = z.iso.datetime({ offset: true }).nullable().default(null);
const base = {
  title: line(200),
  body: z.string().trim().max(2000).default(""),
  /** Where the owner has it from: a link, a file, a person. */
  sourceRef: line(500).nullable().default(null),
  validFrom: When,
  validUntil: When,
};

export const KnowledgeInput = z
  .discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("product"), ...base, data: z.strictObject({ url: z.url({ protocol: /^https?$/ }).max(500).optional(), available: z.boolean().optional() }).default({}) }),
    z.strictObject({ kind: z.literal("pricing"), ...base, data: z.strictObject({ amount: z.number().min(0).max(1e9), currency: z.string().regex(/^[A-Z]{3}$/), per: line(50).optional() }) }),
    z.strictObject({ kind: z.literal("policy"), ...base, body: line(2000) }),
    /** A question people ask, with its answer. For drafts; the ones that may be answered automatically are the FAQs in Settings. */
    z.strictObject({ kind: z.literal("question"), ...base, body: line(2000) }),
    /** How to answer. The title is the rule. */
    z.strictObject({ kind: z.literal("guideline"), ...base }),
    /** What the page doesn't talk about. A message with one of the words goes to the owner. */
    z.strictObject({
      kind: z.literal("restricted_topic"), ...base,
      data: z.strictObject({ words: z.array(line(100).refine((w) => mentions(w, [w]), "needs letters or digits")).min(1).max(30) }),
    }),
  ])
  .refine((i) => !i.validFrom || !i.validUntil || Date.parse(i.validFrom) < Date.parse(i.validUntil), { path: ["validUntil"], message: "must be after validFrom" });
export type KnowledgeInput = z.infer<typeof KnowledgeInput>;

export const DocumentInput = z
  .strictObject({ title: line(200), content: line(50_000), sourceRef: base.sourceRef, validFrom: When, validUntil: When })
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

/** Prices change quietly: after this long without a person confirming one, it is no longer used. */
const PRICE_GOOD_FOR_MS = 90 * 86400_000;

/** Whether it may be used now, and why not. */
export function stateOf(k: Pick<KnowledgeRow, "kind" | "valid_from" | "valid_until" | "confirmed_at">, now = Date.now()): "active" | "scheduled" | "expired" | "needs_confirming" {
  if (k.valid_until && Date.parse(k.valid_until) <= now) return "expired";
  if (k.valid_from && Date.parse(k.valid_from) > now) return "scheduled";
  return k.kind === "pricing" && now - Date.parse(k.confirmed_at) > PRICE_GOOD_FOR_MS ? "needs_confirming" : "active";
}

/** The item in words, structured part included. */
export function textOf(k: Pick<KnowledgeRow, "kind" | "title" | "body" | "data">): string {
  const d = k.data as { amount?: number; currency?: string; per?: string; url?: string; available?: boolean };
  const facts = [
    k.kind === "pricing" ? `${d.amount} ${d.currency}${d.per ? ` / ${d.per}` : ""}` : "",
    d.available === false ? "not available now" : "",
    d.url ?? "",
  ].filter(Boolean);
  return [facts.join(", "), k.body].filter(Boolean).join("\n");
}

/** The words an item is found by. */
export const termsOf = (title: string, body: string) => [...keywords(`${title}\n${body}`)].slice(0, 400);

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
