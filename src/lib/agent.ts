import { brandOf, isWordless, matchesAutomation, matchQuickReply, spamReason, type BrandProfile, type QuickReply } from "./brand";
import { classifyComment, draftReply, type Classification, type CommentInput } from "./ai/comments";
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
  claimMessage,
  claimStatus,
  listClaimed,
  requeueUndecided,
  listChannels,
  listEditedReplies,
  listErroredConversationsSince,
  listMessages,
  listReports,
  logAction,
  ownerRepliedSince,
  pendingDraft,
  recordInbound,
  releaseMessage,
  saveReport,
  updateConversation,
  updateDraft,
  type ChannelRow,
  type ConversationRow,
  type MessageRow,
  type WorkspaceRow,
} from "./db";
import { env } from "./env";
import { findLinks, restrictedLink } from "./links";
import { getPostText, getRecentPosts, getSenderName, hideComment } from "./meta/graph";
import type { IncomingComment, IncomingEvent, IncomingMessage, PageReply } from "./meta/webhook";
import {
  autoKey,
  blockedByEarlierSend,
  draftKey,
  recoverSends,
  resolveUnknown,
  SEND_LEASE_MS,
  SendConflictError,
  sendOnce,
  settleFromPlatform,
  textKey,
  UnknownSendError,
  type Resolution,
} from "./outbound";
import { decide, verifiedAnswer, violatesBrand } from "./policy";
import { isReportDue } from "./schedule";
import { sendTelegram } from "./telegram";

const DAY_MS = 86400_000;

export { canReplyPrivately } from "./outbound";

const CATEGORY_AR: Record<string, string> = {
  complaint: "شكوى",
  job_request: "طلب شغل",
  question: "سؤال",
  faq: "سؤال متكرر",
  praise: "مدح",
  spam: "سبام",
  other: "حاجة تانية",
};

/** An event that is safely in the database, ready to be worked on. */
export type StoredEvent =
  | { skipped: "unknown account" | "no workspace" | "duplicate" }
  | { skipped?: undefined; ws: WorkspaceRow; channel: ChannelRow; conv: ConversationRow; msg: MessageRow; ev: IncomingEvent };

/**
 * First half of handling an event: writes it down, nothing else. If this throws, the
 * event is not stored and must be delivered (or read) again.
 */
export async function storeEvent(ev: IncomingEvent): Promise<StoredEvent> {
  const channel = await findChannel(ev.platform, ev.accountId);
  if (!channel) return { skipped: "unknown account" };
  const ws = await getWorkspace(channel.workspace_id);
  if (!ws) return { skipped: "no workspace" };
  const comment = ev.type === "comment";
  const conv = await getOrCreateConversation({
    workspace_id: ws.id,
    channel_id: channel.id,
    platform: channel.platform,
    kind: ev.type,
    // Replies to a comment join the top comment's thread.
    thread_key: comment ? (ev.parentId ?? ev.externalId) : ev.contactId,
    contact_id: comment ? ev.authorId : ev.contactId,
    contact_name: comment ? ev.authorName : null,
    post_id: comment ? ev.postId : null,
  });
  const msg =
    ev.type === "message" && ev.fromPage
      ? await insertMessage({
          conversation_id: conv.id,
          workspace_id: ws.id,
          direction: "out",
          sent_by: "owner",
          external_id: ev.messageId,
          text: ev.text,
          author_name: channel.name,
          created_at: ev.createdAt,
        })
      : await recordInbound(conv.id, {
          external_id: ev.type === "comment" ? ev.externalId : ev.messageId,
          text: ev.text,
          author_name: ev.type === "comment" ? ev.authorName : conv.contact_name,
          created_at: ev.createdAt,
        });
  if (!msg) return { skipped: "duplicate" }; // includes the echo of a reply sent from Skedix
  return { ws, channel, conv, msg, ev };
}

/** Second half: classify, draft, maybe reply. If it is cut off, recoverClaims finds the conversation. */
export async function processEvent(stored: StoredEvent) {
  if (stored.skipped !== undefined) return stored;
  const { ws, channel, conv, msg, ev } = stored;
  return ev.type === "comment" ? handleComment(ws, channel, conv, msg, ev) : handleMessage(ws, channel, conv, msg, ev);
}

/** Stores an event and works on it. Unknown accounts are skipped. */
export async function handleEvent(ev: IncomingEvent) {
  return processEvent(await storeEvent(ev));
}

/** Marks a conversation that waits in the backlog queue (old comments imported in bulk). */
export const BACKLOG = "backlog";
/** Prefix of a queued comment a run is answering right now; the claim time follows it. */
export const WORKING = "auto: working since ";

/**
 * Puts back in the queue comments a crashed run claimed more than 5 minutes ago, and
 * comments and messages left "new" with no decision (the run was cut off) for 5 minutes.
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
export async function queueComment(ws: WorkspaceRow, channel: ChannelRow, ev: IncomingComment, reason: string = BACKLOG): Promise<boolean> {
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
  const msg = await recordInbound(conv.id, { external_id: ev.externalId, text: ev.text, author_name: ev.authorName, created_at: ev.createdAt }, reason);
  if (msg && ev.pageReplies?.length) await markAnsweredOnPlatform(ws, channel, conv, ev.pageReplies);
  return Boolean(msg);
}

/**
 * Works through queued old comments on one channel: quick replies within their
 * hourly limit, empty comments closed, and at most `maxAi` comments sent to the agent.
 * Private messages whose processing was cut off come first; the comment rules don't
 * apply to them, and they always end as a draft.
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
      closed++;
      continue;
    }
    const rule = isComment ? matchQuickReply(msg.text, brand.quickReplies) : null;
    const wordless = isComment && isWordless(msg.text, brand.skip);
    if (rule && quickLeft <= 0) continue; // waits for next hour's allowance
    if (!rule && !wordless && ai >= maxAi) continue;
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
    if (wordless) {
      await updateConversation(conv.id, { status: "done", decision_reason: "auto: no words to answer" });
      closed++;
      continue;
    }
    await updateConversation(conv.id, { decision_reason: null });
    // Old comments never get an automatic AI reply: they wait for the owner's approval.
    ai++;
    // A failure is already recorded on the conversation; it must not hold up the rest of the queue.
    await processConversation({ ...ws, auto_reply_enabled: false }, channel, conv, msg).catch((err) =>
      console.error(`[backlog] conversation ${conv.id} failed:`, err),
    );
  }
  return { quick, ai, closed };
}

async function handleComment(ws: WorkspaceRow, channel: ChannelRow, conv: ConversationRow, msg: MessageRow, ev: IncomingComment) {
  // Already answered on the platform (by the owner or a Business Suite automation): no draft, no alert.
  if (ev.pageReplies?.length) {
    await markAnsweredOnPlatform(ws, channel, conv, ev.pageReplies);
    return { status: "answered_on_platform" as const };
  }
  return processConversation(ws, channel, { ...conv, last_inbound_at: ev.createdAt, decision_reason: null }, msg);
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

async function handleMessage(ws: WorkspaceRow, channel: ChannelRow, conv: ConversationRow, msg: MessageRow, ev: IncomingMessage) {
  if (ev.fromPage) {
    // A reply we weren't sure about may be this very one.
    if (await settleFromPlatform(ws, channel, conv.id, [{ id: ev.messageId, text: ev.text }])) return { status: "echo" as const };
    // The owner answered from Facebook or Instagram directly: nothing left to do here.
    const draft = await pendingDraft(conv.id);
    if (draft) await updateDraft(draft.id, { status: "rejected", decided_at: new Date().toISOString() });
    await updateConversation(conv.id, { last_message_at: ev.createdAt, last_message_text: ev.text, status: "replied" });
    return { status: "echo" as const };
  }
  if (!conv.contact_name) {
    const name = await getSenderName(channel, ev.contactId);
    if (name) {
      await updateConversation(conv.id, { contact_name: name });
      conv.contact_name = name;
    }
  }
  return processConversation(ws, channel, { ...conv, last_inbound_at: ev.createdAt, decision_reason: null }, msg);
}

/**
 * The agent's workflow for one new inbound message. The code controls every
 * step; the model only classifies and drafts. Nothing is sent unless the policy says so.
 * One run at a time holds the message; a run that is cut off leaves an expired lease behind.
 * If the owner answers or closes the conversation meanwhile, the run gives way.
 * `draftOnly`: the owner asked for a draft, so nothing is sent and no fixed rule applies.
 */
export async function processConversation(
  ws: WorkspaceRow,
  channel: ChannelRow,
  conv: ConversationRow,
  msg: MessageRow,
  o: { draftOnly?: boolean } = {},
) {
  if (!(await claimMessage(msg, SEND_LEASE_MS))) return { status: "in_progress" as const };
  try {
    if (await blockedByEarlierSend(ws, channel, conv, msg)) return { status: "earlier_send" as const };
    const start = await getConversation(conv.id);
    if (!o.draftOnly && settledByOwner(start)) return { status: "answered" as const };
    return await runAgent(ws, channel, { ...conv, ...start, decision_reason: conv.decision_reason }, msg, ownerWatch(start), o.draftOnly ?? false);
  } finally {
    await releaseMessage(msg.id).catch((err) => console.error("[agent] lease not released:", err));
  }
}

const CLOSED_BY_OWNER = ["handled by owner", "spam by owner", "hidden as spam by owner"];
const settledByOwner = (c: ConversationRow) => c.status === "replied" || CLOSED_BY_OWNER.includes(c.decision_reason ?? "");

/** Tells whether the owner answered (here or in the Meta apps) or closed the conversation since this call. */
function ownerWatch(start: ConversationRow): () => Promise<boolean> {
  const since = new Date().toISOString();
  return async () => {
    const now = await getConversation(start.id);
    const changed = now.status !== start.status || now.last_message_at !== start.last_message_at || now.decision_reason !== start.decision_reason;
    return (changed && settledByOwner(now)) || ownerRepliedSince(start.id, since);
  };
}

/** The words an automatic reply may use: the approved faq answer as written, or one of the owner's thanks. */
function approvedText(brand: BrandProfile, cls: Classification, name: string | null): string | null {
  if (cls.category === "faq") return verifiedAnswer(brand, cls.faqId);
  const thanks = brand.praiseReplies.filter((r) => r.trim());
  return cls.category === "praise" && thanks.length ? personalizeReply(pick(thanks), name) : null;
}

/** A name with a link or a contact in it is never repeated in public. */
const publicName = (name: string | null) => (name && findLinks(name).length ? null : name);

async function runAgent(
  ws: WorkspaceRow,
  channel: ChannelRow,
  conv: ConversationRow,
  msg: MessageRow,
  ownerActed: () => Promise<boolean>,
  draftOnly: boolean,
) {
  const brand = brandOf(ws);
  if (conv.kind === "comment" && !draftOnly) {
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

    if (await ownerActed()) return { status: "answered" as const };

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

    const decision = decide(cls, brand, {
      autoReplyEnabled: ws.auto_reply_enabled && !draftOnly,
      autoRepliesLastHour: await countAutoRepliesSince(ws.id, new Date(Date.now() - 3600_000).toISOString()),
      text: msg.text,
      aiMayCloseSpam: brand.spam.useAi,
    });

    // The model chooses the category; the words that go out by themselves are the owner's.
    let reason = decision.reason;
    if (decision.action === "auto_reply") {
      const text = approvedText(brand, cls, publicName(msg.author_name ?? conv.contact_name));
      const blocked = text ? violatesBrand(text, brand, text) : null;
      if (text) {
        const draft = await insertDraft({ conversation_id: conv.id, message_id: msg.id, text, model: "approved-text", confidence: 1 });
        if (!blocked) {
          const out = await sendOnce({
            ws, channel, conv, target: msg, kind: "auto_reply", key: autoKey(msg.id), text, draftId: draft.id,
            stillWanted: async () => !(await ownerActed()),
          });
          if (out.status === "sent") return { status: "auto_replied" as const };
          if (out.status === "unknown") return { status: "unknown" as const };
          if (out.status === "superseded" || (await ownerActed())) {
            await updateDraft(draft.id, { status: "rejected", decided_at: new Date().toISOString() });
            return { status: "answered" as const };
          }
        }
        await updateConversation(conv.id, {
          status: "pending_approval",
          decision_reason: `held: ${blocked ?? "another reply is unsettled, or this was answered automatically before"}`,
        });
        return { status: "pending_approval" as const };
      }
      reason = "no approved words to answer with";
    }

    const examples = (await listEditedReplies(ws.id)).map((r) => ({ draft: r.text, final: r.final_text }));
    const reply = await draftReply(brand, input, cls, examples);
    if (await ownerActed()) return { status: "answered" as const };
    const verified = cls.category === "faq" ? (verifiedAnswer(brand, cls.faqId) ?? "") : "";
    const doubt = violatesBrand(reply.data.reply, brand, verified);
    await insertDraft({
      conversation_id: conv.id,
      message_id: msg.id,
      text: reply.data.reply,
      model: reply.model,
      confidence: reply.data.confidence,
    });
    await updateConversation(conv.id, { status: "pending_approval", decision_reason: doubt ? `held: ${doubt}` : reason });
    return { status: "pending_approval" as const };
  } catch (err) {
    // An "error" is tried again tomorrow, so it must not replace what the owner did.
    if (await ownerActed().catch(() => false)) return { status: "answered" as const };
    await updateConversation(conv.id, { status: "error", error: String(err) }).catch(() => {});
    throw err;
  }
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
  const name = publicName(msg.author_name ?? conv.contact_name);
  const ownerActed = ownerWatch(conv);
  const texts = rule.replies.filter((r) => r.trim()).map((r) => personalizeReply(r, name));
  // Contact links and unsafe links need a person, unless the owner put them in the allowed links.
  const safe = texts.filter((t) => !restrictedLink(t, brand.spam.allowedLinks));
  const text = pick(safe.length ? safe : texts);
  if (!safe.length) {
    await insertDraft({ conversation_id: conv.id, message_id: msg.id, text, model: "quick-reply", confidence: 1 });
    await updateConversation(conv.id, {
      status: "pending_approval", error: null, decision_reason: `held: quick reply has a restricted link (${restrictedLink(text, brand.spam.allowedLinks)?.raw})`,
    });
    return { status: "pending_approval" as const, rule: rule.id };
  }
  const sentLastHour = await countAutoRepliesSince(ws.id, new Date(Date.now() - 3600_000).toISOString(), "quick_reply");
  if (sentLastHour >= brand.quickReplyMaxPerHour) {
    // Over the hourly limit: queue it; the sync sends it when the allowance frees up.
    await updateConversation(conv.id, { status: "new", decision_reason: BACKLOG });
    return { status: "queued" as const, reason: "quick reply limit" };
  }
  try {
    const out = await sendOnce({ ws, channel, conv, target: msg, kind: "quick_reply", key: autoKey(msg.id), text, stillWanted: async () => !(await ownerActed()) });
    if (out.status === "sent") return { status: "auto_replied" as const, rule: rule.id };
    if (out.status === "unknown") return { status: "unknown" as const };
    if (out.status === "superseded") return { status: "answered" as const };
    // Answered before (the owner reopened it), or another reply is unsettled: a person decides.
    await insertDraft({ conversation_id: conv.id, message_id: msg.id, text, model: "quick-reply", confidence: 1 });
    await updateConversation(conv.id, { status: "pending_approval", error: null, decision_reason: `held: ${out.status === "busy" ? "another reply is unsettled" : "already answered automatically"}` });
    return { status: "pending_approval" as const, rule: rule.id };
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
export async function sendOwnerReply(ws: WorkspaceRow, conversationId: string, text: string, draftId?: string, actor: string | null = null) {
  const conv = await getConversation(conversationId);
  if (conv.workspace_id !== ws.id) throw new Error("Not found");
  const body = text.trim();
  if (!body) throw new Error("الرد فاضي");
  const channel = await getChannel(conv.channel_id);
  const draft = draftId ? await getDraft(draftId) : null;
  if (draft && (draft.conversation_id !== conv.id || draft.status !== "pending")) throw new Error("المسودة دي اتعاملت خلاص");

  const target = await lastInboundMessage(conv.id);
  try {
    // Two people (or two clicks) approving at once: the database lets one through.
    const out = await sendOnce({
      ws, channel, conv, target, kind: "owner_reply", text: body, draftId: draft?.id, actor,
      key: draft ? draftKey(draft.id) : textKey(conv.id, target?.id ?? null, body),
      stillWanted: draft ? async () => (await getDraft(draft.id)).status === "pending" : undefined,
    });
    if (out.status === "unknown") throw new UnknownSendError();
    if (out.status === "superseded") throw new SendConflictError("المسودة دي اتغيرت أو اتقفلت. حدّث الصفحة وشوف آخر نسخة.");
    if (out.status === "already_sent") throw new SendConflictError("الرد ده اتبعت قبل كده");
    if (out.status === "busy") throw new SendConflictError("فيه رد تاني في المحادثة دي بيتبعت أو لسه مش متأكدين منه. افتحها وشوف حصل إيه.");
    return { ok: true as const, id: out.id };
  } catch (err) {
    if (err instanceof SendConflictError) throw err;
    if (conv.kind === "comment" && isGoneError(err)) {
      if (draft) await updateDraft(draft.id, { status: "rejected", error: String(err), decided_at: new Date().toISOString() });
      await updateConversation(conv.id, { status: "ignored", error: null, decision_reason: "comment deleted on the platform" });
      throw new CommentGoneError();
    }
    if (draft) await updateDraft(draft.id, { status: "failed", error: String(err) });
    throw err;
  }
}

/** The owner settles a reply whose outcome is unknown (see outbound.ts). */
export async function settleUnknownSend(ws: WorkspaceRow, conversationId: string, how: Resolution, actor: string | null) {
  const conv = await getConversation(conversationId);
  if (conv.workspace_id !== ws.id) throw new Error("Not found");
  return resolveUnknown(ws, await getChannel(conv.channel_id), conv, how, actor);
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
  return processConversation({ ...ws, auto_reply_enabled: false }, channel, conv, msg, { draftOnly: true });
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
      // One worker takes it; if that one is cut off, the conversation is "new" and gets recovered.
      if (!(await claimStatus(conv.id, "error", { status: "new", decision_reason: null }))) continue;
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
