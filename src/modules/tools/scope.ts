import type { CommentInput } from "@/lib/ai/comments";
import type { BrandProfile } from "@/lib/brand";
import type { Classification } from "@/modules/conversations/classification";
import type { ChannelRow, ConversationRow, MessageRow, WorkspaceRow } from "@/shared/types";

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
  brand: BrandProfile;
  /** Earlier messages of a private chat, oldest first. */
  history: { fromPage: boolean; text: string }[];
  /** What the message is, once that is known. */
  classification: Classification | null;
  /** A person asked for a draft, or this is old: nothing is sent, whatever the settings say. */
  draftOnly: boolean;
  /** Whether the owner answered or closed the conversation since the work began. */
  ownerActed: () => Promise<boolean>;
}

/** A scope is only good when all its parts belong to one workspace. */
export const belongsTogether = ({ ws, channel, conv, msg }: Pick<ToolScope, "ws" | "channel" | "conv" | "msg">) =>
  channel.workspace_id === ws.id && conv.workspace_id === ws.id && msg.workspace_id === ws.id && conv.channel_id === channel.id && msg.conversation_id === conv.id;

/** The message as the model sees it. */
export const modelInput = ({ channel, conv, msg, history }: ToolScope): CommentInput => ({
  platform: channel.platform,
  kind: conv.kind,
  text: msg.text,
  authorName: msg.author_name ?? conv.contact_name,
  postText: conv.post_text,
  history,
});
