import type { PlatformError } from "@/shared/errors";
import type { ChannelRow, ChatIds, ChatPage, IncomingComment, IncomingMessage, PageReply, PostMetrics, RecoveredChat, SyncGap } from "@/shared/types";

export interface OwnReplies {
  replies: Map<string, PageReply[]>;
  /** Threads that were deleted. */
  gone: string[];
  /** Threads that were not read to their last page this time: "no reply" here is not "nobody answered". */
  unread: string[];
  /** Why, when the platform said so. */
  failure?: PlatformError;
}

/**
 * What Skedix needs from a social platform. The agent, the sync and the reports know only
 * this; how it is done (Graph API, tokens, page markers) stays inside the adapter.
 *
 * A failed call throws a PlatformError (shared/errors.ts). The adapter must say honestly
 * whether a failed send certainly posted nothing: that decides if it may be tried again.
 */
export interface SocialPlatform {
  // ---- Comments ----
  /** New comments on the channel's recent posts since a time, oldest first. What didn't fit comes back as gaps. `posts`: the ones looked at. */
  newComments(ch: ChannelRow, sinceIso: string, deadline?: number): Promise<{ comments: IncomingComment[]; gaps: SyncGap[]; posts: string[] }>;
  /** One page of a post's comments, newest first. `next` is null once everything newer than `since` was read. */
  commentPage(ch: ChannelRow, postId: string, after: string | null, since: number): Promise<{ events: IncomingComment[]; next: string | null }>;
  /** Top comments on recent posts that the account never answered. `done` is false when time ran out. */
  unansweredComments(
    ch: ChannelRow,
    o: { posts?: number; pagesPerPost?: number; deadline: number },
  ): Promise<{ comments: IncomingComment[]; postsRead: number; done: boolean }>;
  /** The account's own replies in known threads, at a bounded cost. Doesn't throw: what wasn't read is in the answer. */
  ownReplies(ch: ChannelRow, threadIds: string[]): Promise<OwnReplies>;
  /** Only lib/moderation.ts may call it. Throws unless the platform said that it is hidden. */
  hideComment(ch: ChannelRow, commentId: string): Promise<void>;
  /** Null when the platform doesn't say. */
  isCommentHidden(ch: ChannelRow, commentId: string): Promise<boolean | null>;

  // ---- Private messages ----
  /** The account's own latest messages to one person. */
  ownMessages(ch: ChannelRow, personId: string): Promise<PageReply[]>;
  /** Private messages since a time in chats where the person wrote last, oldest first. */
  unansweredMessages(ch: ChannelRow, sinceIso: string): Promise<IncomingMessage[]>;
  /** The page's chats, for modules/recovery. In no order anyone may count on. */
  chatPage(ch: ChannelRow, after: string | null, limit: number): Promise<ChatPage>;
  readChat(ch: ChannelRow, chatId: string, window: { since: string; until: string }): Promise<RecoveredChat>;
  /** The ids of a chat's messages, also of those the platform doesn't show any more. */
  chatIds(ch: ChannelRow, chatId: string, after: string | null, limit: number): Promise<ChatIds>;
  /** Best effort: null when it can't be read. */
  senderName(ch: ChannelRow, personId: string): Promise<string | null>;

  // ---- Posts ----
  /** Best effort: null when it can't be read. */
  postText(ch: ChannelRow, postId: string): Promise<string | null>;
  posts(ch: ChannelRow, sinceDays: number): Promise<PostMetrics[]>;

  // ---- The account itself ----
  /** What it is called now. Throws when the connection no longer works. */
  channelInfo(ch: ChannelRow): Promise<{ name: string | null; username: string | null }>;

  // ---- Sending. Only lib/outbound.ts may call these (tests/architecture.test.ts checks it). ----
  replyToComment(ch: ChannelRow, commentId: string, text: string): Promise<{ id: string }>;
  sendPrivateMessage(ch: ChannelRow, personId: string, text: string): Promise<{ id: string }>;
}
