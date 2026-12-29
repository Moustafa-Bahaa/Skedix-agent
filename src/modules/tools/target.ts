import type { CommentInput } from "@/lib/ai/describe";
import type { ChannelRow, ConversationRow, MessageRow, Platform } from "@/shared/types";

/** Where an answer goes, and the message as the model sees it. Pure, apart from scope.ts, which knows the database's versions. */

const COMMENT_REPLY = { facebook: "reply_to_facebook_comment", instagram: "reply_to_instagram_comment" } as const satisfies Record<Platform, string>;

/** The one tool that answers in this place. */
export const replyToolFor = (channel: Pick<ChannelRow, "platform">, conv: Pick<ConversationRow, "kind">) =>
  conv.kind === "message" ? ("reply_to_private_message" as const) : COMMENT_REPLY[channel.platform];

/** The message as the model sees it. */
export const modelInput = ({ channel, conv, msg, history }: { channel: Pick<ChannelRow, "platform">; conv: ConversationRow; msg: MessageRow; history: { fromPage: boolean; text: string }[] }): CommentInput => ({
  platform: channel.platform,
  kind: conv.kind,
  text: msg.text,
  authorName: msg.author_name ?? conv.contact_name,
  postText: conv.post_text,
  history,
});

/** What "it" may stand for in the message: the post, and what the person said just before. */
export const aboutOf = (conv: Pick<ConversationRow, "post_text">, history: { fromPage: boolean; text: string }[]): string | null =>
  [conv.post_text, ...history.filter((t) => !t.fromPage).slice(-3).map((t) => t.text)].filter(Boolean).join("\n") || null;
