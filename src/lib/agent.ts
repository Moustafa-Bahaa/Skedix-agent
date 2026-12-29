import { runAgent } from "@/modules/agent/runtime";
import { personalizeReply, pick, REASON, settledByOwner } from "@/modules/conversations/rules";
import type { NormalizedEvent } from "@/modules/events/event";
import { classifyFailure } from "@/modules/events/failures";
import { proposeReply, replyRisk } from "@/modules/approvals/requests";
import { platformOf } from "@/modules/integrations";
import { retryDelay } from "@/modules/jobs/job";
import { enqueueQuietly } from "@/modules/jobs/queue";
import { isGone } from "@/shared/errors";
import { log, reason } from "@/shared/log";
import type { ChannelRow, ConversationRow, MessageRow, PageReply, WorkspaceRow } from "@/shared/types";
import { brandOf, isWordless, matchesAutomation, matchQuickReply, spamReason, type BrandProfile, type QuickReply } from "./brand";
import {
  countAutoRepliesSince,
  findConversation,
  findOwnChannel,
  getConversation,
  insertMessage,
  lastInboundMessage,
  listAutoClosedComments,
  listBacklog,
  releaseWaitingConversations,
  claimConversation,
  claimMessage,
  claimStatus,
  listClaimed,
  requeueUndecided,
  listChannels,
  listErroredConversationsSince,
  ownerRepliedSince,
  releaseMessage,
  updateConversation,
} from "./db";
import { dropPendingDraft, insertDraft } from "./drafts";
import { failMessageEvent, settleMessageEvent } from "./event-log";
import { captureWork, settleEcho, versioned, type Captured, type WorkState } from "./message-work";
import { publicName, restrictedLink } from "./links";
import { observing, requireAi, requirePerson } from "./processing-mode";
import { autoKey, blockedByEarlierSend, markAnsweredOnPlatform, recoverSends, SEND_LEASE_MS, sendOnce, settleFromPlatform } from "./outbound";

/** For modules/events, which never reaches the sending side itself. */
export { markAnsweredOnPlatform };

const DAY_MS = 86400_000;

/**
 * Works on one event that is already in the inbox: classify, draft, maybe reply. Called by
 * modules/events/engine.ts. If it is cut off, recoverClaims finds the conversation.
 */
export async function processInbound(ws: WorkspaceRow, channel: ChannelRow, conv: ConversationRow, msg: MessageRow, ev: NormalizedEvent) {
  return ev.type === "comment" ? handleComment(ws, channel, conv, msg, ev) : handleMessage(ws, channel, conv, msg, ev);
}

/**
 * Puts back in the queue comments a crashed run claimed more than 5 minutes ago, and
 * comments and messages left "new" with no decision (the run was cut off) for 5 minutes.
 */
export async function recoverClaims(channelId: string) {
  await requeueUndecided(channelId, REASON.backlog, new Date(Date.now() - 5 * 60_000).toISOString());
  const stuck = await listClaimed(channelId, REASON.working);
  const old = Date.now() - 5 * 60_000;
  let n = 0;
  for (const c of stuck) {
    const at = Date.parse((c.decision_reason ?? "").slice(REASON.working.length));
    if (!Number.isNaN(at) && at > old) continue;
    if (await claimConversation(c.id, c.decision_reason ?? "", REASON.backlog)) n++;
  }
  return n;
}

/** Quick replies, then the no-words rule. Returns null when the agent should handle it. */
async function handleFixedRules(ws: WorkspaceRow, channel: ChannelRow, conv: ConversationRow, msg: MessageRow, brand: BrandProfile) {
  const spam = spamReason(msg.text, brand.spam);
  if (spam) {
    await updateConversation(conv.id, { status: "ignored", category: "spam", decision_reason: spam });
    return { status: "ignored" as const, reason: spam };
  }
  const rule = matchQuickReply(msg.text, brand.quickReplies);
  if (rule) return sendQuickReply(ws, channel, conv, msg, rule, brand);
  if (isWordless(msg.text, brand.skip)) {
    await updateConversation(conv.id, { status: "done", decision_reason: REASON.noWords });
    return { status: "skipped" as const, reason: "no words to answer" };
  }
  return null;
}

/**
 * Comments that waited for the Business Suite automation longer than the set minutes
 * without a reply from the account join the backlog, so Skedix answers them instead.
 * (Ones the automation did answer were closed by closeAnsweredElsewhere first.)
 */
export async function releaseWaiting(ws: WorkspaceRow, channel: ChannelRow) {
  const minutes = brandOf(ws).skip.waitMinutes;
  return releaseWaitingConversations(channel.id, REASON.waitingAutomation, REASON.backlog, new Date(Date.now() - minutes * 60_000).toISOString());
}

/**
 * Works through queued old comments on one channel: quick replies within their
 * hourly limit, empty comments closed, and at most `maxAi` comments sent to the agent.
 * Private messages whose processing was cut off come first; the comment rules don't
 * apply to them, and they always end as a draft.
 * In observe mode the whole queue goes to the owner instead (leaveToOwner), so nothing is left in it.
 */
export async function processBacklog(
  ws: WorkspaceRow,
  channel: ChannelRow,
  deadline: number,
  maxAi = 4,
  only?: "message",
) {
  const brand = brandOf(ws);
  await recoverClaims(channel.id);
  const queued = [...(await listBacklog(channel.id, 20, "message")), ...(only ? [] : await listBacklog(channel.id, 60))];
  let quick = 0;
  let ai = 0;
  let closed = 0;
  let parked = 0;
  const observe = observing();
  if (!queued.length) return { quick, ai, closed };
  let quickLeft = Math.max(
    0,
    brand.quickReplyMaxPerHour - (await countAutoRepliesSince(ws.id, new Date(Date.now() - 3600_000).toISOString(), "quick_reply")),
  );
  for (const conv of queued) {
    if (Date.now() > deadline) break;
    const msg = await lastInboundMessage(conv.id);
    if (!msg) continue;
    const isComment = conv.kind === "comment";
    if (isComment && spamReason(msg.text, brand.spam)) {
      await handleFixedRules(ws, channel, conv, msg, brand);
      await settleMessageEvent(msg.id, "ignored");
      closed++;
      continue;
    }
    const rule = isComment && !observe ? matchQuickReply(msg.text, brand.quickReplies) : null;
    const wordless = isComment && !observe && isWordless(msg.text, brand.skip);
    if (rule && quickLeft <= 0) continue; // waits for next hour's allowance
    if (!observe && !rule && !wordless && ai >= maxAi) continue;
    // Claim it, so two overlapping runs never answer the same comment twice.
    if (!(await claimConversation(conv.id, REASON.backlog, `${REASON.working}${new Date().toISOString()}`))) continue;
    conv.decision_reason = REASON.backlog;
    if (rule) {
      const r = await sendQuickReply(ws, channel, conv, msg, rule, brand);
      await settleMessageEvent(msg.id, r.status);
      if (r.status === "auto_replied") {
        quick++;
        quickLeft--;
        await new Promise((res) => setTimeout(res, 1000));
      }
      continue;
    }
    if (wordless) {
      await updateConversation(conv.id, { status: "done", decision_reason: REASON.noWords });
      await settleMessageEvent(msg.id, "skipped");
      closed++;
      continue;
    }
    await updateConversation(conv.id, { decision_reason: null });
    // Old comments never get an automatic AI reply: they wait for the owner's approval.
    if (observe) parked++;
    else ai++;
    // A failure is already recorded on the conversation; it must not hold up the rest of the queue.
    try {
      const r = await processConversation({ ...ws, auto_reply_enabled: false }, channel, conv, msg, { reviewed: true });
      if (r.status !== "in_progress") await settleMessageEvent(msg.id, r.status);
    } catch (err) {
      await failMessageEvent(msg.id, err);
      await retryLater(ws, conv.id, msg.id, err);
      const f = classifyFailure(err);
      log.error("[backlog] conversation failed", undefined, { conversation: conv.id, error_kind: f.kind, retryable: f.retryable });
    }
  }
  return { quick, ai, closed, ...(parked ? { parked } : {}) };
}

async function handleComment(ws: WorkspaceRow, channel: ChannelRow, conv: ConversationRow, msg: MessageRow, ev: NormalizedEvent) {
  // Already answered on the platform (by the owner or a Business Suite automation): no draft, no alert.
  if (ev.ownReplies?.length) {
    await markAnsweredOnPlatform(ws, channel, conv, ev.ownReplies);
    return { status: "answered_on_platform" as const };
  }
  return processConversation(ws, channel, { ...conv, last_inbound_at: ev.occurredAt, decision_reason: null }, msg);
}

async function handleMessage(ws: WorkspaceRow, channel: ChannelRow, conv: ConversationRow, msg: MessageRow, ev: NormalizedEvent) {
  if (ev.direction === "out") {
    // A reply we weren't sure about may be this very one.
    if (await settleFromPlatform(ws, channel, conv.id, [{ id: ev.externalId, text: ev.content }])) return { status: "echo" as const };
    if (versioned(conv)) {
      await settleEcho(channel, conv.id, msg.id);
      return { status: "echo" as const };
    }
    // The owner answered from Facebook or Instagram directly: nothing left to do here.
    await dropPendingDraft(conv.id);
    await updateConversation(conv.id, { last_message_at: ev.occurredAt, last_message_text: ev.content, status: "replied" });
    return { status: "echo" as const };
  }
  if (!conv.contact_name) {
    const name = await platformOf(channel).senderName(channel, ev.threadKey);
    if (name) {
      await updateConversation(conv.id, { contact_name: name });
      conv.contact_name = name;
    }
  }
  return processConversation(ws, channel, { ...conv, last_inbound_at: ev.occurredAt, decision_reason: null }, msg);
}

/**
 * One new inbound message, from the fixed rules (no AI) to the agent (modules/agent).
 * One run at a time holds the message; a run that is cut off leaves an expired lease behind.
 * If the owner answers or closes the conversation meanwhile, the run gives way.
 * `draftOnly`: the owner asked for a draft, so nothing is sent and no fixed rule applies.
 * In observe mode the agent is never started: see leaveToOwner.
 * `reviewed`: whatever comes of it waits for a person, so a chat that was answered already is fine.
 */
export async function processConversation(
  ws: WorkspaceRow,
  channel: ChannelRow,
  conv: ConversationRow,
  msg: MessageRow,
  o: { draftOnly?: boolean; reviewed?: boolean } = {},
): Promise<{ status: string }> {
  // `channel` may be from before the page was disconnected or went to another workspace.
  const live = await findOwnChannel(ws.id, conv.channel_id);
  if (live?.status !== "active") return { status: "not_connected" };
  if (o.draftOnly) requireAi();
  if (!(await claimMessage(msg, SEND_LEASE_MS))) return { status: "in_progress" };
  try {
    if (await blockedByEarlierSend(ws, channel, conv, msg)) return { status: "earlier_send" };
    if (observing()) {
      // Before anything that belongs to the agent. Also for a private chat with versions: it goes to a person whatever its order.
      const at = await getConversation(conv.id);
      return settledByOwner(at) ? { status: "answered" } : await leaveToOwner(ws, channel, { ...conv, ...at, decision_reason: conv.decision_reason }, msg);
    }
    let read: Captured | null = null;
    if (versioned(conv)) {
      const c = await captureWork(live, conv, msg, { follow: o.reviewed });
      if ("state" in c) return await movedOn(conv.id, c.state);
      read = c;
    }
    const start = await getConversation(conv.id);
    if (!o.draftOnly && settledByOwner(start)) return { status: "answered" };
    const now = { ...conv, ...start, decision_reason: conv.decision_reason };
    const ownerActed = ownerWatch(start);
    if (!o.draftOnly) {
      const handled = await beforeAgent(ws, channel, now, msg);
      if (handled) return handled;
    }
    return await runAgent({
      type: "answer_message", ws, channel: read ? live : channel, conv: now, msg: read?.msg ?? msg, draftOnly: o.draftOnly ?? false, ownerActed, ...(read ? { work: read.work, history: read.history } : {}),
    });
  } finally {
    await releaseMessage(msg.id).catch((err) => log.error("[agent] lease not released:", err));
  }
}

/**
 * Observe mode: the message is in the inbox, and a person takes it from there. Only the rules that
 * close a comment here, without telling anyone, still apply (spam, and no words). It doesn't go back
 * to the queue, so switching to full mode later doesn't bring it to the agent.
 */
async function leaveToOwner(ws: WorkspaceRow, channel: ChannelRow, conv: ConversationRow, msg: MessageRow): Promise<{ status: string }> {
  const brand = brandOf(ws);
  if (conv.kind === "comment" && (spamReason(msg.text, brand.spam) || !matchQuickReply(msg.text, brand.quickReplies))) {
    const closed = await handleFixedRules(ws, channel, conv, msg, brand);
    if (closed) return closed;
  }
  // Only from the state it was read in: whoever answered or closed it meanwhile goes first.
  if (conv.status === "needs_owner") return { status: "observed" }; // with a person already, who can see why
  if (await claimStatus(conv.id, conv.status, { status: "needs_owner", error: null, decision_reason: REASON.observed })) return { status: "observed" };
  return { status: settledByOwner(await getConversation(conv.id)) ? "answered" : "observed" };
}

/**
 * A private message that can't be answered as it is. Mostly someone else has it: a newer message has
 * a run of its own, and whatever erased it or closed the chat wrote its state. Where only the order is
 * in doubt (it came late, after an answer), it waits in the queue, which leaves a draft for the owner.
 */
async function movedOn(conversationId: string, state: WorkState) {
  if (state === "answered" || state === "ambiguous") await claimStatus(conversationId, "new", { decision_reason: REASON.backlog });
  return { status: "superseded" };
}

/** The fixed layer in front of the agent, for comments only. Null: the agent should handle it. */
async function beforeAgent(ws: WorkspaceRow, channel: ChannelRow, conv: ConversationRow, msg: MessageRow): Promise<{ status: string } | null> {
  if (conv.kind !== "comment") return null;
  const brand = brandOf(ws);
  // A Business Suite automation answers these: give it time first (see releaseWaiting).
  if (conv.decision_reason !== REASON.backlog && matchesAutomation(msg.text, brand.skip.keywords)) {
    await updateConversation(conv.id, { status: "new", decision_reason: REASON.waitingAutomation });
    return { status: "waiting_automation" };
  }
  return handleFixedRules(ws, channel, conv, msg, brand);
}

/** Tells whether the owner answered (here or in the Meta apps) or closed the conversation since this call. */
function ownerWatch(start: ConversationRow): () => Promise<boolean> {
  const since = new Date().toISOString();
  return async () => {
    const now = await getConversation(start.id);
    const changed = now.status !== start.status || now.last_message_at !== start.last_message_at || now.decision_reason !== start.decision_reason;
    return (changed && settledByOwner(now)) || ownerRepliedSince(start.id, since);
  };
}

// ---------- Quick replies (fixed text, no AI) ----------

/**
 * Answers a comment with one of the rule's fixed replies. Over the hourly limit the
 * reply waits as a draft instead, so the owner can send it (or bulk-send it) later.
 */
async function sendQuickReply(
  ws: WorkspaceRow,
  channel: ChannelRow,
  conv: ConversationRow,
  msg: MessageRow,
  rule: QuickReply,
  brand: BrandProfile,
) {
  const name = publicName(msg.author_name ?? conv.contact_name);
  const ownerActed = ownerWatch(conv);
  const place = { ws, channel, conv, msg };
  const propose = (text: string, why: string) =>
    proposeReply(place, { text, model: "quick-reply", confidence: 1, reason: `held: ${why}`, risk: replyRisk(place, text, { doubt: why }) });
  const texts = rule.replies.filter((r) => r.trim()).map((r) => personalizeReply(r, name));
  // Contact links and unsafe links need a person, unless the owner put them in the allowed links.
  const safe = texts.filter((t) => !restrictedLink(t, brand.spam.allowedLinks));
  const text = pick(safe.length ? safe : texts);
  if (!safe.length) {
    await propose(text, `quick reply has a restricted link (${restrictedLink(text, brand.spam.allowedLinks)?.raw})`);
    return { status: "pending_approval" as const, rule: rule.id };
  }
  const sentLastHour = await countAutoRepliesSince(ws.id, new Date(Date.now() - 3600_000).toISOString(), "quick_reply");
  if (sentLastHour >= brand.quickReplyMaxPerHour) {
    // Over the hourly limit: queue it; the sync sends it when the allowance frees up.
    await updateConversation(conv.id, { status: "new", decision_reason: REASON.backlog });
    return { status: "queued" as const, reason: "quick reply limit" };
  }
  try {
    const out = await sendOnce({ ws, channel, conv, target: msg, kind: "quick_reply", key: autoKey(msg.id), text, stillWanted: async () => !(await ownerActed()) });
    if (out.status === "sent") return { status: "auto_replied" as const, rule: rule.id };
    if (out.status === "unknown") return { status: "unknown" as const };
    if (out.status === "superseded") return { status: "answered" as const };
    // Answered before (the owner reopened it), or another reply is unsettled: a person decides.
    await propose(text, out.status === "busy" ? "another reply is unsettled" : "already answered automatically");
    return { status: "pending_approval" as const, rule: rule.id };
  } catch (err) {
    if (isGone(err)) {
      await updateConversation(conv.id, { status: "ignored", decision_reason: REASON.deletedOnPlatform });
      return { status: "ignored" as const };
    }
    await insertDraft(conv, msg.id, { text, model: "quick-reply", confidence: 1 });
    await updateConversation(conv.id, { status: "error", error: reason(err), decision_reason: "quick reply failed" });
    return { status: "error" as const };
  }
}

/**
 * Runs the quick replies on comments closed automatically in the last day
 * (before the rule existed). At most `limit` per call, spaced out.
 */
export async function backfillQuickReplies(ws: WorkspaceRow, limit = 20, deadline = Date.now() + 50_000) {
  requirePerson(false); // replies to many people at once, in nobody's name
  const brand = brandOf(ws);
  const convs = await listAutoClosedComments(ws.id, new Date(Date.now() - DAY_MS).toISOString(), 200);
  let sent = 0;
  let checked = 0;
  for (const conv of convs) {
    if (sent >= limit || Date.now() > deadline) break;
    checked++;
    const msg = await lastInboundMessage(conv.id);
    if (!msg) continue;
    const rule = matchQuickReply(msg.text, brand.quickReplies);
    if (!rule) continue;
    const channel = await findOwnChannel(ws.id, conv.channel_id);
    if (channel?.status !== "active") continue;
    const r = await sendQuickReply(ws, channel, conv, msg, rule, brand);
    if (r.status === "auto_replied") {
      sent++;
      await new Promise((res) => setTimeout(res, 1500));
    }
    if (r.status === "queued") break; // hourly limit reached
  }
  const left = Math.max(0, convs.length - checked);
  return { sent, left };
}

// ---------- Daily jobs ----------

/**
 * Runs the agent again on a message it failed on (the "run_agent" job, and the daily retry).
 * Without `messageId`: on the latest one. Leaves it alone when someone dealt with it meanwhile.
 */
export async function retryConversation(ws: WorkspaceRow, conversationId: string, messageId?: string): Promise<string> {
  const conv = await findConversation(ws.id, conversationId);
  if (conv?.status !== "error") return "dealt with already";
  const [msg, channel] = await Promise.all([lastInboundMessage(conv.id), findOwnChannel(ws.id, conv.channel_id)]);
  if (!msg || (messageId && msg.id !== messageId)) return "there is a newer message";
  if (channel?.status !== "active") return "the channel is not connected";
  // One worker takes it; if that one is cut off, the conversation is "new" and gets recovered.
  if (!(await claimStatus(conv.id, "error", { status: "new", decision_reason: null }))) return "dealt with already";
  const r = await processConversation(ws, channel, conv, msg);
  if (r.status !== "in_progress") await settleMessageEvent(msg.id, r.status);
  return r.status;
}

/** After the agent failed on a message: a job tries again, if that can help. */
export async function retryLater(ws: WorkspaceRow, conversationId: string, messageId: string, err: unknown) {
  const f = classifyFailure(err);
  if (!f.retryable) return;
  await enqueueQuietly({ workspaceId: ws.id, type: "run_agent", payload: { conversationId, messageId }, runAt: new Date(Date.now() + retryDelay("run_agent", 1, f, Math.random())) });
}

/** Daily: whatever still failed in the last 2 days, also after its job gave up (for example a daily AI quota). */
export async function retryFailed(ws: WorkspaceRow) {
  const since = new Date(Date.now() - 2 * DAY_MS).toISOString();
  const results: Array<{ id: string; status: string }> = [];
  for (const { id } of await listErroredConversationsSince(ws.id, since)) {
    const status = await retryConversation(ws, id).catch((err) => {
      const f = classifyFailure(err);
      log.error("[agent] daily retry failed", undefined, { workspace: ws.id, conversation: id, error_kind: f.kind, retryable: f.retryable });
      return `error: ${f.kind}`;
    });
    results.push({ id, status });
  }
  return results;
}

/**
 * Daily safety net, in case nothing else runs: settles interrupted sends and gives
 * interrupted private messages a draft. Sends nothing.
 */
export async function recoverInterrupted(ws: WorkspaceRow, deadline: number) {
  let settled = 0;
  let messages = 0;
  for (const ch of await listChannels(ws.id)) {
    if (ch.status !== "active") continue;
    settled += await recoverSends(ws, ch, deadline, 7 * DAY_MS);
    messages += (await processBacklog(ws, ch, deadline, 10, "message")).ai;
  }
  return { settled, messages };
}
