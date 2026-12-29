import { classifyComment } from "@/lib/ai/comments";
import { updateConversation } from "@/lib/db";
import type { Usage } from "@/lib/llm";
import { patchWork } from "@/lib/message-work";
import { reconcile } from "@/modules/conversations/classification";
import { modelInput, type ToolScope } from "@/modules/tools/scope";
import type { Facts, ThoughtName } from "./state";

/**
 * What the agent asks the model to understand. (Writing a draft is a tool.) The provider
 * is chosen in lib/llm; the runtime counts the calls and tokens, and stops them at the
 * limits. An answer is a fact for the planner to use, never an instruction.
 */
type Thought = (scope: ToolScope, signal: AbortSignal) => Promise<{ model: string; usage: Usage; learn: () => Promise<{ facts: Partial<Facts>; detail: string }> }>;

export const THOUGHTS: Record<ThoughtName, Thought> = {
  async classify(scope, signal) {
    const r = await classifyComment(scope.brand, modelInput(scope), signal);
    return {
      ...r,
      async learn() {
        const cls = reconcile(r.data);
        const learned = { category: cls.category, classification: cls };
        if (scope.work) await patchWork(scope.work, learned);
        else await updateConversation(scope.conv.id, learned);
        return { facts: { classification: cls }, detail: `${cls.category}${cls.intent ? ` (${cls.intent})` : ""}, ${Math.round(cls.confidence * 100)}% sure` };
      },
    };
  },
};
