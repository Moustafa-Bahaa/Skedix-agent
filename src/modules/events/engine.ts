import { markAnsweredOnPlatform, processInbound, retryLater } from "@/lib/agent";
import { findChannel, findOwnChannel, getOrCreateConversation, getWorkspace, insertMessage, knownMessageIds, listChannels, recordInbound } from "@/lib/db";
import {
  failIntake,
  failProcessing,
  findUnfinishedEvent,
  finishEvent,
  linkEvent,
  listResumable,
  loggedEventIds,
  markInterrupted,
  recordRejected,
  retakeEvent,
  takeEvent,
} from "@/lib/event-log";
import { brandOf, matchesAutomation } from "@/lib/brand";
import { isScopeFailure, recordMessage, versioned } from "@/lib/message-work";
import { observing } from "@/lib/processing-mode";
import { REASON } from "@/modules/conversations/rules";
import { enqueueQuietly } from "@/modules/jobs/queue";
import { AppError, DatabaseError } from "@/shared/errors";
import { inTrace, log } from "@/shared/log";
import type { ChannelRow, ConversationRow, EventRow, IncomingComment, IncomingEvent, InvalidEvent, MessageRow, WorkspaceRow } from "@/shared/types";
import { invalidReason, normalize, NormalizedEventSchema, type EventSource, type NormalizedEvent } from "./event";
import { isDeletedMessageFailure, MAX_ATTEMPTS } from "./failures";

/**
 * The one way in for comments and private messages, from the webhook, the sync and imports:
 *
 *   adapter (lib/meta/adapters) -> normalize -> validate -> take once -> inbox -> dispatch
 *
 * An event is written to the event log before anything else happens to it. The unique key
 * there lets exactly one run take it. The engine itself never replies to anyone: it hands
 * the event to the agent (lib/agent.ts), or leaves it in the queue.
 *
 * Who tries again: a job (modules/jobs), "process_event" until the event is in the inbox and
 * "run_agent" after that. If even the job could not be written, the sync finds the event
 * (resumeEvents), and the daily run finds the conversation (retryFailed).
 */

export type Received =
  | { skipped: "unknown account" | "no workspace" | "invalid" | "duplicate" | "deleted" | "late" }
  | { skipped?: undefined; row: EventRow; ws: WorkspaceRow; channel: ChannelRow; conv: ConversationRow; msg: MessageRow; event: NormalizedEvent };

interface Place {
  ws: WorkspaceRow;
  channel: ChannelRow;
}

/** The connected channel an event is for, and its workspace, as they are right now. */
async function placeOf(platform: ChannelRow["platform"], accountId: string): Promise<Place | "unknown account" | "no workspace"> {
  const channel = await findChannel(platform, accountId);
  if (!channel) return "unknown account"; // nobody here connected it: nothing of theirs is kept
  const ws = await getWorkspace(channel.workspace_id);
  return ws ? { ws, channel } : "no workspace";
}

/**
 * First half: the event is checked, written down once, and put in the inbox. If this throws,
 * it is not in the inbox: the caller must not treat it as received. With `queue`, the
 * conversation waits there under that reason instead of being worked on now.
 */
export async function receive(ev: IncomingEvent, source: EventSource, o: { place?: Place; queue?: string } = {}): Promise<Received> {
  const place = o.place ?? (await placeOf(ev.platform, ev.accountId));
  if (typeof place === "string") return { skipped: place };
  const event = normalize(ev, place.channel);
  const reason = invalidReason(event);
  if (reason) {
    await recordRejected(place.channel, source, { platform: ev.platform, accountId: ev.accountId, type: ev.type, externalId: event.externalId || null, reason, raw: ev.raw }).catch((err) => {
      if (!isDeletedMessageFailure(err)) throw err;
    });
    log.error(`[events] rejected ${ev.platform} ${ev.type}: ${reason}`);
    return { skipped: "invalid" };
  }
  const row = await takeEvent(event, source, ev.raw).catch((err) => {
    if (isDeletedMessageFailure(err)) return "deleted" as const;
    throw err;
  });
  if (row === "deleted") return { skipped: "deleted" };
  log.info(row ? "[events] received" : "[events] duplicate", { event_id: row?.id, workspace: place.ws.id, platform: ev.platform, type: ev.type, from: source, queue: o.queue });
  return row ? intoInbox(place, row, event, o.queue) : { skipped: "duplicate" };
}

/** Creates (or finds) the conversation and stores the message. Safe to repeat. */
async function intoInbox({ ws, channel }: Place, row: EventRow, event: NormalizedEvent, queue?: string): Promise<Received> {
  const store = async () => {
    const conv = await getOrCreateConversation({
      workspace_id: ws.id,
      channel_id: channel.id,
      platform: channel.platform,
      kind: event.type,
      thread_key: event.threadKey,
      contact_id: event.contactId,
      contact_name: event.type === "comment" ? event.sender.name : null,
      post_id: event.postId,
    });
    // A page that moved between workspaces still has its old threads: they stay with the old one.
    if (conv.workspace_id !== ws.id) throw new AppError(409, "the conversation belongs to the workspace this channel was in before");
    const inbound = { external_id: event.externalId, text: event.content, author_name: event.type === "comment" ? event.sender.name : conv.contact_name, created_at: event.occurredAt };
    if (event.direction === "in" && versioned(conv)) {
      const r = await recordMessage(conv, inbound, queue ?? null);
      return { conv, msg: r?.msg ?? null, late: r?.late ?? false };
    }
    const msg =
      event.direction === "out"
        ? await insertMessage({
            conversation_id: conv.id,
            workspace_id: ws.id,
            direction: "out",
            sent_by: "owner",
            external_id: event.externalId,
            text: event.content,
            author_name: channel.name,
            created_at: event.occurredAt,
          })
        : await recordInbound(conv.id, inbound, queue ?? null);
    return { conv, msg, late: false };
  };
  let conv: ConversationRow;
  let msg: MessageRow | null;
  let late: boolean;
  try {
    ({ conv, msg, late } = await store().catch(async (err) => {
      if (!isScopeFailure(err)) throw err;
      // The page may be changing hands. If it is still this workspace's, once more; after that it waits like any other trouble with the database.
      const now = await findOwnChannel(ws.id, channel.id);
      if (!now || now.moved_at) throw err;
      return store().catch((again) => { throw isScopeFailure(again) ? new DatabaseError("the connection was changing", "40001") : again; });
    }));
  } catch (err) {
    if (isDeletedMessageFailure(err)) {
      await finishEvent(row.id, "message deleted");
      return { skipped: "deleted" };
    }
    const next = await failIntake(row, err);
    if (next) await enqueueQuietly({ workspaceId: ws.id, type: "process_event", payload: { eventId: row.id }, runAt: new Date(next) });
    throw err;
  }
  if (!msg) {
    // In the inbox already: stored before the event log existed, the echo of a reply sent from
    // Skedix, or a run cut off right here (then the queue picks its conversation up).
    await finishEvent(row.id, "already in the inbox", { conversation_id: conv.id });
    return { skipped: "duplicate" };
  }
  const link = { conversation_id: conv.id, message_id: msg.id };
  if (late) {
    // Older than what is in the chat already: kept, and nobody starts working on it by itself.
    await finishEvent(row.id, "arrived late", link);
    return { skipped: "late" };
  }
  if (queue) await finishEvent(row.id, "queued", link);
  else await linkEvent(row.id, link).catch((err) => log.error(`[events] ${row.id} not linked:`, err));
  return { row, ws, channel, conv, msg, event };
}

/** Second half: the agent handles it, and the event log keeps how that ended. */
export async function dispatch(r: Received): Promise<{ status?: string; skipped?: string }> {
  if (r.skipped !== undefined) return r;
  return inTrace({ workspace: r.ws.id }, () => process(r));
}

async function process(r: Extract<Received, { row: EventRow }>): Promise<{ status?: string }> {
  try {
    const out = await processInbound(r.ws, r.channel, r.conv, r.msg, r.event);
    await finishEvent(r.row.id, out.status, { conversation_id: r.conv.id, message_id: r.msg.id });
    log.info("[events] finished", { event_id: r.row.id, conversation: r.conv.id, outcome: out.status });
    return out;
  } catch (err) {
    if (isDeletedMessageFailure(err)) {
      await finishEvent(r.row.id, "message deleted");
      return { status: "deleted" };
    }
    await failProcessing(r.row.id, err);
    await retryLater(r.ws, r.conv.id, r.msg.id, err);
    throw err;
  }
}

export async function handleEvent(ev: IncomingEvent, source: EventSource = "webhook") {
  return dispatch(await receive(ev, source));
}

/** Comments a Business Suite automation answers get their time first; the rest join the queue. */
const queueFor = (ws: WorkspaceRow, type: IncomingEvent["type"], text: string) =>
  type === "comment" && matchesAutomation(text, brandOf(ws).skip.keywords) ? REASON.waitingAutomation : REASON.backlog;

/**
 * Stores a comment in the queue without running the agent. The sync works through the queue
 * a few at a time (processBacklog), so hundreds of comments don't turn into hundreds of AI
 * calls or replies in one go. Returns false if it was known, or not valid.
 * Observe mode has no such calls: the comment goes to the owner at once, and the queue stays empty.
 */
export async function enqueue(ev: IncomingComment, source: EventSource, place: Place, queue: string = queueFor(place.ws, ev.type, ev.text)): Promise<boolean> {
  const observe = observing();
  const r = await receive(ev, source, { place, ...(observe ? {} : { queue }) });
  if (r.skipped !== undefined) return false;
  if (observe) {
    // It is stored: if this fails, recoverClaims finds the conversation.
    await dispatch(r).catch((err) => log.error(`[events] ${r.row.id} stored, not handed over:`, err));
    return true;
  }
  await closeIfAnswered(r);
  return true;
}

/** A queued comment the account had already answered on the platform needs nothing more. */
async function closeIfAnswered(r: Extract<Received, { row: EventRow }>) {
  if (!r.event.ownReplies) return;
  await markAnsweredOnPlatform(r.ws, r.channel, r.conv, r.event.ownReplies);
  await finishEvent(r.row.id, "answered_on_platform");
}

/** Something an adapter could not read as an event: kept in the log of the channel it came to. */
export async function reject(bad: InvalidEvent, source: EventSource) {
  const place = await placeOf(bad.platform, bad.accountId);
  log.error(`[events] rejected ${bad.platform} ${bad.type}: ${bad.reason}`);
  if (typeof place !== "string") await recordRejected(place.channel, source, bad).catch((err) => {
    if (!isDeletedMessageFailure(err)) throw err;
  });
}

/** Which of these comments were taken in before, whatever became of them. */
export async function seenComments(channel: ChannelRow, ids: string[]): Promise<Set<string>> {
  const [logged, stored] = await Promise.all([loggedEventIds(channel.id, "comment", ids), knownMessageIds(channel.workspace_id, ids)]);
  return new Set([...logged, ...stored]);
}

/** Takes one unfinished event again and puts it in the queue. */
async function resumeOne({ ws, channel }: Place, old: EventRow): Promise<"resumed" | "taken" | "gave up" | "known"> {
  const row = await retakeEvent(old).catch((err) => {
    if (isDeletedMessageFailure(err)) return "deleted" as const;
    throw err;
  });
  if (row === "deleted") return "known";
  if (!row) return "taken";
  const read = NormalizedEventSchema.safeParse(row.event);
  if (!read.success || row.attempts > MAX_ATTEMPTS) {
    await failIntake(row, new AppError(422, read.success ? "cut off too many times" : "the stored event can't be read"));
    return "gave up";
  }
  const event = read.data;
  const queued = event.direction === "in" && !observing();
  const r = await intoInbox({ ws, channel }, row, event, queued ? queueFor(ws, event.type, event.content) : undefined);
  if (r.skipped !== undefined) return "known";
  if (!queued) await dispatch(r); // the owner's own message, which only closes the conversation; or observe mode, as in enqueue
  else await closeIfAnswered(r);
  return "resumed";
}

/** The "process_event" job. */
export async function resumeEvent(ws: WorkspaceRow, eventId: string): Promise<string> {
  const e = await findUnfinishedEvent(ws.id, eventId);
  if (!e) return "finished already";
  if (e === "busy") throw new Error("someone is on this event");
  const channel = await findOwnChannel(ws.id, e.channel_id);
  return channel?.status === "active" ? resumeOne({ ws, channel }, e) : "the channel is not connected";
}

/**
 * Finishes events that were written down but never reached the inbox, because the database
 * failed or the run was cut off. They join the queue. Sends nothing.
 */
export async function resumeEvents(ws: WorkspaceRow, channel: ChannelRow, deadline: number): Promise<{ resumed: number; interrupted: number }> {
  const interrupted = await markInterrupted(channel.id);
  let resumed = 0;
  for (const old of await listResumable(channel)) {
    if (Date.now() > deadline) break;
    try {
      if ((await resumeOne({ ws, channel }, old)) === "resumed") resumed++;
    } catch (err) {
      log.error(`[events] ${old.id} still can't be stored:`, err);
    }
  }
  return { resumed, interrupted };
}

/** Daily safety net, in case the sync's scheduler doesn't run. */
export async function resumeWorkspaceEvents(ws: WorkspaceRow, deadline: number) {
  const total = { resumed: 0, interrupted: 0 };
  for (const ch of await listChannels(ws.id)) {
    if (ch.status !== "active") continue;
    const r = await resumeEvents(ws, ch, deadline);
    total.resumed += r.resumed;
    total.interrupted += r.interrupted;
  }
  return total;
}
