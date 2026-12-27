import type { z } from "zod";
import { ToolRegistry } from "../registry";
import type { ToolResult } from "../tool";
import { escalate, markHandled, notifyOwner, requestApproval } from "./inbox";
import { hideComment } from "./moderation";
import { generateReplyDraft, getConversation, getCustomer, readPost, recallMemory, searchBrandKnowledge } from "./reading";
import { replyToFacebookComment, replyToInstagramComment, replyToPrivateMessage } from "./replies";

/** Every tool there is. A new one is written next to these and added here; nothing else changes. */
const CATALOG = [
  getConversation,
  getCustomer,
  searchBrandKnowledge,
  recallMemory,
  readPost,
  generateReplyDraft,
  replyToFacebookComment,
  replyToInstagramComment,
  replyToPrivateMessage,
  hideComment,
  requestApproval,
  notifyOwner,
  markHandled,
  escalate,
] as const;

export const tools = new ToolRegistry(CATALOG);

type Entry<N> = Extract<(typeof CATALOG)[number], { name: N }>;
export type ToolName = (typeof CATALOG)[number]["name"];
export type InputOf<N extends ToolName> = z.input<Entry<N>["input"]>;
export type ResultOf<N extends ToolName> = ToolResult<z.output<Entry<N>["input"]>, z.output<Entry<N>["output"]>>;
