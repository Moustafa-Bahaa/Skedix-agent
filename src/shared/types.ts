/**
 * The words every module shares: workspaces, channels, conversations, messages, drafts,
 * replies on their way out, and what the platforms tell us. No behaviour.
 * The *Row types mirror the database columns (supabase/migrations).
 */

export type Platform = "facebook" | "instagram";

// ---------- Workspaces ----------

export interface WorkspaceRow {
  id: string;
  slug: string;
  name: string;
  brand: Record<string, unknown>;
  auto_reply_enabled: boolean;
  /** See modules/policy/settings.ts, which reads it. */
  policy?: Record<string, unknown>;
  telegram_chat_id: string | null;
  telegram_link_code: string | null;
  created_at: string;
}

export type Role = "owner" | "admin" | "member";

// ---------- Channels ----------

export interface ChannelRow {
  id: string;
  workspace_id: string;
  platform: Platform;
  external_id: string;
  page_id: string;
  name: string;
  username: string | null;
  access_token: string | null;
  status: "active" | "disconnected" | "error";
  error: string | null;
  /** How far new comments have been read by the sync (see sync.ts). Null until the first run. */
  synced_at?: string | null;
  /** Older stretches of comments the sync still has to read (see sync.ts). */
  sync_gaps?: SyncGap[];
  /** Goes up with every saved sync, so overlapping runs can't overwrite each other's progress. */
  sync_rev?: number;
  /** When its workspace disconnected it. */
  released_at?: string | null;
  /** Set: another workspace has the page now. This row, and the conversations on it, can only be read. */
  moved_at?: string | null;
  /** Goes up whenever the connection changes (supabase/proposals/message_lifecycle.sql, like the other `_rev` fields and `deleted_at`). */
  connection_rev?: number;
  /** After a move: private messages since then are still to be read from the platform, once (see sync.ts). */
  messages_from?: string | null;
  created_at: string;
}

/** Comments on one post, newer than `since`, that have not been read from page `after` (null: the newest) down. */
export interface SyncGap {
  post: string;
  after: string | null;
  since: string;
  /** Only this one page: something on it could not be stored. */
  one?: true;
  /** Nothing is owed yet: one of the newest posts, read up to `since`. Once it leaves that list, it is read from there one last time. */
  listed?: true;
  /** Since when the platform has refused to show the post, every time it was asked. */
  refused?: string;
}

// ---------- Conversations, messages, drafts ----------

export type ConversationStatus =
  | "new"
  | "pending_approval"
  | "needs_owner"
  | "replied"
  | "auto_replied"
  | "done"
  | "ignored"
  | "error";

export interface ConversationRow {
  id: string;
  workspace_id: string;
  channel_id: string;
  platform: Platform;
  kind: "comment" | "message";
  thread_key: string;
  contact_id: string | null;
  contact_name: string | null;
  post_id: string | null;
  post_text: string | null;
  status: ConversationStatus;
  category: string | null;
  classification: Record<string, unknown> | null;
  decision_reason: string | null;
  error: string | null;
  last_message_at: string;
  last_inbound_at: string | null;
  last_message_text: string | null;
  /** Who in the team takes care of it (migration 0012, like the three below). */
  assigned_to?: string | null;
  /** Up to when the team has read it. */
  read_at?: string | null;
  /** Both worked out by the database: something new since `read_at`, and how much it matters (2 is important). */
  unread?: boolean;
  priority?: 0 | 1 | 2;
  /** Goes up with every message that is stored, changed or erased. Private messages only. */
  context_rev?: number;
  created_at: string;
}

export interface MessageRow {
  id: string;
  conversation_id: string;
  workspace_id: string;
  direction: "in" | "out";
  sent_by: "contact" | "owner" | "agent";
  external_id: string | null;
  text: string;
  author_name: string | null;
  /** While the agent works on it (see claimMessage). Past and not cleared: the run was cut off. */
  processing_until?: string | null;
  processing_attempts?: number;
  /** The person deleted it on the platform: the row stays, without its words. */
  deleted_at?: string | null;
  /** Read back from the platform, and no webhook has brought it since (modules/recovery). */
  recovered_at?: string | null;
  created_at: string;
}

export interface DraftRow {
  id: string;
  conversation_id: string;
  message_id: string | null;
  text: string;
  final_text: string | null;
  model: string | null;
  confidence: number | null;
  status: "pending" | "sent" | "rejected" | "failed";
  /** What it was written from. Null for fixed texts and older drafts. */
  sources?: DraftSource[] | null;
  sent_external_id: string | null;
  error: string | null;
  /** The conversation's `context_rev` it was written at. */
  context_rev?: number | null;
  created_at: string;
  decided_at: string | null;
}

/** One thing a draft was written from: enough to find it again, never its text. */
export interface DraftSource {
  type: "knowledge" | "guideline" | "memory";
  id: string;
  /** faq, product, pricing, document... */
  kind: string;
  title: string;
  version: number | null;
  /** Its price and stock were too old to be told, and it was written without them. */
  withheld?: boolean;
  /** It was found as well, and the reply is about another product and says nothing of this one. */
  aside?: boolean;
}

// ---------- Agent runs (see modules/agent) ----------

/** What one agent run did. The steps never hold what people wrote. */
export interface ExecutionRow {
  id: string;
  workspace_id: string;
  conversation_id: string;
  message_id: string | null;
  task: string;
  status: string;
  stage: string;
  outcome: string | null;
  reason: string | null;
  steps: { n: number; do: "think" | "use_tool"; name: string; why: string; status: string; at: string; ms?: number; detail?: string; model?: string; tokens?: number; /** On the last one (modules/agent/decision.ts). */ decision?: Record<string, unknown> }[];
  model_calls: number;
  input_tokens: number;
  output_tokens: number;
  error: string | null;
  error_kind: string | null;
  cancel_requested: boolean;
  finished_at: string | null;
  created_at: string;
}

export interface ToolCallRow {
  id: string;
  workspace_id: string;
  conversation_id: string | null;
  agent_execution_id: string | null;
  tool: string;
  risk: "low" | "medium" | "high" | null;
  status: string;
  stage: string;
  error_code: string | null;
  error: string | null;
  detail: string | null;
  ms: number | null;
  created_at: string;
  finished_at: string | null;
}

export interface LlmCallRow {
  id: string;
  workspace_id: string;
  agent_execution_id: string | null;
  trace_id: string;
  purpose: string;
  provider: string;
  model: string;
  status: "ok" | "failed" | "refused" | "cancelled";
  error_kind: string | null;
  ms: number;
  input_tokens: number;
  output_tokens: number;
  created_at: string;
}

// ---------- Approvals (see modules/approvals) ----------

export const APPROVAL_STATUSES = ["pending", "approved", "rejected", "expired", "cancelled", "executed", "execution_failed"] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];

/** One exact action, put in front of a person. */
export interface ApprovalRow {
  id: string;
  workspace_id: string;
  conversation_id: string;
  message_id: string | null;
  draft_id: string | null;
  agent_execution_id: string | null;
  tool: string;
  input: Record<string, unknown>;
  content: string | null;
  fingerprint: string;
  reason: string;
  risk: "low" | "medium" | "high";
  risk_reasons: string[];
  permissions: string[];
  status: ApprovalStatus;
  expires_at: string;
  decided_by: string | null;
  decided_at: string | null;
  note: string | null;
  /** Who wrote it. Null: the agent. */
  created_by?: string | null;
  /** Who carried it out. Null: nobody yet, or a job after the person's own request was cut off. */
  executed_by?: string | null;
  execution_started_at: string | null;
  executed_at: string | null;
  error: string | null;
  error_code: string | null;
  /** As on the draft. */
  context_rev?: number | null;
  created_at: string;
}

// ---------- Jobs (see modules/jobs) ----------

export const JOB_STATUSES = ["queued", "running", "succeeded", "failed", "cancelled"] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

export interface JobRow {
  id: string;
  workspace_id: string;
  type: string;
  payload: Record<string, unknown>;
  priority: number;
  status: JobStatus;
  dedupe_key: string;
  once: boolean;
  concurrency_key: string | null;
  attempts: number;
  max_attempts: number;
  run_at: string;
  locked_by: string | null;
  lease_until: string | null;
  cancel_requested: boolean;
  result: unknown;
  error: string | null;
  error_kind: string | null;
  history: { n: number; at: string; outcome: string; ms?: number; error?: string }[];
  created_at: string;
  finished_at: string | null;
}

// ---------- Knowledge and memory ----------

/** Something the workspace knows, written by a person (see modules/knowledge). */
export interface KnowledgeRow {
  id: string;
  workspace_id: string;
  kind: "product" | "pricing" | "policy" | "question" | "guideline" | "restricted_topic" | "document";
  title: string;
  body: string;
  data: Record<string, unknown>;
  terms: string[];
  source_type: "owner" | "import" | "document";
  source_ref: string | null;
  /** Set on the parts of a document. */
  document_id: string | null;
  position: number | null;
  valid_from: string | null;
  valid_until: string | null;
  confirmed_at: string;
  version: number;
  created_by: string | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface DocumentRow {
  id: string;
  workspace_id: string;
  title: string;
  content: string;
  source_ref: string | null;
  valid_from: string | null;
  valid_until: string | null;
  version: number;
  created_by: string | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
}

/** A long-term note about the business (see modules/memory/notes.ts). */
export interface MemoryRow {
  id: string;
  workspace_id: string;
  text: string;
  conversation_id: string | null;
  created_by: string;
  expires_at: string | null;
  created_at: string;
}

// ---------- Replies on their way out (see lib/outbound.ts) ----------

export type ActionKind = "auto_reply" | "quick_reply" | "owner_reply";
export type ActionStatus = "sending" | "sent" | "failed" | "unknown";

export interface ActionRow {
  id: string;
  workspace_id: string;
  channel_id: string;
  conversation_id: string;
  message_id: string | null;
  draft_id: string | null;
  kind: ActionKind;
  idempotency_key: string;
  text: string;
  target_id: string;
  status: ActionStatus;
  attempts: number;
  /** Who sent it: whoever pressed the button. Null: Skedix, by itself or for an approval that was given before. */
  actor_user_id: string | null;
  /** Who wrote the words. Null: the agent, or one of the owner's fixed replies. */
  created_by?: string | null;
  approved_by?: string | null;
  resolved_by: string | null;
  external_id: string | null;
  error: string | null;
  started_at: string;
  finished_at: string | null;
  finalized_at: string | null;
  /** Set: reserved through lib/message-work.ts, which is also the only way it ends. */
  context_rev?: number | null;
  /** When it was let go to the platform. Null on a versioned one: it certainly never left. */
  dispatch_started_at?: string | null;
  created_at: string;
}

/** Something done to a comment on the platform. The row is written before the platform is asked. */
export interface CommentActionRow {
  id: string;
  workspace_id: string;
  channel_id: string;
  conversation_id: string;
  platform: Platform;
  page_external_id: string;
  comment_id: string;
  kind: "hide";
  /** 1, 2, ...: a new attempt is a new row. */
  attempt: number;
  status: "pending" | "succeeded" | "failed" | "unknown";
  actor_user_id: string | null;
  error: string | null;
  started_at: string;
  finished_at: string | null;
  finalized_at: string | null;
}

// ---------- What comes in from a platform ----------

/** Someone unsent a private message. Who and which, never what it said. */
export interface MessageDeletion {
  type: "message_deleted";
  platform: Platform;
  accountId: string;
  contactId: string;
  messageId: string;
  direction: "in" | "out";
  occurredAt: string;
}
export type DeletionRead =
  | { kind: "not_deletion" }
  | { kind: "invalid"; reason: "flag" | "identity" | "direction" | "time" }
  | { kind: "deletion"; event: MessageDeletion };

export interface IncomingComment {
  type: "comment";
  platform: Platform;
  accountId: string; // the Page id or Instagram account id that received it
  externalId: string; // comment id
  postId: string;
  parentId: string | null; // the top comment this one answers, if any
  authorId: string | null;
  authorName: string | null;
  text: string;
  createdAt: string;
  /**
   * Replies the account itself already wrote in this thread after this comment
   * (from the Meta apps or a Business Suite automation). Filled by the sync only.
   */
  pageReplies?: PageReply[];
  /** What the platform sent, kept with the event for tracing. */
  raw?: unknown;
}

export interface PageReply {
  id: string;
  text: string;
  createdAt: string;
}

export interface IncomingMessage {
  type: "message";
  platform: Platform;
  accountId: string;
  /** The other person (sender of an inbound message, recipient of an echo). */
  contactId: string;
  messageId: string;
  text: string;
  /** True when the Page itself sent it (from Skedix, or from the Meta apps). */
  fromPage: boolean;
  createdAt: string;
  raw?: unknown;
}

/** What an adapter reads. modules/events/event.ts turns it into the one normalized shape. */
export type IncomingEvent = IncomingComment | IncomingMessage;

/** Something that should have been an event, but can't be read as one. */
export interface InvalidEvent {
  platform: Platform;
  accountId: string;
  type: "comment" | "message";
  externalId: string | null;
  reason: string;
  raw: unknown;
}

/** A row of the event log (see modules/events/engine.ts for what each status means). */
export interface EventRow {
  id: string;
  workspace_id: string;
  channel_id: string;
  platform: Platform;
  type: "comment" | "message";
  external_id: string | null;
  source: "webhook" | "sync" | "import";
  status: "received" | "processing" | "processed" | "failed" | "rejected";
  result: string | null;
  /** The NormalizedEvent, as stored. */
  event: unknown;
  raw: unknown;
  conversation_id: string | null;
  message_id: string | null;
  attempts: number;
  claimed_until: string | null;
  next_attempt_at: string;
  error: string | null;
  error_kind: string | null;
  retryable: boolean;
  occurred_at: string | null;
  processed_at: string | null;
  created_at: string;
}

export interface PostMetrics {
  id: string;
  platform: Platform;
  text: string;
  createdAt: string;
  likes: number;
  comments: number;
  shares: number | null;
  permalink: string | null;
}

// ---------- Reports ----------

export interface ReportRow {
  id: string;
  period_start: string;
  period_end: string;
  report: {
    headline: string;
    bestPost: { id: string; why: string } | null;
    worstPost: { id: string; why: string } | null;
    patterns: string[];
    nextWeek: string[];
  };
  /** `posts`: the platforms' numbers when it was written. */
  data: { commentStats: Record<string, unknown>; postCount: number; posts?: PostMetrics[] };
  created_at: string;
}

// ---------- Reading private messages back (see modules/recovery) ----------

/** One chat in the platform's list. Null: the platform didn't say, or not clearly. */
export interface ListedChat {
  id: string;
  contactId: string | null;
  /** When its last message was added, in seconds. */
  updated: number | null;
}
export interface ChatPage {
  chats: ListedChat[];
  /** Where the next page starts. */
  next: string | null;
  /** No `next`, but the answer doesn't show that this was the last page. */
  unclear: boolean;
}
export interface RecoveredMessage {
  id: string;
  direction: "in" | "out";
  text: string;
  at: string;
}
/** What the platform shows of one chat: about its last 20 messages. */
export interface RecoveredChat {
  contactId: string | null;
  name: string | null;
  /** The ones within the window, oldest first. */
  messages: RecoveredMessage[];
  /** Ids of everything it showed, whatever the time. */
  shown: string[];
  /** Of the window, but they could not be read as a message. */
  unusable: number;
  /** It also shows messages from after the window. */
  newer: boolean;
  visibleFrom: string | null;
  /** The chat may hold more messages of the window than were shown. */
  mayHideMore: boolean;
}
export interface ChatIds {
  ids: { id: string; at: string }[];
  next: string | null;
  unclear: boolean;
}
