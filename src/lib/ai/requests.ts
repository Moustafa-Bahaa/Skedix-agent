import { z } from "zod";
import { ClassificationSchema, type Classification } from "@/modules/conversations/classification";
import { DETAILS } from "@/modules/conversations/intents";
import { detectLanguage, replyLanguage } from "@/modules/conversations/language";
import { approvedAnswer, type BrandProfile } from "../brand";
import type { StructuredArgs } from "../llm/types";
import { describeComment, describeExamples, describeMaterial, type CommentInput, type DraftMaterial } from "./describe";
import { baseSystem } from "./prompts";

/**
 * What the model is asked, word for word, without asking it. comments.ts sends these through lib/llm; the
 * playground (modules/simulation) gives the very same requests to a stand-in.
 */

type Asked<S extends z.ZodType> = StructuredArgs<S>;

export function classifyRequest(brand: BrandProfile, c: CommentInput): Asked<typeof ClassificationSchema> {
  return {
    purpose: "classify",
    system: baseSystem(
      brand,
      "Your job right now: classify one public comment or private message. Do not write a reply.",
    ),
    prompt: `${describeComment(c)}\nClassify the last ${c.kind === "message" ? "message" : "comment"}. Read it together with what was said before it.`,
    schema: ClassificationSchema,
    maxTokens: 1000,
    effort: "low",
  };
}

/** answer: the approved facts cover it. clarify: asks the person for a detail. handoff: only the owner can say. */
export const REPLY_KINDS = ["answer", "clarify", "handoff"] as const;
export type ReplyKind = (typeof REPLY_KINDS)[number];

export const ReplySchema = z.object({
  reply: z.string().describe("The reply text, ready to post"),
  confidence: z.number().min(0).max(1).describe("How sure you are this reply is correct and on-brand"),
  kind: z.enum(REPLY_KINDS).optional().describe("answer=the approved facts cover it, or it needs no fact; clarify=the reply asks the person for a detail; handoff=it needs a fact or a decision only the owner has"),
  missing: z.array(z.enum(DETAILS)).max(4).optional().describe("With clarify: the details the reply asks for"),
});

/**
 * Praise and FAQ replies use the fast model; technical questions use the writer model because
 * accuracy matters more there.
 */
export function draftRequest(brand: BrandProfile, c: CommentInput, cls: Classification, material: DraftMaterial): { how: "write" | "fast"; args: Asked<typeof ReplySchema> } {
  const faq = brand.faqs.find((f) => f.id === cls.faqId);
  const answer = faq ? approvedAnswer(faq) : null;
  const guidance =
    cls.category === "praise"
      ? "Thank them briefly and warmly, one short sentence. Vary the wording; do not copy a template."
      : cls.category === "faq" && answer
        ? `Answer using this approved answer, reworded naturally for this person: <approved_answer>${answer}</approved_answer>`
        : "Answer helpfully and briefly. If a detail only this person has is missing, ask for it, one question at most. If the answer needs a fact you were not given, say the owner will follow up instead of guessing.";
  const language = replyLanguage(detectLanguage(c.text), brand.language);

  const prompt = [
    describeComment(c), describeExamples(material.examples), ...describeMaterial(material), `Category: ${cls.category}`,
    cls.intent ? `They want: ${[cls.intent, ...(cls.secondaryIntents ?? [])].join(", ")}` : "",
    cls.missing?.length ? `Not said yet: ${cls.missing.join(", ")}` : "",
    `Reply in: ${language.name}`,
    guidance, "Write the reply only.",
  ]
    .filter(Boolean)
    .join("\n");
  const system = baseSystem(
    brand,
    c.kind === "message"
      ? "Your job right now: write one reply to a private message sent to the page."
      : "Your job right now: write one reply to a public comment.",
  );
  const args = { purpose: "draft" as const, system, prompt, schema: ReplySchema };
  return cls.category === "question"
    ? { how: "write", args: { ...args, maxTokens: 2000, effort: "medium" } }
    : { how: "fast", args: { ...args, maxTokens: 800, effort: "low" } };
}
