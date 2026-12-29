import { z } from "zod";
import { MOCK_BEHAVIOURS } from "@/lib/llm/mock";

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
  })
  .refine((f) => f.kind !== "pricing" || (f.amount !== undefined && f.currency), { path: ["amount"], message: "a price needs an amount and a currency" });
export type SimFact = z.infer<typeof SimFact>;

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
