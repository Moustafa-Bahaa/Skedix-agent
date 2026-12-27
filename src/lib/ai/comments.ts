import { z } from "zod";
import { ClassificationSchema, type Classification } from "@/modules/conversations/classification";
import { approvedAnswer, type BrandProfile } from "../brand";
import { fastStructured, writeStructured } from "../llm";
import { describeComment, describeExamples, describeMaterial, type CommentInput, type DraftMaterial } from "./describe";
import { baseSystem } from "./prompts";

export type { CommentInput, DraftMaterial, StyleExample } from "./describe";

/** Fast model: classify every incoming comment. */
export async function classifyComment(brand: BrandProfile, c: CommentInput, signal?: AbortSignal) {
  return fastStructured({
    purpose: "classify",
    system: baseSystem(
      brand,
      "Your job right now: classify one public comment or private message. Do not write a reply.",
    ),
    prompt: `${describeComment(c)}\nClassify the last ${c.kind === "message" ? "message" : "comment"}.`,
    schema: ClassificationSchema,
    maxTokens: 1000,
    effort: "low",
    signal,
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
export async function draftReply(
  brand: BrandProfile,
  c: CommentInput,
  cls: Classification,
  material: DraftMaterial,
  signal?: AbortSignal,
) {
  const faq = brand.faqs.find((f) => f.id === cls.faqId);
  const answer = faq ? approvedAnswer(faq) : null;
  const guidance =
    cls.category === "praise"
      ? "Thank them briefly and warmly, one short sentence. Vary the wording; do not copy a template."
      : cls.category === "faq" && answer
        ? `Answer using this approved answer, reworded naturally for this person: <approved_answer>${answer}</approved_answer>`
        : "Answer helpfully and briefly. If the answer needs details you do not have, say the owner will follow up instead of guessing.";

  const prompt = [describeComment(c), describeExamples(material.examples), ...describeMaterial(material), `Category: ${cls.category}`, guidance, "Write the reply only."]
    .filter(Boolean)
    .join("\n");
  const system = baseSystem(
    brand,
    c.kind === "message"
      ? "Your job right now: write one reply to a private message sent to the page."
      : "Your job right now: write one reply to a public comment.",
  );

  if (cls.category === "question") {
    return writeStructured({ purpose: "draft", system, prompt, schema: ReplySchema, maxTokens: 2000, effort: "medium", signal });
  }
  return fastStructured({ purpose: "draft", system, prompt, schema: ReplySchema, maxTokens: 800, effort: "low", signal });
}
