import { brandOf, isWordless, matchesAutomation, matchQuickReply, spamReason, type BrandProfile, type QuickReply } from "./brand";
import { classifyComment, draftReply, type CommentInput } from "./ai/comments";
import { writeWeeklyReport } from "./ai/report";
import {
  conversationStatsSince,
  countAutoRepliesSince,
  findChannel,
  getChannel,
  getConversation,
  getDraft,
  getOrCreateConversation,
  getWorkspace,
  insertDraft,
  insertMessage,
  lastInboundMessage,
  listAutoClosedComments,
  listBacklog,
  releaseWaitingConversations,
  claimConversation,
  listClaimed,
  requeueUndecided,
  listChannels,
  listEditedReplies,
  listErroredConversationsSince,
  listMessages,
  listReports,
  logAction,
  pendingDraft,
  saveReport,
  updateConversation,
  updateDraft,
  type ChannelRow,
  type ConversationRow,
  type MessageRow,
  type WorkspaceRow,
} from "./db";
import { env } from "./env";
import {
  getPostText,
  getRecentPosts,
  getSenderName,
  hideComment,
  replyToComment,
  sendPrivateMessage,
} from "./meta/graph";
import type { IncomingComment, IncomingEvent, IncomingMessage, PageReply } from "./meta/webhook";
import { decide, violatesBrand } from "./policy";
import { isReportDue } from "./schedule";
import { sendTelegram } from "./telegram";

const DAY_MS = 86400_000;

/** Meta lets a page answer a private message normally only within 24 hours of the person's last message. */
export function canReplyPrivately(lastInboundAt: string | null, now = Date.now()): boolean {
  return Boolean(lastInboundAt) && now - new Date(lastInboundAt as string).getTime() < DAY_MS;
}

const CATEGORY_AR: Record<string, string> = {
  complaint: "شكوى",
  job_request: "طلب شغل",
  question: "سؤال",
  faq: "سؤال متكرر",
  praise: "مدح",
  spam: "سبام",
  other: "حاجة تانية",
};

/** Entry point for every webhook event. Unknown accounts are skipped. */
export async function handleEvent(ev: IncomingEvent) {
  const channel = await findChannel(ev.platform, ev.accountId);
  if (!channel) return { skipped: "unknown account" as const };
  const ws = await getWorkspace(channel.workspace_id);
  if (!ws) return { skipped: "no workspace" as const };
  return ev.type === "comment" ? handleComment(ws, channel, ev) : handleMessage(ws, channel, ev);
}

/** Marks a conversation that waits in the backlog queue (old comments imported in bulk). */
export const BACKLOG = "backlog";
/** Prefix of a queued comment a run is answering right now; the claim time follows it. */
export const WORKING = "auto: working since ";

/**
 * Puts back in the queue comments a crashed run claimed more than 5 minutes ago, and
 * comments left "new" with no decision (the agent failed half-way) for 5 minutes.
 */
export async function recoverClaims(channelId: string) {
  await requeueUndecided(channelId, BACKLOG, new Date(Date.now() - 5 * 60_000).toISOString());
  const stuck = await listClaimed(channelId, WORKING);
  const old = Date.now() - 5 * 60_000;
  let n = 0;
  for (const c of stuck) {
    const at = Date.parse((c.decision_reason ?? "").slice(WORKING.length));
    if (!Number.isNaN(at) && at > old) continue;
    if (await claimConversation(c.id, c.decision_reason ?? "", BACKLOG)) n++;
  }
  return n;
}

/** Marks a comment waiting for a Business Suite automation to answer it. */
export const WAITING_AUTOMATION = "auto: waiting for business suite";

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
    await updateConversation(conv.id, { status: "done", decision_reason: "auto: no words to answer" });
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
  return releaseWaitingConversations(channel.id, WAITING_AUTOMATION, BACKLOG, new Date(Date.now() - minutes * 60_000).toISOString());
}

/**
 * Stores an old, unanswered comment without running the agent yet. The sync works
 * through these a few at a time (processBacklog), so hundreds of comments don't
 * turn into hundreds of AI calls or replies in one go. Returns false if it was known.
 */
export async function queueComment(ws: WorkspaceRow, channel: ChannelRow, ev: IncomingComment): Promise<boolean> {
  const conv = await getOrCreateConversation({
    workspace_id: ws.id,
    channel_id: channel.id,
    platform: channel.platform,
    kind: "comment",
    thread_key: ev.parentId ?? ev.externalId,
    contact_id: ev.authorId,
    contact_name: ev.authorName,
    post_id: ev.postId,
  });
  const msg = await insertMessage({
    conversation_id: conv.id,
    workspace_id: ws.id,
    direction: "in",
    sent_by: "contact",
    external_id: ev.externalId,
    text: ev.text,
    author_name: ev.authorName,
    created_at: ev.createdAt,
  });
  if (!msg) return false;
  await updateConversation(conv.id, {
    last_message_at: ev.createdAt,
    last_inbound_at: ev.createdAt,
    last_message_text: ev.text,
    status: "new",
    error: null,
    decision_reason: BACKLOG,
  });
  return true;
}

/**
 * Works through queued old comments on one channel: quick replies within their
 * hourly limit, empty comments closed, and at most `maxAi` comments sent to the agent.
 */
export async function processBacklog(ws: WorkspaceRow, channel: ChannelRow, deadline: number, maxAi = 4) {
  const brand = brandOf(ws);
  await recoverClaims(channel.id);
  const queued = await listBacklog(channel.id, 60);
  let quick = 0;
  let ai = 0;
  let closed = 0;
  let quickLeft = Math.max(
    0,
    brand.quickReplyMaxPerHour - (await countAutoRepliesSince(ws.id, new Date(Date.now() - 3600_000).toISOString(), "quick_reply")),
  );
  for (const conv of queued) {
    if (Date.now() > deadline) break;
    const msg = await lastInboundMessage(conv.id);
    if (!msg) continue;
    if (spamReason(msg.text, brand.spam)) {
      await handleFixedRules(ws, channel, conv, msg, brand);
      closed++;
      continue;
    }
    const rule = matchQuickReply(msg.text, brand.quickReplies);
    if (rule && quickLeft <= 0) continue; // waits for next hour's allowance
    if (!rule && !isWordless(msg.text, brand.skip) && ai >= maxAi) continue;
    // Claim it, so two overlapping runs never answer the same comment twice.
    if (!(await claimConversation(conv.id, BACKLOG, `${WORKING}${new Date().toISOString()}`))) continue;
    conv.decision_reason = BACKLOG;
    if (rule) {
      const r = await sendQuickReply(ws, channel, conv, msg, rule, brand);
      if (r.status === "auto_replied") {
        quick++;
        quickLeft--;
        await new Promise((res) => setTimeout(res, 1000));
      }
      continue;
    }
    if (isWordless(msg.text, brand.skip)) {
      await updateConversation(conv.id, { status: "done", decision_reason: "auto: no words to answer" });
      closed++;
      continue;
    }
    await updateConversation(conv.id, { decision_reason: null });
    // Old comments never get an automatic AI reply: they wait for the owner's approval.
    await processConversation({ ...ws, auto_reply_enabled: false }, channel, conv, msg);
    ai++;
  }
  return { quick, ai, closed };
}

async function handleComment(ws: WorkspaceRow, channel: ChannelRow, ev: IncomingComment) {
  // Replies to a comment join the top comment's thread.
  const conv = await getOrCreateConversation({
    workspace_id: ws.id,
    channel_id: channel.id,
    platform: channel.platform,
    kind: "comment",
    thread_key: ev.parentId ?? ev.externalId,
    contact_id: ev.authorId,
    contact_name: ev.authorName,
    post_id: ev.postId,
  });
  const msg = await insertMessage({
    conversation_id: conv.id,
    workspace_id: ws.id,
    direction: "in",
    sent_by: "contact",
    external_id: ev.externalId,
    text: ev.text,
    author_name: ev.authorName,
    created_at: ev.createdAt,
  });
  if (!msg) return { skipped: "duplicate" as const };
  await updateConversation(conv.id, {
    last_message_at: ev.createdAt,
    last_inbound_at: ev.createdAt,
    last_message_text: ev.text,
    status: "new",
    error: null,
  });
  // Already answered on the platform (by the owner or a Business Suite automation): no draft, no alert.
  if (ev.pageReplies?.length) {
    await markAnsweredOnPlatform(ws, channel, conv, ev.pageReplies);
    return { status: "answered_on_platform" as const };
  }
  return processConversation(ws, channel, { ...conv, last_inbound_at: ev.createdAt }, msg);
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
  const draft = await pendingDraft(conv.id);
  if (draft) await updateDraft(draft.id, { status: "rejected", decided_at: new Date().toISOString() });
  const last = sorted.at(-1)!;
  await updateConversation(conv.id, {
    status: "replied",
    error: null,
    decision_reason: "answered on the platform",
    last_message_at: last.createdAt,
    last_message_text: last.text,
  });
}

async function handleMessage(ws: WorkspaceRow, channel: ChannelRow, ev: IncomingMessage) {
  const conv = await getOrCreateConversation({
    workspace_id: ws.id,
    channel_id: channel.id,
    platform: channel.platform,
    kind: "message",
    thread_key: ev.contactId,
    contact_id: ev.contactId,
    contact_name: null,
    post_id: null,
  });
  if (!conv.contact_name) {
    const name = await getSenderName(channel, ev.contactId);
    if (name) {
      await updateConversation(conv.id, { contact_name: name });
      conv.contact_name = name;
    }
  }

  const msg = await insertMessage({
    conversation_id: conv.id,
    workspace_id: ws.id,
    direction: ev.fromPage ? "out" : "in",
    sent_by: ev.fromPage ? "owner" : "contact",
    external_id: ev.messageId,
    text: ev.text,
    author_name: ev.fromPage ? channel.name : conv.contact_name,
    created_at: ev.createdAt,
  });
  if (!msg) return { skipped: "duplicate" as const }; // includes the echo of a reply sent from Skedix

  if (ev.fromPage) {
    // The owner answered from Facebook or Instagram directly: nothing left to do here.
    const draft = await pendingDraft(conv.id);
    if (draft) await updateDraft(draft.id, { status: "rejected", decided_at: new Date().toISOString() });
    await updateConversation(conv.id, { last_message_at: ev.createdAt, last_message_text: ev.text, status: "replied" });
    return { status: "echo" as const };
  }

  await updateConversation(conv.id, {
    last_message_at: ev.createdAt,
    last_inbound_at: ev.createdAt,
    last_message_text: ev.text,
    status: "new",
    error: null,
  });
  return processConversation(ws, channel, { ...conv, last_inbound_at: ev.createdAt }, msg);
}

/**
 * The agent's workflow for one new inbound message. The code controls every
 * step; the model only classifies and drafts. Nothing is sent unless the policy says so.
 */
export async function processConversation(
  ws: WorkspaceRow,
  channel: ChannelRow,
  conv: ConversationRow,
  msg: MessageRow,
) {
  const brand = brandOf(ws);
  if (conv.kind === "comment") {
    // A Business Suite automation answers these: give it time first (see releaseWaiting).
    if (conv.decision_reason !== BACKLOG && matchesAutomation(msg.text, brand.skip.keywords)) {
      await updateConversation(conv.id, { status: "new", decision_reason: WAITING_AUTOMATION });
      return { status: "waiting_automation" as const };
    }
    const handled = await handleFixedRules(ws, channel, conv, msg, brand);
    if (handled) return handled;
  }
  try {
    let postText = conv.post_text;
    if (conv.kind === "comment" && !postText && conv.post_id) {
      postText = await getPostText(channel, conv.post_id);
      if (postText) await updateConversation(conv.id, { post_text: postText });
    }
    const history =
      conv.kind === "message"
        ? (await listMessages(conv.id))
            .filter((m) => m.id !== msg.id)
            .map((m) => ({ fromPage: m.direction === "out", text: m.text }))
        : [];

    const input: CommentInput = {
      platform: channel.platform,
      kind: conv.kind,
      text: msg.text,
      authorName: msg.author_name ?? conv.contact_name,
      postText,
      history,
    };
    const { data: cls } = await classifyComment(brand, input);
    await updateConversation(conv.id, { category: cls.category, classification: cls });

    // Decide before drafting: spam and complaints never get a draft.
    const pre = decide(cls, brand, { autoReplyEnabled: false, autoRepliesLastHour: 0, text: msg.text, aiMayCloseSpam: brand.spam.useAi });
    if (pre.action === "ignore" || pre.action === "notify_only") {
      await updateConversation(conv.id, {
        status: pre.action === "ignore" ? "ignored" : "needs_owner",
        decision_reason: pre.reason,
      });
      if (pre.action === "notify_only") await alertOwner(ws, channel, conv, msg, cls.category);
      return { status: pre.action };
    }

    const examples = (await listEditedReplies(ws.id)).map((r) => ({ draft: r.text, final: r.final_text }));
    const reply = await draftReply(brand, input, cls, examples);
    const decision = decide(cls, brand, {
      autoReplyEnabled: ws.auto_reply_enabled,
      autoRepliesLastHour: await countAutoRepliesSince(ws.id, new Date(Date.now() - 3600_000).toISOString()),
      replyConfidence: reply.data.confidence,
      text: msg.text,
      aiMayCloseSpam: brand.spam.useAi,
    });
    const blocked = violatesBrand(reply.data.reply, brand);
    const draft = await insertDraft({
      conversation_id: conv.id,
      message_id: msg.id,
      text: reply.data.reply,
      model: reply.model,
      confidence: reply.data.confidence,
    });

    if (decision.action === "auto_reply" && !blocked) {
      const sent = await deliver(channel, conv, msg, reply.data.reply);
      await recordSent(ws, conv, draft.id, reply.data.reply, sent.id, "agent");
      await updateConversation(conv.id, { status: "auto_replied", decision_reason: decision.reason });
      await logAction(ws, "auto_reply", conv.id, { platform: channel.platform, kind: conv.kind, text: reply.data.reply });
      return { status: "auto_replied" as const };
    }

    await updateConversation(conv.id, {
      status: "pending_approval",
      decision_reason: blocked ? `held: ${blocked}` : decision.reason,
    });
    return { status: "pending_approval" as const };
  } catch (err) {
    await updateConversation(conv.id, { status: "error", error: String(err) }).catch(() => {});
    throw err;
  }
}

/** Sends a reply where it belongs: under the comment, or in the private chat. */
async function deliver(channel: ChannelRow, conv: ConversationRow, target: MessageRow | null, text: string) {
  if (conv.kind === "message") {
    if (!canReplyPrivately(conv.last_inbound_at)) {
      throw new Error("مر أكتر من 24 ساعة على آخر رسالة من الشخص، فميتا مش هتسمح بالرد من هنا. رد عليه من التطبيق نفسه.");
    }
    return sendPrivateMessage(channel, conv.thread_key, text);
  }
  // Instagram only accepts replies to the top comment; Facebook can answer the exact comment.
  const commentId = channel.platform === "instagram" ? conv.thread_key : (target?.external_id ?? conv.thread_key);
  return replyToComment(channel, commentId, text);
}

async function recordSent(
  ws: WorkspaceRow,
  conv: ConversationRow,
  draftId: string | null,
  text: string,
  externalId: string,
  by: "agent" | "owner",
) {
  const now = new Date().toISOString();
  await insertMessage({
    conversation_id: conv.id,
    workspace_id: ws.id,
    direction: "out",
    sent_by: by,
    external_id: externalId,
    text,
    author_name: null,
    created_at: now,
  });
  if (draftId) await updateDraft(draftId, { status: "sent", final_text: text, sent_external_id: externalId, decided_at: now });
  await updateConversation(conv.id, { last_message_at: now, last_message_text: text });
}

async function alertOwner(ws: WorkspaceRow, channel: ChannelRow, conv: ConversationRow, msg: MessageRow, category: string) {
  if (!ws.telegram_chat_id) return;
  const where = conv.kind === "message" ? `رسالة خاصة على ${channel.name}` : `كومنت على ${channel.name}`;
  const text = [
    `${CATEGORY_AR[category] ?? "محتاج ردك"} من ${conv.contact_name ?? "حد"}`,
    where,
    "",
    msg.text.slice(0, 700),
  ].join("\n");
  await sendTelegram(ws.telegram_chat_id, text).catch((e) => console.error("[telegram]", (e as Error).message));
}

// ---------- Quick replies (fixed text, no AI) ----------

const pick = <T>(xs: T[]) => xs[Math.floor(Math.random() * xs.length)];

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
  const name = msg.author_name ?? conv.contact_name;
  const text = personalizeReply(pick(rule.replies.filter((r) => r.trim())), name);
  const sentLastHour = await countAutoRepliesSince(ws.id, new Date(Date.now() - 3600_000).toISOString(), "quick_reply");
  if (sentLastHour >= brand.quickReplyMaxPerHour) {
    // Over the hourly limit: queue it; the sync sends it when the allowance frees up.
    await updateConversation(conv.id, { status: "new", decision_reason: BACKLOG });
    return { status: "queued" as const, reason: "quick reply limit" };
  }
  try {
    const sent = await deliver(channel, conv, msg, text);
    await recordSent(ws, conv, null, text, sent.id, "agent");
    await updateConversation(conv.id, { status: "auto_replied", error: null, decision_reason: `auto: quick reply ${rule.id}` });
    await logAction(ws, "quick_reply", conv.id, { platform: channel.platform, rule: rule.id, text });
    return { status: "auto_replied" as const, rule: rule.id };
  } catch (err) {
    if (isGoneError(err)) {
      await updateConversation(conv.id, { status: "ignored", decision_reason: "comment deleted on the platform" });
      return { status: "ignored" as const };
    }
    await insertDraft({ conversation_id: conv.id, message_id: msg.id, text, model: "quick-reply", confidence: 1 });
    await updateConversation(conv.id, { status: "error", error: String(err), decision_reason: "quick reply failed" });
    return { status: "error" as const };
  }
}

/**
 * Runs the quick replies on comments closed automatically in the last day
 * (before the rule existed). At most `limit` per call, spaced out.
 */
export async function backfillQuickReplies(ws: WorkspaceRow, limit = 20, deadline = Date.now() + 50_000) {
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
    const channel = await getChannel(conv.channel_id);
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

/** "{name}" becomes the person's name (or nothing), so repeated replies differ. */
export function personalizeReply(text: string, name: string | null) {
  return text.replace(/\{name\}/g, name ?? "").replace(/[ \t]{2,}/g, " ").replace(/\s+([،,.!؟?])/g, "$1").trim();
}

// ---------- Owner actions (called from the inbox) ----------

/** The comment was deleted (or hidden) on the platform, so it can't be answered any more. */
export class CommentGoneError extends Error {
  constructor() {
    super("الكومنت ده اتمسح من على المنصة، فاتقفل هنا");
  }
}

export function isGoneError(err: unknown) {
  const m = err instanceof Error ? err.message : String(err);
  return /does not exist|cannot be loaded due to missing permissions/i.test(m);
}

/** Sends the owner's reply (an approved draft, edited or not, or their own text). */
export async function sendOwnerReply(ws: WorkspaceRow, conversationId: string, text: string, draftId?: string) {
  const conv = await getConversation(conversationId);
  if (conv.workspace_id !== ws.id) throw new Error("Not found");
  const body = text.trim();
  if (!body) throw new Error("الرد فاضي");
  const channel = await getChannel(conv.channel_id);
  const draft = draftId ? await getDraft(draftId) : null;
  if (draft && (draft.conversation_id !== conv.id || draft.status !== "pending")) throw new Error("المسودة دي اتعاملت خلاص");

  const target = await lastInboundMessage(conv.id);
  try {
    const sent = await deliver(channel, conv, target, body);
    await recordSent(ws, conv, draft?.id ?? null, body, sent.id, "owner");
    await updateConversation(conv.id, { status: "replied", error: null });
    await logAction(ws, "owner_reply", conv.id, {
      platform: channel.platform,
      kind: conv.kind,
      text: body,
      edited: draft ? draft.text.trim() !== body : null,
    });
    return { ok: true as const, id: sent.id };
  } catch (err) {
    if (conv.kind === "comment" && isGoneError(err)) {
      if (draft) await updateDraft(draft.id, { status: "rejected", error: String(err), decided_at: new Date().toISOString() });
      await updateConversation(conv.id, { status: "ignored", error: null, decision_reason: "comment deleted on the platform" });
      throw new CommentGoneError();
    }
    if (draft) await updateDraft(draft.id, { status: "failed", error: String(err) });
    throw err;
  }
}

export async function setConversationDone(ws: WorkspaceRow, conversationId: string) {
  const conv = await getConversation(conversationId);
  if (conv.workspace_id !== ws.id) throw new Error("Not found");
  const draft = await pendingDraft(conv.id);
  if (draft) await updateDraft(draft.id, { status: "rejected", decided_at: new Date().toISOString() });
  await updateConversation(conv.id, { status: "done", decision_reason: "handled by owner" });
}

/**
 * Opens a closed conversation again: it goes back to the queue and gets a fresh draft
 * (never an automatic reply). Used for "not spam" and for anything closed by mistake.
 */
export async function reopenConversation(ws: WorkspaceRow, conversationId: string) {
  const conv = await getConversation(conversationId);
  if (conv.workspace_id !== ws.id) throw new Error("Not found");
  await updateConversation(conv.id, { status: "new", category: null, error: null, decision_reason: BACKLOG });
  await logAction(ws, "reopen", conv.id, {});
}

/** Closes a conversation as spam in Skedix only (the comment stays on the platform). */
export async function markSpam(ws: WorkspaceRow, conversationId: string) {
  const conv = await getConversation(conversationId);
  if (conv.workspace_id !== ws.id) throw new Error("Not found");
  const draft = await pendingDraft(conv.id);
  if (draft) await updateDraft(draft.id, { status: "rejected", decided_at: new Date().toISOString() });
  await updateConversation(conv.id, { status: "ignored", category: "spam", decision_reason: "spam by owner" });
  await logAction(ws, "mark_spam", conv.id, {});
}

/** Hides a spam comment on the platform and drops it from the inbox. */
export async function hideSpam(ws: WorkspaceRow, conversationId: string) {
  const conv = await getConversation(conversationId);
  if (conv.workspace_id !== ws.id || conv.kind !== "comment") throw new Error("Only comments can be hidden");
  const channel = await getChannel(conv.channel_id);
  const last = await lastInboundMessage(conv.id);
  await hideComment(channel, last?.external_id ?? conv.thread_key);
  await setConversationDone(ws, conv.id);
  await updateConversation(conv.id, { status: "ignored", decision_reason: "hidden as spam by owner" });
  await logAction(ws, "hide_comment", conv.id, { platform: channel.platform });
}

/** Writes a fresh draft for a conversation (the "write another reply" button). */
export async function redraft(ws: WorkspaceRow, conversationId: string) {
  const conv = await getConversation(conversationId);
  if (conv.workspace_id !== ws.id) throw new Error("Not found");
  const msg = await lastInboundMessage(conv.id);
  if (!msg) throw new Error("مفيش رسالة نرد عليها");
  const channel = await getChannel(conv.channel_id);
  return processConversation({ ...ws, auto_reply_enabled: false }, channel, conv, msg);
}

// ---------- Daily jobs ----------

/** Tries again the conversations that failed in the last 2 days (for example an AI rate limit). */
export async function retryFailed(ws: WorkspaceRow) {
  const since = new Date(Date.now() - 2 * DAY_MS).toISOString();
  const failed = await listErroredConversationsSince(ws.id, since);
  const results: Array<{ id: string; status: string }> = [];
  for (const conv of failed) {
    try {
      const msg = await lastInboundMessage(conv.id);
      if (!msg) continue;
      const channel = await getChannel(conv.channel_id);
      const r = await processConversation(ws, channel, conv, msg);
      results.push({ id: conv.id, status: r.status });
    } catch (err) {
      results.push({ id: conv.id, status: `error: ${(err as Error).message}` });
    }
  }
  return results;
}

/**
 * Writes the weekly report if its scheduled time (REPORT_CRON in REPORT_TIMEZONE)
 * passed within the last 2 days and no report was written since. Safe to call more than once.
 */
export async function runWeeklyReportIfDue(ws: WorkspaceRow, now = new Date()) {
  const e = env();
  const [latest] = await listReports(ws.id, 1);
  const due = isReportDue({
    pattern: e.REPORT_CRON,
    tz: e.REPORT_TIMEZONE,
    now,
    lastReportAt: latest ? new Date(latest.created_at) : null,
  });
  if (!due.due) return { written: false as const, scheduledAt: due.scheduledAt.toISOString() };
  const report = await generateWeeklyReport(ws);
  return { written: true as const, scheduledAt: due.scheduledAt.toISOString(), reportId: report.id };
}

export async function generateWeeklyReport(ws: WorkspaceRow) {
  const end = new Date();
  const start = new Date(end.getTime() - 7 * DAY_MS);
  const posts = await getRecentPosts(await listChannels(ws.id), 7);
  const stats = await conversationStatsSince(ws.id, start.toISOString());
  const { data, model } = await writeWeeklyReport(brandOf(ws), posts, stats);
  return saveReport(ws, {
    period_start: start.toISOString(),
    period_end: end.toISOString(),
    data: { commentStats: stats, postCount: posts.length, posts },
    report: data,
    model,
  });
}
