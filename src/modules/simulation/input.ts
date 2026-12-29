import { z } from "zod";
import { MOCK_BEHAVIOURS } from "@/lib/llm/mock";
import { KnowledgeInput } from "@/modules/knowledge/item";
import type { Snippet } from "@/modules/knowledge/rank";
import type { KnowledgeRow } from "@/shared/types";

/** What someone can try in the playground. All of it is typed there or comes from scenarios.ts; none of it is read from a workspace. */

const line = (max: number) => z.string().trim().min(1).max(max);

export const TONES = ["friendly", "formal", "playful"] as const;
export type Tone = (typeof TONES)[number];
export const BRAND_LANGUAGES = ["ar-EG", "ar", "en"] as const;
export type BrandLanguage = (typeof BRAND_LANGUAGES)[number];
export const FACT_KINDS = ["product", "pricing", "policy", "question", "restricted_topic"] as const;
export type FactKind = (typeof FACT_KINDS)[number];

export const SimFact = z
  .strictObject({
    kind: z.enum(FACT_KINDS),
    title: line(200),
    body: z.string().trim().max(1000).default(""),
    /** With "pricing". */
    amount: z.number().min(0).max(1e9).optional(),
    currency: z.string().regex(/^[A-Z]{3}$/).optional(),
    /** A product's variants or a policy's conditions, when it was brought from the knowledge base. */
    data: z.record(z.string(), z.unknown()).optional(),
  })
  .refine((f) => !f.data || ((f.kind === "product" || f.kind === "policy") && KnowledgeInput.safeParse({ kind: f.kind, title: f.title, body: f.body, data: f.data }).success), { path: ["data"], message: "doesn't fit this kind" })
  .refine((f) => f.kind !== "pricing" || (f.amount !== undefined && f.currency), { path: ["amount"], message: "a price needs an amount and a currency" });
export type SimFact = z.infer<typeof SimFact>;

/** What the Knowledge Tester found, in the playground's form. Only what fits there; the person sees it filled in before anything runs. */
export function factsFrom(found: Snippet[], rows: Pick<KnowledgeRow, "id" | "kind" | "title" | "body" | "data">[]): SimFact[] {
  return found.flatMap((f): SimFact[] => {
    const k = rows.find((r) => r.id === f.id);
    if (!k) return [{ kind: "question", title: f.title, body: f.text.slice(0, 1000) }]; // an FAQ, or a part of a document
    const d = k.data as { amount?: number; currency?: string };
    const fact = { kind: k.kind, title: k.title, body: k.body.slice(0, 1000), ...(k.kind === "pricing" ? { amount: d.amount, currency: d.currency } : k.kind === "product" || k.kind === "policy" ? { data: f.data ?? {} } : {}) };
    const ok = SimFact.safeParse(fact);
    return ok.success ? [ok.data] : [];
  });
}

export const SimTurn = z.strictObject({ from: z.enum(["person", "page"]), text: line(1000), /** The person took it back: the model must not see it. */ deleted: z.boolean().default(false) });
export type SimTurn = z.infer<typeof SimTurn>;

export const SimulationInput = z.strictObject({
  message: line(2000),
  place: z.enum(["comment", "message"]).default("message"),
  business: z.strictObject({ name: line(100), description: z.string().trim().max(1000).default(""), language: z.enum(BRAND_LANGUAGES).default("ar-EG") }),
  tone: z.enum(TONES).default("friendly"),
  history: z.array(SimTurn).max(12).default([]),
  knowledge: z.array(SimFact).max(20).default([]),
  /** How the stand-in for the model behaves. */
  behaviour: z.enum(MOCK_BEHAVIOURS).default("normal"),
});
export type SimulationInput = z.infer<typeof SimulationInput>;
