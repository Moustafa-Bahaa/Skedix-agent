import type { CommentInput } from "@/lib/ai/comments";
import type { BrandProfile } from "@/lib/brand";
import { readFrom, type MessageWork } from "@/lib/message-work";
import type { Classification } from "@/modules/conversations/classification";
import type { WorkspaceRules } from "@/modules/knowledge/item";
import type { Snippet } from "@/modules/knowledge/retrieve";
import type { Turn } from "@/modules/memory/conversation";
import type { CustomerMemory } from "@/modules/memory/customer";
import type { ChannelRow, ConversationRow, MessageRow, Platform, WorkspaceRow } from "@/shared/types";

/**
 * What a tool call is about. Our own code fills it with rows it loaded; a tool takes its
 * target from here and nowhere else, so no input can point it at another conversation.
 */
export interface ToolScope {
  ws: WorkspaceRow;
  channel: ChannelRow;
  conv: ConversationRow;
  /** The message being worked on. */
  msg: MessageRow;
  /** Private chats: what this was read from (lib/message-work.ts). Whatever is saved or sent must still fit it. */
  work?: MessageWork;
  brand: BrandProfile;
  /** Conversation memory: earlier messages of this chat or comment thread, oldest first. */
  history: Turn[];
  /** The workspace's rules. Null: they could not be read, so nothing may go out by itself. */
  rules: WorkspaceRules | null;
  /** What was looked up for this answer so far. Knowledge is fact; the other two are background. */
  recalled: { knowledge: Snippet[]; customer: CustomerMemory | null; notes: { id: string; text: string }[] };
  /** What the message is, once that is known. */
  classification: Classification | null;
  /** A person asked for a draft, or this is old: nothing is sent, whatever the settings say. */
  draftOnly: boolean;
  /** Set by the tool engine, after it has used the approval up. Anything a caller puts here is ignored. */
  approval?: { id: string; by: string | null; draftId: string | null; author: string | null; executor: string | null } | null;
  /** The agent run this is part of. Set by the tool engine. */
  runId?: string | null;
  /** Whether the owner answered or closed the conversation since the work began. */
  ownerActed: () => Promise<boolean>;
}

/** A scope is only good when all its parts belong to one workspace, and its work was read from them. */
export const belongsTogether = ({ ws, channel, conv, msg, work }: Pick<ToolScope, "ws" | "channel" | "conv" | "msg" | "work">) =>
  channel.workspace_id === ws.id && conv.workspace_id === ws.id && msg.workspace_id === ws.id && conv.channel_id === channel.id && msg.conversation_id === conv.id &&
  (!work || readFrom(work, { ws, channel, conv, msg }));

const COMMENT_REPLY = { facebook: "reply_to_facebook_comment", instagram: "reply_to_instagram_comment" } as const satisfies Record<Platform, string>;

/** The one tool that answers in this place. */
export const replyToolFor = (channel: Pick<ChannelRow, "platform">, conv: Pick<ConversationRow, "kind">) =>
  conv.kind === "message" ? ("reply_to_private_message" as const) : COMMENT_REPLY[channel.platform];

/** The message as the model sees it. */
export const modelInput = ({ channel, conv, msg, history }: ToolScope): CommentInput => ({
  platform: channel.platform,
  kind: conv.kind,
  text: msg.text,
  authorName: msg.author_name ?? conv.contact_name,
  postText: conv.post_text,
  history,
});
