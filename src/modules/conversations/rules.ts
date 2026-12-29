import { common } from "@/i18n/text/common";
import type { ConversationRow, ConversationStatus } from "@/shared/types";

/**
 * What the states of a conversation mean. Pure rules: no database, no network, safe to
 * import anywhere (the inbox screens included).
 */

/**
 * Every fixed value of conversations.decision_reason that code reads back. They are stored
 * in the database, so changing one needs a migration of the rows that hold it.
 */
export const REASON = {
  /** Waits in the queue: old comments imported in bulk, or work that was cut off. */
  backlog: "backlog",
  /** Prefix of a queued comment a run is answering right now; the claim time follows it. */
  working: "auto: working since ",
  /** Waits for a Business Suite automation to answer it. */
  waitingAutomation: "auto: waiting for business suite",
  noWords: "auto: no words to answer",
  otherAutomation: "auto: handled by another automation",
  quickReply: "auto: quick reply",
  autoReply: "auto: reply sent",
  answeredOnPlatform: "answered on the platform",
  deletedOnPlatform: "comment deleted on the platform",
  /** Came in while observe mode was on: it stays with the owner, also after the mode changes. */
  observed: "observe: waiting for a person",
  interrupted: "processing was interrupted several times",
  /** The last reply may or may not have been posted (see lib/outbound.ts). */
  sendUnknown: "send: outcome unknown",
  notPosted: "owner: the reply was not posted",
  replyRejected: "owner: rejected the suggested reply",
  doneByOwner: "handled by owner",
  spamByOwner: "spam by owner",
  hiddenByOwner: "hidden as spam by owner",
  /** Written by the database (migration 0014) when the page goes to another workspace. */
  pageMoved: "the page moved to another workspace",
  /** Prefix: the agent hit one of its limits; which one follows. */
  agentStopped: "agent: stopped, ",
  agentCancelled: "agent: cancelled",
  /** Written by the database when a message is erased (supabase/proposals/message_lifecycle.sql). */
  messageDeleted: "message deleted; review conversation",
  /** Written by the database when recovery stored something that needs an answer (supabase/proposals/message_recovery.sql). */
  messageRecovered: "message recovered; review conversation",
  /** Written by the database when an older message arrives after a draft was written (message_lifecycle_work.sql). */
  olderMessage: "an older message arrived; review conversation",
  /** Written when versions were switched on: a draft from before private messages had versions. */
  draftTooOld: "drafted before message versions; ask for a new draft",
} as const;

/** After this many runs were cut off in a row, a message goes to the owner instead of another try. */
export const MAX_INTERRUPTED = 3;

export const WAITING: ConversationStatus[] = ["pending_approval", "needs_owner", "error"];

/** A message, or a comment nobody decided on, still "new" after this long was cut off: it needs attention. */
export const STUCK_MS = 10 * 60_000;

export function isStuck(c: Pick<ConversationRow, "status" | "kind" | "decision_reason" | "last_inbound_at">, now = Date.now()): boolean {
  return c.status === "new" && (c.kind === "message" || !c.decision_reason) && Boolean(c.last_inbound_at) && now - Date.parse(c.last_inbound_at!) > STUCK_MS;
}

/** The inbox's top-level split, by who has the conversation now. */
export const BUCKETS = {
  wait: WAITING, // waiting for the owner
  auto: ["new"] as ConversationStatus[], // Skedix or a Meta automation is on it
  answered: ["replied", "auto_replied"] as ConversationStatus[],
  closed: ["done", "ignored"] as ConversationStatus[],
};
export type Bucket = keyof typeof BUCKETS | "all";

const CLOSED_BY_OWNER: string[] = [REASON.doneByOwner, REASON.spamByOwner, REASON.hiddenByOwner, REASON.pageMoved];

/** The owner answered it (here or on the platform) or closed it: the agent gives way. */
export const settledByOwner = (c: Pick<ConversationRow, "status" | "decision_reason">) =>
  c.status === "replied" || CLOSED_BY_OWNER.includes(c.decision_reason ?? "");

/** Reasons that say what the owner, the queue or the platform did. Only the code behind each may write them. */
const RESERVED: string[] = [...CLOSED_BY_OWNER, REASON.backlog, REASON.waitingAutomation, REASON.observed, REASON.answeredOnPlatform, REASON.sendUnknown, REASON.notPosted, REASON.replyRejected, REASON.messageDeleted, REASON.draftTooOld, REASON.messageRecovered, REASON.olderMessage];
export const isReservedReason = (reason: string) => RESERVED.includes(reason) || reason.startsWith(REASON.working);

/** Meta lets a page answer a private message normally only within 24 hours of the person's last message. */
export function canReplyPrivately(lastInboundAt: string | null, now = Date.now()): boolean {
  return Boolean(lastInboundAt) && now - new Date(lastInboundAt as string).getTime() < 86400_000;
}

/** "{name}" becomes the person's name (or nothing), so repeated replies differ. */
export function personalizeReply(text: string, name: string | null) {
  return text.replace(/\{name\}/g, name ?? "").replace(/[ \t]{2,}/g, " ").replace(/\s+([،,.!؟?])/g, "$1").trim();
}

export const pick = <T>(xs: T[]) => xs[Math.floor(Math.random() * xs.length)];

export const COMMENT_CATEGORIES = ["praise", "faq", "question", "complaint", "job_request", "spam", "other"] as const;
export type CommentCategory = (typeof COMMENT_CATEGORIES)[number];

/** In Arabic, for what we send the owner outside the app. Screens take theirs from i18n/text/common.ts. */
export const CATEGORY_LABEL = common.ar.category;
