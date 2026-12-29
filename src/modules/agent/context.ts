import { brandOf } from "@/lib/brand";
import { workspaceRules } from "@/modules/knowledge/retrieve";
import { conversationMemory, type Turn } from "@/modules/memory/conversation";
import { belongsTogether, type ToolScope } from "@/modules/tools/scope";
import { AppError } from "@/shared/errors";
import { log } from "@/shared/log";
import type { Facts } from "./state";

/** What the agent can be asked to do. A new kind of task is a new member here, with a planner in planners.ts. */
export type AgentTask = AnswerMessageTask;

/** Someone wrote (a comment or a private message): understand it, and answer it as far as the owner allows. */
export interface AnswerMessageTask extends Pick<ToolScope, "ws" | "channel" | "conv" | "msg" | "work" | "draftOnly" | "ownerActed"> {
  type: "answer_message";
  /** What was said before, when it was read together with the message. Otherwise it is looked up. */
  history?: Turn[];
}

/** Everything one run works from, as it was when the run began. */
export type RunContext = Omit<ToolScope, "classification" | "recalled">;

/** A task is only valid when all its parts belong to one workspace. */
export function assertTogether(task: AgentTask) {
  if (!belongsTogether(task)) throw new AppError(409, "the conversation, its channel and the workspace don't belong together");
}

/** Gathers what a run needs from our own database. What costs a platform call is left to a tool, if it is needed. */
export async function buildContext({ type: _, history: read, ...task }: AgentTask): Promise<RunContext> {
  const { ws, conv, msg } = task;
  const [history, rules] = await Promise.all([
    read ?? conversationMemory(conv, msg),
    // Without them the run goes on, but nothing it writes goes out by itself.
    workspaceRules(ws.id).catch((err) => (log.error("[agent] rules not read:", err), null)),
  ]);
  return { ...task, brand: brandOf(ws), history, rules };
}

/**
 * The context with what the run has learned since (its own memory, `facts`): what the tools
 * and the model work from. Knowledge and memory arrive by different tools and stay apart.
 */
export function scopeOf(ctx: RunContext, { classification, results }: Facts): ToolScope {
  const post = results.read_post;
  const postText = ctx.conv.post_text ?? (post?.ok ? post.output.postText : null);
  return {
    ...ctx,
    conv: { ...ctx.conv, post_text: postText },
    classification: classification ?? null,
    recalled: {
      knowledge: results.search_brand_knowledge?.ok ? results.search_brand_knowledge.output.matches : [],
      customer: results.get_customer?.ok ? results.get_customer.output : null,
      notes: results.recall_memory?.ok ? results.recall_memory.output.notes : [],
    },
  };
}
