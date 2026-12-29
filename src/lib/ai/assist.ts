import { z } from "zod";
import type { BrandProfile } from "../brand";
import { fastStructured } from "../llm";
import { describeComment, describeMaterial, type CommentInput, type DraftMaterial } from "./describe";
import { baseSystem } from "./prompts";

export const AssistSchema = z.object({
  summary: z.string().describe("What happened in this conversation, in one or two short sentences, in the brand's language"),
  wants: z.string().describe("What the person wants right now, in one short sentence, in the brand's language"),
  replies: z.array(z.object({ label: z.string().describe("How this reply differs, 2-4 words"), text: z.string().describe("The reply, ready to post") })).max(3),
});
export type Assist = z.infer<typeof AssistSchema>;

/** For the person answering: a summary, and a few different replies to choose from. Nothing of it is sent by itself. */
export function assistConversation(brand: BrandProfile, c: CommentInput, material: Omit<DraftMaterial, "examples">, signal?: AbortSignal) {
  return fastStructured({
    purpose: "assist",
    system: baseSystem(brand, "Your job right now: help the page owner answer one conversation. The owner reads this; the person does not."),
    prompt: [
      describeComment(c),
      ...describeMaterial({ ...material, examples: [] }),
      "Summarize the conversation, say what the person wants, and write 2 replies that differ in approach (for example: shorter, or asking for a detail).",
      "If the answer needs a fact that is not given, the reply must ask or say the owner will follow up. Never guess.",
    ].filter(Boolean).join("\n"),
    schema: AssistSchema,
    maxTokens: 1500,
    effort: "low",
    signal,
  });
}
