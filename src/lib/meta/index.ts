import type { SocialPlatform } from "@/modules/integrations/platform";
import { fetchCommentPage, fetchNewComments, fetchPageReplies, fetchUnansweredComments } from "./comments";
import { channelPosts, fetchOwnMessages, fetchUnansweredMessages, getChannelInfo, getPostText, getSenderName, hideComment, isCommentHidden, replyToComment, sendPrivateMessage } from "./graph";

/** Facebook and Instagram, both through the Graph API. */
export const meta: SocialPlatform = {
  newComments: fetchNewComments,
  commentPage: fetchCommentPage,
  unansweredComments: fetchUnansweredComments,
  ownReplies: fetchPageReplies,
  hideComment,
  isCommentHidden,
  ownMessages: fetchOwnMessages,
  unansweredMessages: fetchUnansweredMessages,
  senderName: getSenderName,
  postText: getPostText,
  posts: channelPosts,
  channelInfo: getChannelInfo,
  replyToComment,
  sendPrivateMessage,
};
