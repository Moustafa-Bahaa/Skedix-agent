import { z } from "zod";
import type { BrandProfile } from "../brand";
import { fastStructured, writeStructured } from "../llm";
import { baseSystem } from "./prompts";

export const COMMENT_CATEGORIES = [
  "praise",
  "faq",
  "question",
  "complaint",
  "job_request",
  "spam",
  "other",
] as const;

export type CommentCategory = (typeof COMMENT_CATEGORIES)[number];

export const ClassificationSchema = z.object({
  category: z.enum(COMMENT_CATEGORIES).describe(
    "praise=thanks/compliments; faq=matches one of the brand FAQs; question=technical or other question not covered by FAQs; complaint=negative experience; job_request=wants to hire/collaborate/sell a service; spam=ads, scams, bots, links; other=anything else",
  ),
  faqId: z.string().nullable().describe("The FAQ id when category is faq, otherwise null"),
  mentionsMoneyOrPromise: z
    .boolean()
    .describe("True if the comment asks about prices, payment, deadlines, guarantees or anything that needs a commitment"),
  isHostile: z.boolean(),
  confidence: z.number().min(0).max(1),
  reason: z.string().describe("Short reason, max 15 words"),
});

export type Classification = z.infer<typeof ClassificationSchema>;

export interface CommentInput {
  platform: "facebook" | "instagram";
  text: string;
  authorName?: string | null;
  postText?: string | null;
}

function describeComment(c: CommentInput) {
  return [
    `<comment platform="${c.platform}">`,
    c.postText ? `<post_text>${c.postText.slice(0, 600)}</post_text>` : "",
    `<author>${c.authorName ?? "unknown"}</author>`,
    `<text>${c.text}</text>`,
    `</comment>`,
  ]
    .filter(Boolean)
    .join("\n");
}

/** Fast model: classify every incoming comment. */
export async function classifyComment(brand: BrandProfile, c: CommentInput) {
  return fastStructured({
    system: baseSystem(
      brand,
      "Your job right now: classify one public comment. Do not write a reply.",
    ),
    prompt: `${describeComment(c)}\nClassify this comment.`,
    schema: ClassificationSchema,
    maxTokens: 1000,
    effort: "low",
  });
}

export const ReplySchema = z.object({
  reply: z.string().describe("The reply text, ready to post"),
  confidence: z.number().min(0).max(1).describe("How sure you are this reply is correct and on-brand"),
});

/**
 * Draft a reply. Praise and FAQ replies use the fast model; technical
 * questions use the writer model because accuracy matters more there.
 */
export async function draftReply(brand: BrandProfile, c: CommentInput, cls: Classification) {
  const faq = cls.faqId ? brand.faqs.find((f) => f.id === cls.faqId) : undefined;
  const guidance =
    cls.category === "praise"
      ? "Thank them briefly and warmly, one short sentence. Vary the wording; do not copy a template."
      : cls.category === "faq" && faq
        ? `Answer using this approved answer, reworded naturally for this person: <approved_answer>${faq.answer}</approved_answer>`
        : "Answer helpfully and briefly. If the answer needs details you do not have, say the owner will follow up instead of guessing.";

  const prompt = `${describeComment(c)}\nCategory: ${cls.category}\n${guidance}\nWrite the reply only.`;
  const system = baseSystem(brand, "Your job right now: write one reply to a public comment.");

  if (cls.category === "question") {
    return writeStructured({ system, prompt, schema: ReplySchema, maxTokens: 2000, effort: "medium" });
  }
  return fastStructured({ system, prompt, schema: ReplySchema, maxTokens: 800, effort: "low" });
}
