import { messageLifecycleConfig } from "@/config";
import { REASON } from "@/modules/conversations/rules";
import { enqueue, handleEvent, receive, resumeEvents, seenComments } from "@/modules/events/engine";
import { classifyFailure, type Failure } from "@/modules/events/failures";
import { platformOf } from "@/modules/integrations";
import { PlatformError } from "@/shared/errors";
import { log, reason } from "@/shared/log";
import type { ChannelRow, IncomingComment, SyncGap, WorkspaceRow } from "@/shared/types";
import { processBacklog, releaseWaiting } from "./agent";
import { listAllWorkspaces, logAction, listChannels, listOpenComments, saveSync, updateChannel, updateConversation } from "./db";
import { restingChannels } from "./job-store";
import { recoverHides } from "./moderation";
import { markAnsweredOnPlatform, recoverSends } from "./outbound";
import { excludedPeople } from "./recovery-store";

/**
 * Comment sync: reads new comments from the Graph API and runs each one through
 * the agent, exactly like a webhook event. It keeps the inbox complete while Meta
 * only sends webhooks for people with a role on the app (unpublished app).
 * Runs only as a job (modules/jobs), whoever asked for it: the database lets one run at a time in a workspace.
 * If two ever overlapped, a comment already stored is skipped before the agent sees it.
 */

/** How far back the first run of a new channel looks. Older comments are left out. */
export const FIRST_RUN_LOOKBACK_MS = 15 * 60_000;
/** Comments handled per channel per run; the rest wait for the next run. */
export const MAX_PER_RUN = 15;

/**
 * With more new comments than this, only the first ones are worked on at once. The rest are
 * stored straight into the queue, so that none is lost while the page is busy. (Queued
 * comments get quick replies as usual; anything the agent writes waits for approval.)
 */
export const BURST = 60;

/**
 * Each run reads this far behind the cursor again. Meta can show a comment a little after
 * its own timestamp; what is already stored is skipped by id.
 */
export const OVERLAP_MS = 2 * 60_000;

export interface SyncResult {
  channel: string;
  found: number;
  handled: number;
  /** Comments that could not be stored this time. The cursor waits for them. */
  failed?: number;
  /** Stretches of older comments still to be read (see SyncGap). */
  gaps?: number;
  /** Waiting threads closed because the account answered them outside Skedix. */
  closed?: number;
  /** Old imported comments worked through this run. */
  backlog?: { quick: number; ai: number; closed: number };
  /** Events an earlier run had written down but not finished. */
  events?: { resumed: number; interrupted: number };
  error?: string;
  /** The same error, for whoever decides when to try again. */
  failure?: Failure;
}

/** Open threads this recent are checked for answers written outside Skedix. */
const OPEN_WINDOW_MS = 7 * 86400_000;

/**
 * Closes waiting comment threads the account already answered in the Meta apps or by automation.
 * `untouched`: only those that Skedix is about to work on by itself, which every sync looks at.
 */
export async function closeAnsweredElsewhere(ws: WorkspaceRow, ch: ChannelRow, untouched = false): Promise<number> {
  const open = await listOpenComments(ch.id, new Date(Date.now() - OPEN_WINDOW_MS).toISOString(), untouched);
  if (!open.length) return 0;
  const { replies, gone, unread, failure } = await platformOf(ch).ownReplies(ch, open.map((c) => c.thread_key));
  let closed = 0;
  for (const conv of open) {
    if (gone.includes(conv.thread_key)) {
      // Deleted by its author (or removed by Meta): nothing left to answer.
      await updateConversation(conv.id, { status: "ignored", error: null, decision_reason: REASON.deletedOnPlatform });
      closed++;
      continue;
    }
    const since = conv.last_inbound_at ?? conv.created_at;
    const after = (replies.get(conv.thread_key) ?? []).filter((r) => r.createdAt >= new Date(since).toISOString());
    if (!after.length) continue;
    await markAnsweredOnPlatform(ws, ch, conv, after);
    closed++;
  }
  // One thread that can't be read is normal. These two concern every call to come.
  if (failure?.rateLimited || (failure?.permission && unread.length === open.length)) throw failure;
  return closed;
}

/**
 * Where the next read starts: one second before the newest stored comment, but never past
 * one that is not stored yet. Exported for tests.
 */
export function nextCursor(prev: string, storedAt: string[], now: number, missingAt: string[] = []): string {
  if (!storedAt.length) return prev;
  // One second back: Meta timestamps have second precision, so a later comment from the
  // same second is still read (and duplicates are dropped by id).
  const ms = (xs: string[]) => xs.map((t) => new Date(t).getTime());
  const next = Math.min(Math.max(...ms(storedAt)) - 1000, now, ...ms(missingAt).map((t) => t - 1000));
  return next > new Date(prev).getTime() ? new Date(next).toISOString() : prev;
}

/** Stores comments in the queue without working on them. Returns how many could not be stored. */
async function storeQuietly(ws: WorkspaceRow, ch: ChannelRow, events: IncomingComment[], deadline = Infinity): Promise<number> {
  const known = await seenComments(ch, events.map((ev) => ev.externalId));
  const todo = events.filter((ev) => !known.has(ev.externalId));
  let missing = todo.length;
  for (let i = 0; i < todo.length && Date.now() < deadline; i += 8) {
    const res = await Promise.allSettled(
      todo.slice(i, i + 8).map((ev) => enqueue(ev, "sync", { ws, channel: ch })),
    );
    for (const r of res) {
      if (r.status === "fulfilled") missing--;
      else {
        const f = classifyFailure(r.reason);
        log.error("[sync] comment not stored", undefined, { workspace: ws.id, channel: ch.id, error_kind: f.kind, retryable: f.retryable });
      }
    }
  }
  return missing;
}

/**
 * How long a post may be refused, without one answer in between, before its gap is given up. "No such post" is also what
 * the platform says of one it hides for a while, or that we may not see right now: it doesn't prove that it was deleted.
 */
const REFUSED_MS = 7 * 86400_000;

/** Whether two lists of gaps say the same. The database writes times and the order of fields its own way. */
const sameGaps = (a: SyncGap[], b: SyncGap[]) => {
  const plain = (gs: SyncGap[]) => JSON.stringify(gs.map((g) => [g.post, g.after, Date.parse(g.since), g.one ?? false, g.listed ?? false, g.refused ? Date.parse(g.refused) : null]));
  return plain(a) === plain(b);
};

/** Reads on where earlier runs stopped. A page is left behind only once all of it is stored. `lost`: given up unread. */
async function readGaps(ws: WorkspaceRow, ch: ChannelRow, gaps: SyncGap[], deadline: number): Promise<{ left: SyncGap[]; lost: SyncGap[] }> {
  const left: SyncGap[] = [];
  const lost: SyncGap[] = [];
  for (const gap of gaps) {
    let g = gap;
    for (;;) {
      if (Date.now() > deadline) {
        left.push(g);
        break;
      }
      let page: { events: IncomingComment[]; next: string | null };
      try {
        page = await platformOf(ch).commentPage(ch, g.post, g.after, Date.parse(g.since));
      } catch (err) {
        const refused = err instanceof PlatformError && err.refused; // bad page marker, or no such post
        if (refused && g.after) {
          g = { ...g, after: null, one: undefined }; // start over; what is stored is skipped
          continue;
        }
        if (!refused) {
          left.push(g); // Meta is busy, a permission is missing, the connection died: next time, for as long as it takes
          break;
        }
        const from = g.refused ?? new Date().toISOString();
        (Date.now() - Date.parse(from) < REFUSED_MS ? left : lost).push({ ...g, refused: from });
        break;
      }
      g = { ...g, refused: undefined };
      const missing = await storeQuietly(ws, ch, page.events);
      if (missing && (g.one || missing === page.events.length)) {
        left.push(g);
        break;
      }
      if (missing) left.push({ ...g, one: true });
      if (g.one || !page.next) break;
      g = { ...g, after: page.next };
    }
  }
  return { left, lost };
}

/**
 * Reads and handles new comments. Progress is saved before the slow work, and again after it.
 *
 * The cursor only waits for comments of posts that are still listed. So the posts it speaks for are saved with it, and
 * one that has left the list since then becomes a gap: read from that cursor to its end, however many runs it takes.
 */
async function readComments(ws: WorkspaceRow, ch: ChannelRow, deadline: number) {
  const now = Date.now();
  const share = (part: number) => now + (deadline - now) * part;
  const since = ch.synced_at ?? new Date(now - FIRST_RUN_LOOKBACK_MS).toISOString();
  const readFrom = new Date(new Date(since).getTime() - OVERLAP_MS).toISOString();
  const { comments: found, gaps: newGaps, posts } = await platformOf(ch).newComments(ch, readFrom, share(0.35));
  const ids = found.map((ev) => ev.externalId);
  const known = await seenComments(ch, ids);
  const fresh = found.filter((ev) => !known.has(ev.externalId));
  const batch = fresh.slice(0, MAX_PER_RUN);
  const rest = fresh.length > BURST ? fresh.slice(MAX_PER_RUN) : [];
  if (rest.length) await storeQuietly(ws, ch, rest, share(0.55));
  const saved = ch.sync_gaps ?? [];
  const leftList = saved.filter((g) => g.listed && !posts.includes(g.post)).map((g): SyncGap => ({ post: g.post, after: null, since: readFrom }));
  const { left: gaps, lost } = await readGaps(ws, ch, [...saved.filter((g) => !g.listed), ...newGaps, ...leftList], share(0.7));

  // Progress is what the database holds now, not what this run believes it did.
  let stored = known;
  const save = async () => {
    if (fresh.length) stored = await seenComments(ch, ids);
    const at = (isStored: boolean) => found.filter((ev) => stored.has(ev.externalId) === isStored).map((ev) => ev.createdAt);
    const synced_at = nextCursor(since, at(true), now, at(false));
    const sync_gaps = [...gaps, ...posts.map((post): SyncGap => ({ post, after: null, since: synced_at, listed: true }))];
    if (synced_at === ch.synced_at && sameGaps(sync_gaps, ch.sync_gaps ?? [])) return true;
    return saveSync(ch, { synced_at, sync_gaps });
  };
  // Another run saved first: its progress stands, and this one's work is found as stored next time.
  const mine = await save();
  // Said once, by the run whose word stands: the comments behind this gap will not be looked for again.
  if (mine) for (const g of lost) log.warn("[sync] gap given up", { workspace: ws.id, channel: ch.id, post: g.post, read_from: g.since, refused_since: g.refused });

  let handled = 0;
  for (const ev of batch) {
    if (Date.now() > deadline) break;
    try {
      const r = await handleEvent(ev, "sync");
      // Space out replies sent without a person, so Meta doesn't read them as spam.
      if (r.status === "auto_replied") await new Promise((res) => setTimeout(res, 1500));
    } catch (err) {
      const f = classifyFailure(err);
      log.error("[sync] comment failed", undefined, { workspace: ws.id, channel: ch.id, error_kind: f.kind, retryable: f.retryable });
    }
    handled++;
  }
  if (mine && handled) await save();
  else if (fresh.length) stored = await seenComments(ch, ids);
  const failed = [...batch.slice(0, handled), ...rest].filter((ev) => !stored.has(ev.externalId)).length;
  return { found: found.length, handled: handled + rest.length, ...(failed ? { failed } : {}), ...(gaps.length ? { gaps: gaps.length } : {}) };
}

/**
 * Once, after a page came from another workspace: private messages of the last day that nobody
 * answered there. That workspace's copy stays closed to us, so they are read from the platform with our own
 * access. They join the queue and end as drafts. What the webhook brought already is known by its id.
 */
async function takeOverMessages(ws: WorkspaceRow, ch: ChannelRow) {
  if (!ch.messages_from) return;
  try {
    const found = await platformOf(ch).unansweredMessages(ch, ch.messages_from);
    // Someone whose data was deleted on request is not brought back with the page.
    const out = messageLifecycleConfig().on ? await excludedPeople(ch, [...new Set(found.map((ev) => ev.contactId))]) : new Set<string>();
    for (const ev of found.filter((e) => !out.has(e.contactId))) await receive(ev, "sync", { place: { ws, channel: ch }, queue: REASON.backlog });
  } catch (err) {
    if (!(err instanceof PlatformError && (err.permission || err.refused))) throw err; // it may work next time
    // The page didn't allow reading its messages: asking again won't help, and the owner can see why.
    await logAction(ws, "messages_not_taken_over", ch.id, { page: ch.name, error: err.message.slice(0, 300) });
  }
  await updateChannel(ch.id, { messages_from: null });
}

/** `all`: also looks for answers written outside Skedix in threads that wait for a person. As a job that is work of its own, every half hour. */
export async function syncChannel(ws: WorkspaceRow, ch: ChannelRow, deadline: number, all = true): Promise<SyncResult> {
  const label = ch.username ?? ch.name;
  // Each step stands alone: when Meta won't list comments, interrupted work is still recovered.
  const step = <T>(name: string, run: Promise<T>) =>
    run.catch((err) => {
      const f = classifyFailure(err);
      log.error("[sync] step failed", undefined, { step: name, workspace: ws.id, channel: ch.id, error_kind: f.kind, retryable: f.retryable });
      return undefined;
    });
  await step("send recovery", recoverSends(ws, ch, Date.now() + (deadline - Date.now()) * 0.2));
  await step("hide recovery", recoverHides(ws, ch, Date.now() + (deadline - Date.now()) * 0.1));
  const events = await step("event recovery", resumeEvents(ws, ch, Date.now() + (deadline - Date.now()) * 0.2));
  await step("messages take-over", takeOverMessages(ws, ch));
  let error: string | undefined;
  let failure: Failure | undefined;
  let lostAccess: string | null = null;
  const read = await readComments(ws, ch, deadline).catch((err) => {
    if (err instanceof PlatformError && err.permission) lostAccess = err.message.slice(0, 500);
    error = reason(err);
    failure = classifyFailure(err);
    log.error("[sync] read failed", undefined, { workspace: ws.id, channel: ch.id, error_kind: failure.kind, retryable: failure.retryable });
    return { found: 0, handled: 0 };
  });
  // The channel stays on (Meta may give the access back), but Settings says it must be connected again.
  if (lostAccess !== (ch.error ?? null) && (lostAccess || !error)) await step("channel note", updateChannel(ch.id, { error: lostAccess }));
  const closed = (await step("answered-check", closeAnsweredElsewhere(ws, ch, !all))) ?? 0;
  await step("release", releaseWaiting(ws, ch));
  // Also works the queue with whatever time is left. A dedicated run
  // (/api/cron/sync?only=backlog) adds throughput; claims keep runs from overlapping.
  const backlog = await step("backlog", processBacklog(ws, ch, deadline));
  return { channel: label, ...read, closed, backlog, ...(events?.resumed || events?.interrupted ? { events } : {}), ...(error ? { error, failure } : {}) };
}

/** Without the jobs table (see tick). A channel the platform asked us to leave alone is not read before its time. */
export async function syncWorkspace(ws: WorkspaceRow, deadline = Date.now() + 45_000): Promise<SyncResult[]> {
  const out: SyncResult[] = [];
  const resting = await restingChannels(ws.id).catch((err) => {
    const f = classifyFailure(err);
    log.error("[sync] resting channels not read", undefined, { workspace: ws.id, error_kind: f.kind, retryable: f.retryable });
    return new Set<string>();
  });
  for (const ch of await listChannels(ws.id)) {
    if (ch.status !== "active" || resting.has(ch.id)) continue;
    out.push(await syncChannel(ws, ch, deadline));
  }
  return out;
}

export async function syncAll(deadline = Date.now() + 50_000) {
  const out: Record<string, Omit<SyncResult, "failure">[]> = {};
  for (const ws of await listAllWorkspaces()) {
    if (Date.now() > deadline) break;
    // Only the worker needs the detailed Failure. The scheduler gets a fixed error kind.
    out[ws.slug] = (await syncWorkspace(ws, deadline)).map(({ failure, error, ...result }) => ({
      ...result, ...(error || failure ? { error: failure?.kind ?? "internal" } : {}),
    }));
  }
  return out;
}

/**
 * Only the queue: quick replies and drafts for queued comments, with the whole run's
 * time. Called by its own scheduler entry so a busy queue drains while the regular
 * sync keeps reading new comments.
 */
export async function drainBacklogAll(deadline = Date.now() + 52_000) {
  const out: Record<string, { channel: string; quick: number; ai: number; closed: number }[]> = {};
  for (const ws of await listAllWorkspaces()) {
    for (const ch of await listChannels(ws.id)) {
      if (ch.status !== "active" || Date.now() > deadline) continue;
      const r = await processBacklog(ws, ch, deadline, 8).catch((err) => {
        const f = classifyFailure(err);
        log.error("[backlog] channel failed", undefined, { workspace: ws.id, channel: ch.id, error_kind: f.kind, retryable: f.retryable });
        return { quick: 0, ai: 0, closed: 0 };
      });
      (out[ws.slug] ??= []).push({ channel: ch.username ?? ch.name, ...r });
    }
  }
  return out;
}
