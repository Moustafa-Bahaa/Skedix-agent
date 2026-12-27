import type { EventSource, NormalizedEvent } from "@/modules/events/event";
import { classifyFailure, nextAttempt, type Failure } from "@/modules/events/failures";
import { log } from "@/shared/log";
import { storable } from "@/shared/text";
import type { ChannelRow, EventRow, InvalidEvent } from "@/shared/types";
import { check, db } from "./db";

/** The inbound_events table (migration 0006): what came in, and what became of it. */

/** Longer than any route may run (300s): after this, whoever took the event is gone. */
export const EVENT_LEASE_MS = 6 * 60_000;
/** Rows are for tracing; the messages themselves stay in the inbox. */
const KEEP_DAYS = 30;
const MAX_RAW = 16_000;

const table = () => db().from("inbound_events");
const lease = () => new Date(Date.now() + EVENT_LEASE_MS).toISOString();
const nowIso = () => new Date().toISOString();

/** The raw payload as Postgres can store it, or a note when it is too big to keep. */
function rawJson(raw: unknown): unknown {
  if (raw === undefined) return null;
  const text = JSON.stringify(raw, (_k, v) => (typeof v === "string" ? storable(v) : v)) ?? "null";
  return text.length > MAX_RAW ? { omitted: `${text.length} characters` } : JSON.parse(text);
}

/**
 * Writes an event down and takes it. Null when it was taken before, unless that attempt
 * ended without reaching the inbox and its turn has come again.
 */
export async function takeEvent(event: NormalizedEvent, source: EventSource, raw: unknown): Promise<EventRow | null> {
  const res = await table()
    .insert({
      workspace_id: event.workspaceId,
      channel_id: event.channelId,
      platform: event.platform,
      type: event.type,
      external_id: event.externalId,
      source,
      event,
      raw: rawJson(raw),
      occurred_at: event.occurredAt,
      claimed_until: lease(),
    })
    .select("*")
    .single();
  if (res.error?.code !== "23505") return check(res) as EventRow;
  const before = check(
    await table().select("*").eq("channel_id", event.channelId).eq("type", event.type).eq("external_id", event.externalId).maybeSingle(),
  ) as EventRow | null;
  if (!before) return null;
  // A delivery that could not be read must not shut out a good copy of the same event.
  if (before.status === "rejected") {
    return retakeEvent(before, { workspace_id: event.workspaceId, source, event, raw: rawJson(raw), occurred_at: event.occurredAt, error: null, error_kind: null, retryable: true, processed_at: null });
  }
  return canResume(before) ? retakeEvent(before, { workspace_id: event.workspaceId, event }) : null;
}

const canResume = (e: EventRow, now = Date.now()) =>
  !e.message_id &&
  (e.status === "received" || (e.status === "failed" && e.retryable)) &&
  Date.parse(e.next_attempt_at) <= now &&
  (!e.claimed_until || Date.parse(e.claimed_until) < now);

/** Takes an unfinished event again. Null when another run got it first. */
export async function retakeEvent(e: EventRow, patch: Partial<EventRow> = {}): Promise<EventRow | null> {
  const rows = check(
    await table()
      .update({ ...patch, status: "received", attempts: e.attempts + 1, claimed_until: lease() })
      .eq("id", e.id)
      .eq("attempts", e.attempts)
      .eq("status", e.status)
      .is("message_id", null)
      .select("*"),
  ) as EventRow[];
  return rows[0] ?? null;
}

/** An event of the workspace that never reached the inbox, unless someone is on it right now. */
export async function findUnfinishedEvent(workspaceId: string, id: string): Promise<EventRow | "busy" | null> {
  const e = check(await table().select("*").eq("workspace_id", workspaceId).eq("id", id).is("message_id", null).in("status", ["received", "failed"]).eq("retryable", true).maybeSingle()) as EventRow | null;
  return e?.claimed_until && Date.parse(e.claimed_until) > Date.now() ? "busy" : e;
}

/** Events of a workspace's channel that never reached the inbox and may be tried again now. */
export async function listResumable(channel: ChannelRow, limit = 50): Promise<EventRow[]> {
  const rows = check(
    await table()
      .select("*")
      .eq("workspace_id", channel.workspace_id)
      .eq("channel_id", channel.id)
      .in("status", ["received", "failed"])
      .eq("retryable", true)
      .is("message_id", null)
      .lte("next_attempt_at", nowIso())
      .order("next_attempt_at")
      .limit(limit),
  ) as EventRow[];
  return rows.filter((e) => canResume(e));
}

/** The event is in the inbox: its conversation and message are known. */
export async function linkEvent(id: string, link: { conversation_id: string; message_id: string }) {
  check(await table().update({ ...link, status: "processing" }).eq("id", id));
}

const done = (result: string) => ({ status: "processed", result, error: null, error_kind: null, processed_at: nowIso(), claimed_until: null });
const failure = (f: Failure) => ({ status: "failed", error: storable(f.message), error_kind: f.kind, retryable: f.retryable, claimed_until: null });

/** Bookkeeping must never undo or hide the work itself, so these log instead of throwing. */
const quietly = (what: string, run: Promise<unknown>) => run.then(() => {}, (err) => log.error(`[events] ${what} not recorded:`, err));

export const finishEvent = (id: string, result: string, link: { conversation_id?: string; message_id?: string } = {}) =>
  quietly(`outcome of ${id}`, (async () => check(await table().update({ ...link, ...done(result) }).eq("id", id)))());

/** The event did not reach the inbox. It is tried again later, a limited number of times: returns when, or null. */
export async function failIntake(e: EventRow, err: unknown): Promise<string | null> {
  const f = classifyFailure(err);
  const next = f.retryable ? nextAttempt(e.attempts) : null;
  const patch = { ...failure({ ...f, retryable: Boolean(next) }), ...(next ? { next_attempt_at: next } : {}) };
  await quietly(`failure of ${e.id}`, (async () => check(await table().update(patch).eq("id", e.id)))());
  return next;
}

/** The agent failed on it. The conversation is marked "error" and has its own retry (retryFailed). */
export const failProcessing = (id: string, err: unknown) =>
  quietly(`failure of ${id}`, (async () => check(await table().update(failure(classifyFailure(err))).eq("id", id)))());

/** The same two outcomes for a later run (queue, daily retry), which knows the message only. */
export const settleMessageEvent = (messageId: string, result: string) =>
  quietly(`outcome of message ${messageId}`, (async () => check(await table().update(done(result)).eq("message_id", messageId)))());
export const failMessageEvent = (messageId: string, err: unknown) =>
  quietly(`failure of message ${messageId}`, (async () => check(await table().update(failure(classifyFailure(err))).eq("message_id", messageId)))());

/** Marks events whose run was cut off while the agent was on them; the queue picks up their conversations. */
export async function markInterrupted(channelId: string): Promise<number> {
  const rows = check(
    await table()
      .update(failure({ kind: "interrupted", retryable: true, message: "the run was cut off" }))
      .eq("channel_id", channelId)
      .eq("status", "processing")
      .lt("claimed_until", nowIso())
      .select("id"),
  ) as { id: string }[];
  return rows.length;
}

/** Keeps a trace of something that is not a valid event. Seen before: nothing to add. */
export async function recordRejected(channel: ChannelRow, source: EventSource, bad: InvalidEvent) {
  const id = bad.externalId && bad.externalId.length <= 1000 ? storable(bad.externalId) : null;
  const res = await table().insert({
    workspace_id: channel.workspace_id,
    channel_id: channel.id,
    platform: channel.platform,
    type: bad.type,
    external_id: id,
    source,
    status: "rejected",
    raw: rawJson(bad.raw),
    error: bad.reason,
    error_kind: "invalid",
    retryable: false,
    processed_at: nowIso(),
  });
  if (res.error?.code !== "23505") check(res);
}

/**
 * Which of these platform ids the event log already has on a channel. Webhook deliveries that
 * could not be read don't count: the sync may still read the same comment properly.
 */
export async function loggedEventIds(channelId: string, type: EventRow["type"], ids: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  for (let i = 0; i < ids.length; i += 200) {
    const rows = check(
      await table().select("external_id,status,source").eq("channel_id", channelId).eq("type", type).in("external_id", ids.slice(i, i + 200)),
    ) as Pick<EventRow, "external_id" | "status" | "source">[];
    rows.forEach((r) => (r.status === "rejected" && r.source === "webhook") || out.add(r.external_id as string));
  }
  return out;
}

/** What the platform sent with these messages, by message id. Kept as long as the event log is. */
export async function rawOfMessages(workspaceId: string, messageIds: string[]): Promise<Map<string, unknown>> {
  if (!messageIds.length) return new Map();
  const rows = check(await table().select("message_id,raw").eq("workspace_id", workspaceId).in("message_id", messageIds.slice(0, 200))) as Pick<EventRow, "message_id" | "raw">[];
  return new Map(rows.map((r) => [r.message_id as string, r.raw]));
}

/** Drops rows past their use. A message that comes in again after that is still recognized in the inbox. */
export async function purgeOldEvents(): Promise<void> {
  check(await table().delete().lt("created_at", new Date(Date.now() - KEEP_DAYS * 86400_000).toISOString()));
}
