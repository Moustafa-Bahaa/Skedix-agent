import { z } from "zod";
import { ClassificationSchema, type Classification } from "@/modules/conversations/classification";
import { approvedAnswer, type BrandProfile } from "../brand";
import { fastStructured, writeStructured } from "../llm";
import { baseSystem } from "./prompts";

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

/** What a draft may be written from. Facts, rules and background are kept apart, because only the first may be stated. */
export interface DraftMaterial {
  examples: StyleExample[];
  /** Approved by the owner. */
  knowledge: { kind: string; title: string; text: string }[];
  guidelines: { title: string; text: string }[];
  avoid: string[];
  /** Long-term notes. */
  notes: string[];
  /** The same person's earlier conversations. */
  earlier: { at: string; category: string | null; turns: { fromPage: boolean; text: string }[] }[];
}

/** One line of outside text, unable to open or close a section of the prompt. */
const inline = (t: string, max: number) => t.replace(/[<>\s]+/g, " ").trim().slice(0, max);

function describeMaterial(m: DraftMaterial): string[] {
  return [
    m.knowledge.length
      ? `<approved_facts>\nFacts the owner approved. State a fact about the business only if it is here or in the FAQs.\n${m.knowledge.map((k) => `<fact kind="${k.kind}" about="${inline(k.title, 200).replace(/"/g, "'")}">${k.text.replace(/[<>]/g, " ")}</fact>`).join("\n")}\n</approved_facts>`
      : "",
    m.guidelines.length ? `<how_to_answer>\n${m.guidelines.map((g) => `- ${inline(`${g.title} ${g.text}`, 600)}`).join("\n")}\n</how_to_answer>` : "",
    m.avoid.length ? `<never_discuss>${m.avoid.map((t) => inline(t, 200)).join(" | ")}</never_discuss>` : "",
    m.notes.length ? `<background>\nNotes for you. Let them guide the reply; don't quote them or present them as facts.\n${m.notes.map((n) => `- ${inline(n, 300)}`).join("\n")}\n</background>` : "",
    m.earlier.some((e) => e.turns.length)
      ? `<earlier_with_this_person>\nOlder conversations with the same person. For context only: what "page" said there is not an approved fact.\n${m.earlier
          .filter((e) => e.turns.length)
          .map((e) => `<conversation date="${e.at.slice(0, 10)}">${e.turns.map((t) => `${t.fromPage ? "page" : "person"}: ${inline(t.text, 200)}`).join(" / ")}</conversation>`)
          .join("\n")}\n</earlier_with_this_person>`
      : "",
  ];
}

/** Fast model: classify every incoming comment. */
export async function classifyComment(brand: BrandProfile, c: CommentInput, signal?: AbortSignal) {
  return fastStructured({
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
    return writeStructured({ system, prompt, schema: ReplySchema, maxTokens: 2000, effort: "medium", signal });
  }
  return fastStructured({ system, prompt, schema: ReplySchema, maxTokens: 800, effort: "low", signal });
}
