import { z } from "zod";
import { draftReply } from "@/lib/ai/comments";
import { REPLY_KINDS } from "@/lib/ai/requests";
import { approvedAnswer } from "@/lib/brand";
import { recentMessages, updateConversation } from "@/lib/db";
import { DETAILS } from "@/modules/conversations/intents";
import { platformOf } from "@/modules/integrations";
import { asideIn, asksOfWhat, conditionLines, conditionsIn, conflictIn, gapsIn } from "@/modules/knowledge/evidence";
import { faqSource } from "@/modules/knowledge/item";
import { searchKnowledge } from "@/modules/knowledge/retrieve";
import { customerMemory } from "@/modules/memory/customer";
import { listNotes } from "@/modules/memory/notes";
import { AppError } from "@/shared/errors";
import type { DraftSource } from "@/shared/types";
import { aboutOf, modelInput } from "../scope";
import { defineTool } from "../tool";

/** Tools that look something up or prepare something. Nobody outside sees anything of it. */

const Nothing = z.strictObject({});

export const getConversation = defineTool({
  name: "get_conversation",
  description: "The conversation being worked on: where it is, its state, the post it is on, and its latest messages, oldest first.",
  input: Nothing,
  output: z.object({
    platform: z.enum(["facebook", "instagram"]),
    kind: z.enum(["comment", "message"]),
    status: z.string(),
    category: z.string().nullable(),
    postText: z.string().nullable(),
    messages: z.array(z.object({ from: z.enum(["person", "page"]), text: z.string(), at: z.string() })),
  }),
  permissions: ["conversation:read"],
  risk: "low",
  approval: "never",
  async run({ conv }) {
    const messages = (await recentMessages(conv.id, 20)).map((m) => ({ from: m.direction === "out" ? ("page" as const) : ("person" as const), text: m.text, at: m.created_at }));
    return {
      output: { platform: conv.platform, kind: conv.kind, status: conv.status, category: conv.category, postText: conv.post_text, messages },
      detail: `${messages.length} messages`,
    };
  },
});

const TurnOut = z.object({ fromPage: z.boolean(), text: z.string() });

export const getCustomer = defineTool({
  name: "get_customer",
  description: "Customer memory: the person who wrote, and their earlier conversations on the same account. For a public comment, earlier public comments only.",
  input: Nothing,
  output: z.object({
    name: z.string().nullable(),
    conversations: z.number().int(),
    firstSeen: z.string().nullable(),
    lastWroteAt: z.string().nullable(),
    categories: z.record(z.string(), z.number().int()),
    earlier: z.array(z.object({ at: z.string(), category: z.string().nullable(), turns: z.array(TurnOut) })),
  }),
  permissions: ["customer:read"],
  risk: "low",
  approval: "never",
  async run(scope) {
    const output = await customerMemory(scope);
    return { output, detail: `${output.conversations} conversations` };
  },
});

export const recallMemory = defineTool({
  name: "recall_memory",
  description: "Long-term memory: the notes the owner chose to keep about the business. Background, not facts to quote.",
  input: Nothing,
  output: z.object({ notes: z.array(z.object({ id: z.string(), text: z.string() })) }),
  permissions: ["memory:read"],
  risk: "low",
  approval: "never",
  async run({ ws }) {
    const notes = (await listNotes(ws, 20)).map(({ id, text }) => ({ id, text }));
    return { output: { notes }, detail: `${notes.length} notes` };
  },
});

export const searchBrandKnowledge = defineTool({
  name: "search_brand_knowledge",
  description: "Finds the owner's approved facts that fit a question, best first, each with its source: FAQs, products, prices, policies, documents. Outdated ones are left out.",
  input: z.strictObject({ query: z.string().trim().min(1).max(500) }),
  output: z.object({
    matches: z.array(
      z.object({
        id: z.string(), part: z.number().nullable(), kind: z.string(), title: z.string(), text: z.string(), version: z.number().nullable(), updatedAt: z.string().nullable(),
        source: z.object({ type: z.enum(["settings", "owner", "import", "document"]), ref: z.string().nullable() }),
        data: z.record(z.string(), z.unknown()).optional(), body: z.string().optional(), confirmedAt: z.string().nullish(), withheld: z.boolean().optional(),
      }),
    ),
  }),
  permissions: ["knowledge:read"],
  risk: "low",
  approval: "never",
  async run({ ws, brand, conv, history }, { query }) {
    const matches = await searchKnowledge(ws.id, brand, query, { about: aboutOf(conv, history) });
    return { output: { matches }, detail: matches.length ? `found ${matches.map((m) => `${m.kind}:${m.id.slice(0, 8)}`).join(", ")}` : "nothing found" };
  },
});

export const readPost = defineTool({
  name: "read_post",
  description: "The text of the post a comment is on, from the platform. Best effort: null when it can't be read.",
  input: Nothing,
  output: z.object({ postText: z.string().nullable() }),
  permissions: ["conversation:read"],
  risk: "low",
  approval: "never",
  async run({ channel, conv }) {
    const postText = conv.post_id ? await platformOf(channel).postText(channel, conv.post_id) : null;
    if (postText) await updateConversation(conv.id, { post_text: postText });
    return { output: { postText }, detail: postText ? "found" : "not available" };
  },
});

/** What a draft was written from (DraftSource). */
export const SourceSchema = z.strictObject({ type: z.enum(["knowledge", "guideline", "memory"]), id: z.string(), kind: z.string(), title: z.string(), version: z.number().nullable(), withheld: z.boolean().optional(), aside: z.boolean().optional() });

export const generateReplyDraft = defineTool({
  name: "generate_reply_draft",
  description: "Writes a reply the way the owner writes, from the knowledge and memory looked up so far, and says what it was written from. Only words: nothing is saved or sent.",
  input: Nothing,
  output: z.object({ text: z.string(), model: z.string(), confidence: z.number(), sources: z.array(SourceSchema), kind: z.enum(REPLY_KINDS).optional(), missing: z.array(z.enum(DETAILS)).optional() }),
  permissions: ["reply:draft"],
  risk: "low",
  approval: "never",
  usesModel: true,
  async run(scope, _input, signal) {
    if (!scope.classification) throw new AppError(409, "a draft needs a classification first");
    // Historical edits remain in the inbox, not in another conversation's model context.
    // Use explicit brand instructions and approved knowledge until curated style examples exist.
    const guidelines = scope.rules?.guidelines.slice(0, 30) ?? [];
    const { classification: cls, recalled } = scope;
    const asked = { text: scope.msg.text, about: aboutOf(scope.conv, scope.history) };
    const r = await draftReply(scope.brand, modelInput(scope), scope.classification, {
      examples: [],
      knowledge: scope.recalled.knowledge,
      guidelines,
      avoid: scope.rules?.restricted.map((t) => t.title) ?? [],
      notes: scope.recalled.notes.map((n) => n.text),
      earlier: scope.recalled.customer?.earlier ?? [],
      unclear: cls.intent ? asksOfWhat([cls.intent, ...(cls.secondaryIntents ?? [])], recalled.knowledge, asked) : null,
      unknown: cls.intent ? gapsIn([cls.intent, ...(cls.secondaryIntents ?? [])], recalled.knowledge, asked) : [],
      conditions: cls.intent ? conditionsIn([cls.intent, ...(cls.secondaryIntents ?? [])], recalled.knowledge).flatMap((c) => conditionLines(c)) : [],
      conflicting: Boolean(conflictIn(recalled.knowledge, asked)),
    }, signal);
    const aside = asideIn(r.data.reply, recalled.knowledge, asked);
    const faq = cls.category === "faq" ? scope.brand.faqs.find((f) => f.id === cls.faqId) : undefined;
    const answer = faq && approvedAnswer(faq);
    const sources: DraftSource[] = [
      ...recalled.knowledge.map(({ id, kind, title, version, withheld }) => ({ type: "knowledge" as const, id, kind, title, version, ...(withheld ? { withheld } : {}), ...(aside.has(id) ? { aside: true } : {}) })),
      // The model was given this answer to reword, whether or not the search found it too.
      ...(faq && answer && !recalled.knowledge.some((k) => k.id === faq.id) ? [faqSource(faq.id, faq.question, answer)] : []),
      ...guidelines.map(({ id, title, version }) => ({ type: "guideline" as const, id, kind: "guideline", title, version })),
      ...scope.recalled.notes.map((n) => ({ type: "memory" as const, id: n.id, kind: "note", title: "note", version: null })),
    ];
    return {
      output: { text: r.data.reply, model: r.model, confidence: r.data.confidence, sources, ...(r.data.kind ? { kind: r.data.kind } : {}), ...(r.data.missing?.length ? { missing: r.data.missing } : {}) },
      detail: `${r.data.reply.length} characters, 0 examples, ${sources.length} sources`,
      model: r.model,
      usage: r.usage,
    };
  },
});
