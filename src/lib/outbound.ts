import { createHash } from "node:crypto";
import { canReplyPrivately, REASON } from "@/modules/conversations/rules";
import { platformOf } from "@/modules/integrations";
import { tellOwner } from "@/modules/notifications/owner";
import { AppError, certainlyNotSent, ConflictError, PageNotLiveError, PlatformError } from "@/shared/errors";
import { log, reason } from "@/shared/log";
import type { ActionKind, ActionRow, ChannelRow, ConversationRow, MessageRow, PageReply, WorkspaceRow } from "@/shared/types";
import { markDraftExecuted, markDraftNotPosted } from "./approval-store";
import {
  claimAction,
  findAction,
  getConversation,
  insertMessage,
  knownMessageIds,
  listActions,
  logAction,
  messageTime,
  moveAction,
  openAction,
  settleConversation,
  updateConversation,
  updateDraft,
  usedExternalIds,
} from "./db";
import { dropPendingDraft } from "./drafts";
import { requirePerson } from "./processing-mode";

/**
 * The only way a reply leaves Skedix.
 *
 * Meta has no idempotency key for replies, so "exactly once" can't be promised. What this
 * does promise: the intent is stored first, one row per intent; only the caller that
 * claimed the row calls Meta; and a send whose outcome is unknown is never repeated until
 * it is found on the platform, or a person says what happened.
 */

/** Longer than any route may run (300s): after this, whoever was sending is gone. */
export const SEND_LEASE_MS = 6 * 60_000;
/** How long the sync keeps looking for a reply with an unknown outcome by itself. */
const AUTO_RECONCILE_MS = 60 * 60_000;
/** The reply was not sent because another one is already sent, on its way, or unsettled. */
export class SendConflictError extends ConflictError {}
export class UnknownSendError extends SendConflictError {
  constructor() {
    super("الاتصال بميتا اتقطع ومش عارفين الرد وصل ولا لأ. متبعتوش تاني، وافتح المحادثة وأكّد حصل إيه.", "send_unknown");
  }
}

export type SendOutcome =
  | { status: "sent"; id: string }
  | { status: "already_sent" } // this exact intent was carried out before
  | { status: "superseded" } // no longer wanted when its turn came; nothing was sent
  | { status: "busy" } // another reply in this conversation is on its way or unsettled
  | { status: "unknown" };

export const autoKey = (messageId: string) => `auto:${messageId}`;
export const draftKey = (draftId: string) => `draft:${draftId}`;
export const textKey = (conversationId: string, messageId: string | null, text: string) =>
  `text:${messageId ?? conversationId}:${createHash("sha256").update(text).digest("hex").slice(0, 32)}`;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Repeats a database write that must not be lost because of one bad moment. */
export async function insist<T>(fn: () => Promise<T>): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (err) {
      if (i >= 2) throw err;
      await sleep(150 * (i + 1));
    }
  }
}

/** Sends a reply where it belongs: under the comment, or in the private chat. */
async function deliver(channel: ChannelRow, conv: ConversationRow, targetId: string, text: string) {
  if (conv.kind === "message") {
    if (!canReplyPrivately(conv.last_inbound_at)) {
      throw new AppError(422, "مر أكتر من 24 ساعة على آخر رسالة من الشخص، فميتا مش هتسمح بالرد من هنا. رد عليه من التطبيق نفسه.", "reply_window_closed");
    }
    return platformOf(channel).sendPrivateMessage(channel, targetId, text);
  }
  return platformOf(channel).replyToComment(channel, targetId, text);
}

/**
 * Replies the account wrote under this comment outside Skedix, that Skedix doesn't know of yet. The sync
 * looks at waiting threads only every half hour, and a webhook brings a comment without its replies, so
 * this is asked right before every reply to a comment leaves, however new the comment is. When Meta can't
 * say, an automatic reply doesn't leave. A person's does only if Meta refused the question itself: asking
 * again won't help then, and a person has seen the thread.
 */
async function answeredElsewhere({ ws, channel, conv, target, kind }: SendRequest): Promise<PageReply[]> {
  if (conv.kind !== "comment") return [];
  const at = Date.parse(target?.created_at ?? conv.last_inbound_at ?? conv.created_at);
  const { replies, unread, failure } = await platformOf(channel).ownReplies(channel, [conv.thread_key]);
  // Meta's times are in whole seconds.
  const later = [...replies.values()].flat().filter((r) => Date.parse(r.createdAt) >= Math.floor(at / 1000) * 1000);
  const ids = later.map((r) => r.id);
  const [stored, ours] = later.length ? await Promise.all([knownMessageIds(ws.id, ids), usedExternalIds(ids)]) : [];
  const theirs = later.filter((r) => !stored?.has(r.id) && !ours?.has(r.id));
  if (theirs.length || !unread.length) return theirs;
  if (kind !== "owner_reply") throw new PlatformError(`could not check for an earlier reply: ${failure?.message ?? "not all of it was read"}`, { rateLimited: failure?.rateLimited, permission: failure?.permission });
  if (failure?.refused) return [];
  if (failure?.rateLimited || failure?.permission) throw failure;
  throw new AppError(502, "مقدرناش نتأكد إن محدش رد على الكومنت ده من بره Skedix، فالرد ماتبعتش. جرّب تاني بعد شوية، أو رد من التطبيق نفسه.", "reply_check_failed");
}

export interface SendRequest {
  ws: WorkspaceRow;
  channel: ChannelRow;
  conv: ConversationRow;
  /** The inbound message being answered. */
  target: MessageRow | null;
  kind: ActionKind;
  key: string;
  text: string;
  draftId?: string | null;
  /** Who sends it. */
  actor?: string | null;
  createdBy?: string | null;
  approvedBy?: string | null;
  /** Checked after the claim and before Meta: false gives the claim back. */
  stillWanted?: () => Promise<boolean>;
}

/**
 * Claims the intent, then sends. Throws only when the reply certainly was not posted
 * (and may be tried again); every other ending is in the returned status.
 * In observe mode only a reply that a named person sends gets past the first line.
 */
export async function sendOnce(r: SendRequest): Promise<SendOutcome> {
  requirePerson(r.kind === "owner_reply" && Boolean(r.actor && r.approvedBy));
  const { ws, channel, conv, target } = r;
  // Instagram only accepts replies to the top comment; Facebook can answer the exact comment.
  const targetId =
    conv.kind === "message" || channel.platform === "instagram" ? conv.thread_key : (target?.external_id ?? conv.thread_key);

  let action: ActionRow | "not live" | null = null;
  for (let i = 0; ; i++) {
    // Also where the database makes sure that the workspace has the page, at this very moment.
    action = await claimAction({
      workspace_id: ws.id, channel_id: channel.id, conversation_id: conv.id, message_id: target?.id ?? null,
      draft_id: r.draftId ?? null, kind: r.kind, idempotency_key: r.key, text: r.text, target_id: targetId, actor_user_id: r.actor ?? null,
      created_by: r.createdBy ?? null, approved_by: r.approvedBy ?? null,
    }).catch((err) => {
      // What goes out by itself simply has nothing left to do here; a person is told.
      if (err instanceof PageNotLiveError && r.kind !== "owner_reply") return "not live" as const;
      throw err;
    });
    if (action === "not live") return { status: "superseded" };
    if (action) break;
    const same = await findAction(r.key);
    if (same?.status === "sent") {
      if (!same.finalized_at) await finalize(ws, channel, conv, same);
      return { status: "already_sent" };
    }
    if (same && same.status !== "failed") return { status: "busy" };
    // Another reply in the same thread is on its way. An automatic one waits its turn for a moment.
    const open = await openAction(conv.id);
    if (r.kind === "owner_reply" || open?.status === "unknown" || i >= 8) return { status: "busy" };
    await sleep(400);
  }

  const claimed = action;
  let id: string;
  try {
    if (r.stillWanted && !(await r.stillWanted())) {
      await insist(() => moveAction(claimed.id, "sending", { status: "failed", error: "no longer wanted", finished_at: new Date().toISOString() }));
      return { status: "superseded" };
    }
    const before = await answeredElsewhere(r);
    if (before.length) {
      await insist(() => moveAction(claimed.id, "sending", { status: "failed", error: "answered outside Skedix", finished_at: new Date().toISOString() }));
      await markAnsweredOnPlatform(ws, channel, conv, before);
      return { status: "superseded" };
    }
    ({ id } = await deliver(channel, conv, targetId, r.text));
  } catch (err) {
    const definite = certainlyNotSent(err);
    const patch = { status: definite ? ("failed" as const) : ("unknown" as const), error: reason(err), finished_at: new Date().toISOString() };
    // If even this can't be saved the row stays "sending": still blocked, and settled later by recoverSends.
    await insist(() => moveAction(claimed.id, "sending", patch)).catch((e) => log.error("[send] could not record the outcome:", e));
    await audit(ws, definite ? "send_failed" : "send_unknown", claimed, r.actor ?? null, reason(err));
    if (definite) throw err;
    await markUnresolved(conv.id).catch(() => {});
    if (r.kind !== "owner_reply") await tellUnknown(ws, conv.id); // a person sending sees it on screen
    return { status: "unknown" };
  }

  // Meta has the reply. Nothing from here on may look like a failure to the caller.
  try {
    const sent = await insist(() => moveAction(claimed.id, "sending", { status: "sent", external_id: id, error: null, finished_at: new Date().toISOString() }));
    if (sent) await finalize(ws, channel, conv, sent);
  } catch (err) {
    log.error(`[send] reply ${id} was posted but not fully saved; the next sync completes it:`, err);
  }
  return { status: "sent", id };
}

/** Puts the conversation in front of the owner until the outcome is settled. */
export async function markUnresolved(conversationId: string) {
  await updateConversation(conversationId, { status: "needs_owner", error: null, decision_reason: REASON.sendUnknown });
}

const tellUnknown = (ws: WorkspaceRow, conversationId: string) =>
  tellOwner(ws, { about: "send_unknown", conversationId }).catch((e) => log.error("[telegram]", e));

async function audit(ws: WorkspaceRow, kind: string, a: ActionRow, actor: string | null, detail: string | null) {
  await logAction(ws, kind, a.conversation_id, { action: a.id, attempt: a.attempts, kind: a.kind, actor, detail }).catch((e) => log.error("[audit]", e));
}

/**
 * Brings the inbox in line with a sent reply: the message, the draft, the conversation
 * and the log. Every step can be repeated, so an interrupted one is simply run again.
 */
async function finalize(ws: WorkspaceRow, channel: ChannelRow, conv: ConversationRow, a: ActionRow) {
  const at = a.finished_at ?? new Date().toISOString();
  await insertMessage({
    conversation_id: conv.id,
    workspace_id: ws.id,
    direction: "out",
    sent_by: a.kind === "owner_reply" ? "owner" : "agent",
    external_id: a.external_id ?? `manual:${a.id}`,
    text: a.text,
    author_name: null,
    created_at: at,
  });
  if (a.draft_id) await updateDraft(a.draft_id, { status: "sent", final_text: a.text, error: null, sent_external_id: a.external_id, decided_at: at });
  if (a.draft_id) await markDraftExecuted(a.draft_id, at).catch((err) => log.error("[approval] not marked as carried out:", err));
  // Leaves the conversation alone if the person wrote again after this reply started. The
  // message being answered never counts as "again", even if Meta's clock runs ahead of ours.
  const answered = a.message_id ? await messageTime(a.message_id) : null;
  const since = answered && Date.parse(answered) > Date.parse(a.started_at) ? answered : a.started_at;
  await settleConversation(conv.id, since, {
    status: a.kind === "owner_reply" ? "replied" : "auto_replied",
    error: null,
    last_message_at: at,
    last_message_text: a.text,
    ...(a.kind === "owner_reply" ? {} : { decision_reason: a.kind === "quick_reply" ? REASON.quickReply : REASON.autoReply }),
  });
  // The log row shares the action's id, so it is written once.
  await logAction(ws, a.kind, conv.id, { platform: channel.platform, kind: conv.kind, text: a.text, actor: a.actor_user_id, created_by: a.created_by ?? null, approved_by: a.approved_by ?? null, draft: a.draft_id }, a.id);
  await moveAction(a.id, "sent", { finalized_at: new Date().toISOString() });
}

const same = (a: string, b: string) => a.replace(/\s+/g, " ").trim() === b.replace(/\s+/g, " ").trim();

/** Marks an unknown reply as sent once it is seen on the platform. */
async function confirmSent(ws: WorkspaceRow, channel: ChannelRow, a: ActionRow, externalId: string | null, resolvedBy: string | null = null) {
  const moved = await moveAction(a.id, "unknown", { status: "sent", external_id: externalId, error: null, resolved_by: resolvedBy });
  if (!moved) return false;
  await audit(ws, "send_confirmed", moved, resolvedBy, externalId ? "found on the platform" : "confirmed by a person");
  await finalize(ws, channel, await getConversation(a.conversation_id), moved);
  return true;
}

/**
 * Looks for a reply with an unknown outcome on the platform. Finding it settles the
 * matter. Not finding it proves nothing (Meta may lag or cut the list), so the reply
 * stays blocked and the owner decides.
 */
export async function reconcile(ws: WorkspaceRow, channel: ChannelRow, a: ActionRow): Promise<boolean> {
  const conv = await getConversation(a.conversation_id);
  const seen =
    conv.kind === "message"
      ? await platformOf(channel).ownMessages(channel, conv.thread_key)
      : [...(await platformOf(channel).ownReplies(channel, [...new Set([conv.thread_key, a.target_id])])).replies.values()].flat();
  const from = Date.parse(a.started_at) - 2 * 60_000; // Meta's clock and ours may differ a little
  const matches = seen.filter((m) => same(m.text, a.text) && Date.parse(m.createdAt) >= from);
  if (!matches.length) return false;
  const used = await usedExternalIds(matches.map((m) => m.id));
  const hit = matches.find((m) => !used.has(m.id));
  return hit ? confirmSent(ws, channel, a, hit.id) : false;
}

/** The account's own reply reached us another way (an echo, or the sync): it may be the one we were unsure of. */
export async function settleFromPlatform(ws: WorkspaceRow, channel: ChannelRow, conversationId: string, replies: { id: string; text: string }[]) {
  const a = await openAction(conversationId);
  if (a?.status !== "unknown") return false;
  const hit = replies.find((r) => same(r.text, a.text));
  return hit ? confirmSent(ws, channel, a, hit.id) : false;
}

/**
 * Records replies the account wrote outside Skedix (Meta apps, Business Suite
 * automations) and closes the conversation, dropping any pending draft.
 */
export async function markAnsweredOnPlatform(ws: WorkspaceRow, channel: ChannelRow, conv: ConversationRow, replies: PageReply[]) {
  const sorted = [...replies].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  for (const r of sorted) {
    await insertMessage({
      conversation_id: conv.id,
      workspace_id: ws.id,
      direction: "out",
      sent_by: "owner",
      external_id: r.id,
      text: r.text,
      author_name: channel.username ?? channel.name,
      created_at: r.createdAt,
    });
  }
  await settleFromPlatform(ws, channel, conv.id, sorted);
  await dropPendingDraft(conv.id);
  const last = sorted.at(-1)!;
  await updateConversation(conv.id, {
    status: "replied",
    error: null,
    decision_reason: REASON.answeredOnPlatform,
    last_message_at: last.createdAt,
    last_message_text: last.text,
  });
}

/**
 * Finishes what interrupted runs left behind on one channel: sends nobody is working on
 * any more, replies that were sent but not fully saved, and unknown outcomes.
 * Never sends anything.
 */
export async function recoverSends(ws: WorkspaceRow, channel: ChannelRow, deadline = Date.now() + 15_000, lookBackMs = AUTO_RECONCILE_MS) {
  let settled = 0;
  const stale = new Date(Date.now() - SEND_LEASE_MS).toISOString();
  for (const a of await listActions(channel.id, "sending", { startedBefore: stale })) {
    try {
      const moved = await moveAction(a.id, "sending", { status: "unknown", error: "interrupted while sending", finished_at: new Date().toISOString() });
      if (!moved) continue;
      await markUnresolved(a.conversation_id);
      await audit(ws, "send_unknown", moved, null, "interrupted while sending");
      await tellUnknown(ws, a.conversation_id);
    } catch (err) {
      log.error(`[send] interrupted reply ${a.id} not marked:`, err);
    }
  }
  for (const a of await listActions(channel.id, "sent", { notFinalized: true })) {
    if (Date.now() > deadline) break;
    if (Date.now() - Date.parse(a.finished_at ?? a.started_at) < 30_000) continue; // its own run may still be at it
    try {
      await finalize(ws, channel, await getConversation(a.conversation_id), a);
      settled++;
    } catch (err) {
      log.error(`[send] reply ${a.id} still can't be completed:`, err); // the others must not wait for it
    }
  }
  for (const a of await listActions(channel.id, "unknown", { finishedAfter: new Date(Date.now() - lookBackMs).toISOString() })) {
    if (Date.now() > deadline) break;
    if (await reconcile(ws, channel, a).catch((e) => (log.error("[send] reconcile failed:", e), false))) settled++;
  }
  return settled;
}

export type Resolution = "check" | "was_sent" | "not_sent";

/** The owner settles an unknown outcome: look again, or say what they see on the platform. */
export async function resolveUnknown(ws: WorkspaceRow, channel: ChannelRow, conv: ConversationRow, how: Resolution, actor: string | null) {
  const a = await openAction(conv.id);
  if (!a) return { settled: true };
  if (a.status !== "unknown") throw new SendConflictError("فيه رد بيتبعت دلوقتي، استنى دقايق وجرّب تاني", "send_in_progress");
  if (how === "check") return { settled: await reconcile(ws, channel, a) };
  if (how === "was_sent") return { settled: await confirmSent(ws, channel, a, null, actor) };
  const moved = await moveAction(a.id, "unknown", { status: "failed", resolved_by: actor, error: "a person confirmed it was not posted" });
  if (moved) {
    await audit(ws, "send_not_posted", moved, actor, null);
    if (moved.draft_id) await markDraftNotPosted(moved.draft_id).catch((err) => log.error("[approval] not corrected:", err));
    await updateConversation(conv.id, { status: "pending_approval", decision_reason: REASON.notPosted });
  }
  return { settled: Boolean(moved) };
}

/** For a conversation about to be processed: true when an earlier reply to it must be settled first. */
export async function blockedByEarlierSend(ws: WorkspaceRow, channel: ChannelRow, conv: ConversationRow, msg: MessageRow): Promise<boolean> {
  const mine = await findAction(autoKey(msg.id));
  if (mine?.status === "sent" && !mine.finalized_at) {
    await finalize(ws, channel, conv, mine);
    return true;
  }
  if (mine?.status === "sending") return true; // on its way, or recoverSends will find it
  const open = await openAction(conv.id);
  if (open?.status !== "unknown") return false;
  await markUnresolved(conv.id);
  return true;
}
