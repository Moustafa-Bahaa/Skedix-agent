import { z } from "zod";
import { COMMENT_CATEGORIES } from "./rules";

export const SENTIMENTS = ["positive", "neutral", "negative"] as const;
export type Sentiment = (typeof SENTIMENTS)[number];

/** What the model says about one comment or message. The policy (lib/policy.ts) decides what happens with it. */
export const ClassificationSchema = z.object({
  category: z.enum(COMMENT_CATEGORIES).describe(
    "praise=thanks/compliments; faq=matches one of the brand FAQs; question=technical or other question not covered by FAQs; complaint=negative experience; job_request=wants to hire/collaborate/sell a service; spam=ads, scams, bots, links; other=anything else",
  ),
  faqId: z.string().nullable().describe("The FAQ id when category is faq, otherwise null"),
  mentionsMoneyOrPromise: z
    .boolean()
    .describe("True if the comment asks about prices, payment, deadlines, guarantees or anything that needs a commitment"),
  isHostile: z.boolean(),
  /** How the person sounds. For people to see; nothing is decided by it. Missing on what was classified before it was added. */
  sentiment: z.enum(SENTIMENTS).optional().describe("How the person sounds: positive, neutral or negative"),
  confidence: z.number().min(0).max(1),
  reason: z.string().describe("Short reason, max 15 words"),
});

export type Classification = z.infer<typeof ClassificationSchema>;
