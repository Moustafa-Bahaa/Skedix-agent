import { messageLifecycleConfig } from "@/config";
import { ConflictError, DatabaseError, PageNotLiveError } from "@/shared/errors";
import { storable } from "@/shared/text";
import type { ActionKind, ActionRow, ApprovalRow, ChannelRow, ConversationRow, DraftRow, DraftSource, MessageRow } from "@/shared/types";
import { check, db } from "./db";

/**
 * Work on a private message, tied to what was read when it began.
 *
 * People delete messages, write again, and get answered elsewhere while we think. So a run (or a
 * person's click) first captures the message, the chat and their revisions in one go. Everything that
 * follows from it names that capture, and the database refuses what no longer fits: a draft, a request,
 * a status, a reply. The functions are in supabase/proposals/message_lifecycle_work.sql.
 *
 * Only while MESSAGE_LIFECYCLE is on. Comments never come through here.
 */

/** Whether this conversation is worked on through this file. If so, there is no other way. */
export const versioned = (conv: Pick<ConversationRow, "kind">) => conv.kind === "message" && messageLifecycleConfig().on;

export interface MessageWork {
  workspaceId: string;
  channelId: string;
  conversationId: string;
  messageId: string;
  /** Revisions, as decimal strings: they are the database's, and are only ever handed back. */
  connection: string;
  context: string;
  /** A person asked for it: a chat that was answered or closed is fine. Nothing goes out by itself on such work. */
  follow: boolean;
}

export type WorkState =
  | "ready"
  | "connection" // the page was disconnected, moved, or connected again
  | "missing"
  | "deleted"
  | "pending_deletion" // a message of this chat is about to be erased
  | "newer_message"
  | "ambiguous" // two messages at the same moment: which one is last can't be told
  | "answered"
  | "closed"
  | "changed";

/** The conversation is no longer the one this was about. Nothing was saved or sent. */
export class StaleWorkError extends ConflictError {
  constructor(readonly state: WorkState) {
    const gone = state === "deleted" || state === "pending_deletion";
    super(
      gone ? "العميل مسح الرسالة دي، فالرد عليها اتوقف. راجع المحادثة." : "المحادثة اتغيرت من وقت ما فتحتها. حدّث الصفحة وراجعها قبل ما ترد.",
      gone ? "message_deleted" : "conversation_changed",
    );
  }
}

export interface Captured {
  work: MessageWork;
  /** The message, with its words as they are now. */
  msg: MessageRow;
  /** What was said before in this chat, oldest first, without the message itself. */
  history: { fromPage: boolean; text: string }[];
}

/** Whether this work was read from exactly these rows. The channel's revision goes with its token, so it must be the same row too. */
export const readFrom = (w: MessageWork, p: { ws?: { id: string }; channel?: Pick<ChannelRow, "id" | "connection_rev">; conv: { id: string }; msg: { id: string } | null }) =>
  w.conversationId === p.conv.id && w.messageId === p.msg?.id && (!p.ws || w.workspaceId === p.ws.id) && (!p.channel || (w.channelId === p.channel.id && w.connection === String(p.channel.connection_rev)));

/** Work is never carried over to another workspace, page, chat or message. That would be a mistake in our own code. */
export function assertReadFrom(w: MessageWork, p: Parameters<typeof readFrom>[1]) {
  if (!readFrom(w, p)) throw new Error("this work was read from another place");
}

const at = (w: MessageWork) => ({ p_workspace: w.workspaceId, p_channel: w.channelId, p_conversation: w.conversationId, p_message: w.messageId, p_connection: w.connection, p_context: w.context, p_follow: w.follow });

/** `channel` must be the row whose token will be used: its revision is what later steps are checked against. */
export async function captureWork(channel: ChannelRow, conv: Pick<ConversationRow, "id">, msg: MessageRow, o: { follow?: boolean; limit?: number } = {}): Promise<Captured | { state: Exclude<WorkState, "ready"> }> {
  if (channel.connection_rev === undefined) throw new Error("MESSAGE_LIFECYCLE is on, but the database is not ready for it");
  const connection = String(channel.connection_rev);
  const follow = o.follow ?? false;
  const r = check(
    await db().rpc("read_message_work_context", {
      p_workspace: channel.workspace_id, p_channel: channel.id, p_conversation: conv.id, p_message: msg.id, p_connection: connection, p_limit: o.limit ?? 13, p_follow: follow,
    }),
  ) as { state: WorkState; contextRevision: string; messages: { id: string; direction: "in" | "out"; text: string }[] };
  if (r.state !== "ready") return { state: r.state };
  const own = r.messages.find((m) => m.id === msg.id);
  return {
    work: { workspaceId: channel.workspace_id, channelId: channel.id, conversationId: conv.id, messageId: msg.id, connection, context: r.contextRevision, follow },
    msg: own ? { ...msg, text: own.text } : msg,
    history: r.messages.filter((m) => m.id !== msg.id).map((m) => ({ fromPage: m.direction === "out", text: m.text })),
  };
}

/** For what a person asked for: throws when it can't be done any more. */
export async function captureForPerson(channel: ChannelRow, conv: Pick<ConversationRow, "id">, msg: MessageRow, limit?: number): Promise<Captured> {
  const c = await captureWork(channel, conv, msg, { follow: true, limit });
  if ("state" in c) throw c.state === "connection" ? new PageNotLiveError("channel_not_connected") : new StaleWorkError(c.state);
  return c;
}

/**
 * Stores what a customer wrote, as a webhook just brought it. "stored" and "adopted" (recovery had it first) are to be
 * worked on. "late" is older than what is there already: it is kept, and opens nothing. Null: there is nothing to do.
 */
export async function recordMessage(conv: ConversationRow, m: { external_id: string; text: string; author_name: string | null; created_at: string }, reason: string | null): Promise<{ msg: MessageRow; late: boolean } | null> {
  const r = check(
    await db().rpc("record_versioned_inbound_message", {
      p_workspace: conv.workspace_id, p_channel: conv.channel_id, p_conversation: conv.id, p_external_id: m.external_id, p_text: storable(m.text), p_author: m.author_name && storable(m.author_name), p_created_at: m.created_at, p_reason: reason,
    }),
  ) as { outcome: "stored" | "late" | "adopted" | "known"; message?: MessageRow };
  return r.message ? { msg: r.message, late: r.outcome === "late" } : null;
}

export const workState = async (w: MessageWork) => check(await db().rpc("message_work_state", at(w))) as WorkState;

/** Before another call to the model, and before its answer is used. */
export async function assertCurrent(w: MessageWork) {
  const state = await workState(w);
  if (state !== "ready") throw new StaleWorkError(state);
}

/** The database answered with nothing: says why. "changed" also when it is current, but a reply is on its way. */
export async function refused(w: MessageWork) {
  const state = await workState(w).catch(() => "changed" as const);
  return new StaleWorkError(state === "ready" ? "changed" : state);
}

/** Takes the place of any draft that waits. Throws a StaleWorkError. */
export async function saveDraft(w: MessageWork, d: { text: string; model: string; confidence: number; sources?: DraftSource[] }): Promise<DraftRow> {
  const [row] = check(await db().rpc("save_versioned_message_draft", { ...at(w), p_text: storable(d.text), p_model: d.model, p_confidence: d.confidence, p_sources: d.sources ?? null })) as DraftRow[];
  if (!row) throw await refused(w);
  return row;
}

/** Null when there is an open one already. Throws a StaleWorkError. */
export async function saveApproval(w: MessageWork, draftId: string | null, row: Record<string, unknown>): Promise<ApprovalRow | null> {
  const [saved] = check(await db().rpc("save_versioned_message_approval", { ...at(w), p_draft: draftId, p_payload: row })) as ApprovalRow[];
  if (saved) return saved;
  const state = await workState(w);
  if (state !== "ready") throw new StaleWorkError(state);
  return null;
}

/**
 * Changes the conversation only while everything it was read from still holds: the connection, the message,
 * no deletion on its way, the context. False: it moved on and keeps its own state.
 */
export const patchWork = async (w: MessageWork, patch: Partial<Pick<ConversationRow, "status" | "category" | "classification" | "decision_reason" | "error">>) =>
  check(await db().rpc("patch_versioned_message_conversation", { ...at(w), p_patch: patch })) as boolean;

// ---------- Replies (lib/outbound.ts) ----------

export interface Reservation {
  kind: ActionKind;
  key: string;
  text: string;
  draftId?: string | null;
  actor?: string | null;
  createdBy?: string | null;
  approvedBy?: string | null;
  /** The approval it is sent on. Without one, a person's reply is their own decision. */
  approvalId?: string | null;
}

/** Null: refused. The work is stale, the approval doesn't cover it, or another reply is there first. */
export async function reserveReply(w: MessageWork, r: Reservation): Promise<ActionRow | null> {
  const res = await db().rpc("claim_message_reply", {
    ...at(w), p_kind: r.kind, p_key: r.key, p_text: r.text, p_draft: r.draftId ?? null, p_actor: r.actor ?? null, p_creator: r.createdBy ?? null, p_approver: r.approvedBy ?? null, p_approval: r.approvalId ?? null,
  });
  if (res.error?.code === "SK003") throw new PageNotLiveError(res.error.message.includes("page_moved") ? "page_moved" : "channel_not_connected");
  return (check(res) as ActionRow[])[0] ?? null;
}

const action = (a: ActionRow) => ({ p_workspace: a.workspace_id, p_channel: a.channel_id, p_action: a.id });

/** The last question before the platform is called. True once, and only once. */
export const permitReply = async (a: ActionRow) => check(await db().rpc("permit_message_reply", action(a))) as boolean;
/** It never had a permit, so it certainly was not sent. */
export const abandonReply = async (a: ActionRow) => check(await db().rpc("abandon_message_reply", action(a))) as boolean;
/** Writes down how it ended, with everything that follows in the inbox. False: that was done before. */
export const recordReply = async (a: ActionRow, o: { status: "sent"; externalId: string; reason?: string } | { status: "failed" | "unknown"; error: string; reason?: string }) =>
  check(
    await db().rpc("record_versioned_message_outcome", { ...action(a), p_status: o.status, p_external_id: o.status === "sent" ? o.externalId : null, p_reason: o.reason ?? null, p_error: o.status === "sent" ? null : storable(o.error) }),
  ) as boolean;
/** An unknown outcome is known now. */
export const resolveReply = async (a: ActionRow, status: "sent" | "failed", externalId: string | null, actor: string | null, reason?: string) =>
  check(await db().rpc("resolve_message_reply", { ...action(a), p_status: status, p_external_id: externalId, p_actor: actor, p_reason: reason ?? null })) as boolean;

/** The account's own message arrived. False when it changes nothing: it is an old one, or gone already. */
export const settleEcho = async (channel: ChannelRow, conversationId: string, messageId: string) =>
  check(await db().rpc("settle_message_echo", { p_workspace: channel.workspace_id, p_channel: channel.id, p_conversation: conversationId, p_message: messageId })) as boolean;

/** SK004: the page or the owner of the row is not what it was a moment ago. */
export const isScopeFailure = (err: unknown) => err instanceof DatabaseError && err.code === "SK004";
