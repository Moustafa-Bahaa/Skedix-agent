import type { CommentInput } from "@/lib/ai/comments";
import { brandOf, type BrandProfile } from "@/lib/brand";
import { listMessages } from "@/lib/db";
import { AppError } from "@/shared/errors";
import type { ChannelRow, ConversationRow, MessageRow, WorkspaceRow } from "@/shared/types";
import type { Facts } from "./state";

/** What the agent can be asked to do. A new kind of task is a new member here, with a planner in planners.ts. */
export type AgentTask = AnswerMessageTask;

/** Someone wrote (a comment or a private message): understand it, and answer it as far as the owner allows. */
export interface AnswerMessageTask {
  type: "answer_message";
  ws: WorkspaceRow;
  channel: ChannelRow;
  conv: ConversationRow;
  msg: MessageRow;
  /** A person asked for a draft, or this is old: nothing is sent, whatever the settings say. */
  draftOnly: boolean;
  /** Whether the owner answered or closed the conversation since the run began. */
  ownerActed: () => Promise<boolean>;
}

/** Everything one run works from. Tools take their targets from here, never from what the planner or the model says. */
export interface RunContext extends Omit<AnswerMessageTask, "type"> {
  brand: BrandProfile;
  history: { fromPage: boolean; text: string }[];
}

/** A task is only valid when all its parts belong to one workspace. */
export function assertTogether({ ws, channel, conv, msg }: AgentTask) {
  if (channel.workspace_id !== ws.id || conv.workspace_id !== ws.id || conv.channel_id !== channel.id || msg.conversation_id !== conv.id) {
    throw new AppError(409, "the conversation, its channel and the workspace don't belong together");
  }
}

/** Gathers what a run needs from our own database. What costs a platform call is left to a tool, if it is needed. */
export async function buildContext(task: AgentTask): Promise<{ ctx: RunContext; facts: Facts }> {
  const { ws, conv, msg } = task;
  const history =
    conv.kind === "message"
      ? (await listMessages(conv.id)).filter((m) => m.id !== msg.id).map((m) => ({ fromPage: m.direction === "out", text: m.text }))
      : [];
  const needsPost = conv.kind === "comment" && !conv.post_text && Boolean(conv.post_id);
  return { ctx: { ...task, brand: brandOf(ws), history }, facts: needsPost ? {} : { postText: conv.post_text } };
}

/** The message as the model sees it. */
export const modelInput = (ctx: RunContext, facts: Facts): CommentInput => ({
  platform: ctx.channel.platform,
  kind: ctx.conv.kind,
  text: ctx.msg.text,
  authorName: ctx.msg.author_name ?? ctx.conv.contact_name,
  postText: facts.postText,
  history: ctx.history,
});
