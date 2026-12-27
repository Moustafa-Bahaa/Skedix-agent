import { z } from "zod";
import { draftReply } from "@/lib/ai/comments";
import { listContactConversations, listEditedReplies, recentMessages, updateConversation } from "@/lib/db";
import { searchFaqs } from "@/lib/policy";
import { platformOf } from "@/modules/integrations";
import { AppError } from "@/shared/errors";
import { modelInput } from "../scope";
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

export const getCustomer = defineTool({
  name: "get_customer",
  description: "What this workspace knows about the person who wrote: their name, and their earlier conversations on the same account.",
  input: Nothing,
  output: z.object({
    name: z.string().nullable(),
    /** At most 50 are looked at. */
    conversations: z.number().int(),
    firstSeen: z.string().nullable(),
    lastWroteAt: z.string().nullable(),
    categories: z.record(z.string(), z.number().int()),
  }),
  permissions: ["customer:read"],
  risk: "low",
  approval: "never",
  async run({ ws, channel, conv }) {
    // Without the person's id only this conversation is surely theirs: names repeat.
    const known = conv.contact_id ? await listContactConversations(ws.id, channel.id, conv.contact_id) : [conv];
    const categories: Record<string, number> = {};
    for (const c of known) if (c.category) categories[c.category] = (categories[c.category] ?? 0) + 1;
    const wrote = known.flatMap((c) => c.last_inbound_at ?? []).sort((a, b) => Date.parse(a) - Date.parse(b));
    const seen = known.map((c) => c.created_at).sort((a, b) => Date.parse(a) - Date.parse(b));
    return {
      output: { name: conv.contact_name, conversations: known.length, firstSeen: seen[0] ?? null, lastWroteAt: wrote.at(-1) ?? null, categories },
      detail: `${known.length} conversations`,
    };
  },
});

export const searchBrandKnowledge = defineTool({
  name: "search_brand_knowledge",
  description: "Finds the owner's approved answers that fit a question, best first. An answer that was never filled in is not returned.",
  input: z.strictObject({ query: z.string().trim().min(1).max(500) }),
  output: z.object({ matches: z.array(z.object({ id: z.string(), question: z.string(), answer: z.string() })) }),
  permissions: ["knowledge:read"],
  risk: "low",
  approval: "never",
  async run({ brand }, { query }) {
    const matches = searchFaqs(brand, query);
    return { output: { matches }, detail: `${matches.length} found` };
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

export const generateReplyDraft = defineTool({
  name: "generate_reply_draft",
  description: "Writes a reply the way the owner writes, learning from the drafts they edited. Only words: nothing is saved or sent.",
  input: Nothing,
  output: z.object({ text: z.string(), model: z.string(), confidence: z.number() }),
  permissions: ["reply:draft"],
  risk: "low",
  approval: "never",
  usesModel: true,
  async run(scope, _input, signal) {
    if (!scope.classification) throw new AppError(409, "a draft needs a classification first");
    const examples = (await listEditedReplies(scope.ws.id)).map((r) => ({ draft: r.text, final: r.final_text }));
    const r = await draftReply(scope.brand, modelInput(scope), scope.classification, examples, signal);
    return {
      output: { text: r.data.reply, model: r.model, confidence: r.data.confidence },
      detail: `${r.data.reply.length} characters, ${examples.length} examples`,
      model: r.model,
      usage: r.usage,
    };
  },
});
