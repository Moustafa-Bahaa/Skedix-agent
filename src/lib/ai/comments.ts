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
  /** A public comment, or a private message to the page. */
  kind?: "comment" | "message";
  text: string;
  authorName?: string | null;
  postText?: string | null;
  /** Earlier messages in the same private chat, oldest first. */
  history?: { fromPage: boolean; text: string }[];
}

/** Replies the owner edited before sending: shows the model how the owner really writes. */
export interface StyleExample {
  draft: string;
  final: string;
}

function describeComment(c: CommentInput) {
  const tag = c.kind === "message" ? "private_message" : "comment";
  const history = (c.history ?? []).slice(-8);
  return [
    `<${tag} platform="${c.platform}">`,
    c.postText ? `<post_text>${c.postText.slice(0, 600)}</post_text>` : "",
    history.length
      ? `<earlier_messages>\n${history.map((h) => `<${h.fromPage ? "page" : "person"}>${h.text.slice(0, 400)}</${h.fromPage ? "page" : "person"}>`).join("\n")}\n</earlier_messages>`
      : "",
    `<author>${c.authorName ?? "unknown"}</author>`,
    `<text>${c.text}</text>`,
    `</${tag}>`,
  ]
    .filter(Boolean)
    .join("\n");
}

function describeExamples(examples: StyleExample[]) {
  if (!examples.length) return "";
  return [
    `<owner_edits>`,
    `The owner changed these drafts before sending. Write the way the final versions are written.`,
    ...examples.map((e) => `<edit><draft>${e.draft.slice(0, 300)}</draft><final>${e.final.slice(0, 300)}</final></edit>`),
    `</owner_edits>`,
  ].join("\n");
}

/** Fast model: classify every incoming comment. */
export async function classifyComment(brand: BrandProfile, c: CommentInput) {
  return fastStructured({
    system: baseSystem(
      brand,
      "Your job right now: classify one public comment or private message. Do not write a reply.",
    ),
    prompt: `${describeComment(c)}\nClassify the last ${c.kind === "message" ? "message" : "comment"}.`,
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
export async function draftReply(
  brand: BrandProfile,
  c: CommentInput,
  cls: Classification,
  examples: StyleExample[] = [],
) {
  const faq = cls.faqId ? brand.faqs.find((f) => f.id === cls.faqId) : undefined;
  const guidance =
    cls.category === "praise"
      ? "Thank them briefly and warmly, one short sentence. Vary the wording; do not copy a template."
      : cls.category === "faq" && faq
        ? `Answer using this approved answer, reworded naturally for this person: <approved_answer>${faq.answer}</approved_answer>`
        : "Answer helpfully and briefly. If the answer needs details you do not have, say the owner will follow up instead of guessing.";

  const prompt = [describeComment(c), describeExamples(examples), `Category: ${cls.category}`, guidance, "Write the reply only."]
    .filter(Boolean)
    .join("\n");
  const system = baseSystem(
    brand,
    c.kind === "message"
      ? "Your job right now: write one reply to a private message sent to the page."
      : "Your job right now: write one reply to a public comment.",
  );

  if (cls.category === "question") {
    return writeStructured({ system, prompt, schema: ReplySchema, maxTokens: 2000, effort: "medium" });
  }
  return fastStructured({ system, prompt, schema: ReplySchema, maxTokens: 800, effort: "low" });
}
