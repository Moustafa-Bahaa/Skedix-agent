import { classifyComment, draftReply } from "@/lib/ai/comments";
import { updateConversation } from "@/lib/db";
import type { Usage } from "@/lib/llm";
import { modelInput, type RunContext } from "./context";
import type { Facts, ThoughtName } from "./state";

/**
 * What the agent asks the model. The provider (Gemini or Claude) is chosen in lib/llm; the
 * runtime counts the calls and tokens, and stops them at the limits. An answer is a fact
 * for the planner to use, never an instruction.
 */
type Thought = (ctx: RunContext, facts: Facts, signal: AbortSignal) => Promise<{ data: unknown; model: string; usage: Usage; learn: () => Promise<{ facts: Facts; detail: string }> }>;

export const THOUGHTS: Record<ThoughtName, Thought> = {
  async classify(ctx, facts, signal) {
    const r = await classifyComment(ctx.brand, modelInput(ctx, facts), signal);
    return {
      ...r,
      async learn() {
        await updateConversation(ctx.conv.id, { category: r.data.category, classification: r.data });
        return { facts: { classification: r.data }, detail: `${r.data.category}, ${Math.round(r.data.confidence * 100)}% sure` };
      },
    };
  },

  async draft(ctx, facts, signal) {
    if (!facts.classification) throw new Error("a draft needs a classification first");
    const r = await draftReply(ctx.brand, modelInput(ctx, facts), facts.classification, facts.examples ?? [], signal);
    return {
      ...r,
      learn: async () => ({ facts: { draft: { text: r.data.reply, model: r.model, confidence: r.data.confidence } }, detail: `${r.data.reply.length} characters` }),
    };
  },
};
