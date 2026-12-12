import { handleEvent, markAnsweredOnPlatform, processBacklog, releaseWaiting } from "./agent";
import { listAllWorkspaces, listChannels, listOpenComments, updateChannel, updateConversation, type ChannelRow, type WorkspaceRow } from "./db";
import { fetchNewComments, fetchPageReplies } from "./meta/comments";

/**
 * Comment sync: reads new comments from the Graph API and runs each one through
 * the agent, exactly like a webhook event. It keeps the inbox complete while Meta
 * only sends webhooks for people with a role on the app (unpublished app).
 * Runs from /api/cron/sync on a timer and from the open inbox. Overlapping runs are
 * safe: a comment already stored is skipped before the agent sees it.
 */

/** How far back the first run of a new channel looks. Older comments are left out. */
export const FIRST_RUN_LOOKBACK_MS = 15 * 60_000;
/** Comments handled per channel per run; the rest wait for the next run. */
export const MAX_PER_RUN = 15;

export interface SyncResult {
  channel: string;
  found: number;
  handled: number;
  /** Waiting threads closed because the account answered them outside Skedix. */
  closed?: number;
  /** Old imported comments worked through this run. */
  backlog?: { quick: number; ai: number; closed: number };
  error?: string;
}

/** Open threads this recent are checked for answers written outside Skedix. */
const OPEN_WINDOW_MS = 7 * 86400_000;

/** Closes waiting comment threads the account already answered in the Meta apps or by automation. */
export async function closeAnsweredElsewhere(ws: WorkspaceRow, ch: ChannelRow): Promise<number> {
  const open = await listOpenComments(ch.id, new Date(Date.now() - OPEN_WINDOW_MS).toISOString());
  if (!open.length) return 0;
  const { replies, gone } = await fetchPageReplies(ch, open.map((c) => c.thread_key));
  let closed = 0;
  for (const conv of open) {
    if (gone.includes(conv.thread_key)) {
      // Deleted by its author (or removed by Meta): nothing left to answer.
      await updateConversation(conv.id, { status: "ignored", error: null, decision_reason: "comment deleted on the platform" });
      closed++;
      continue;
    }
    const since = conv.last_inbound_at ?? conv.created_at;
    const after = (replies.get(conv.thread_key) ?? []).filter((r) => r.createdAt >= new Date(since).toISOString());
    if (!after.length) continue;
    await markAnsweredOnPlatform(ws, ch, conv, after);
    closed++;
  }
  return closed;
}

/** Where the next read starts. Exported for tests. */
export function nextCursor(prev: string, handledAt: string[], now: number): string {
  if (!handledAt.length) return prev;
  // One second back from the newest handled comment: Meta timestamps have second precision,
  // so a later comment from the same second is still read (and duplicates are dropped by id).
  const last = Math.max(...handledAt.map((t) => new Date(t).getTime()));
  return new Date(Math.min(last - 1000, now)).toISOString();
}

export async function syncChannel(ws: WorkspaceRow, ch: ChannelRow, deadline: number): Promise<SyncResult> {
  const now = Date.now();
  const since = ch.synced_at ?? new Date(now - FIRST_RUN_LOOKBACK_MS).toISOString();
  const label = ch.username ?? ch.name;
  try {
    const found = await fetchNewComments(ch, since);
    const batch = found.slice(0, MAX_PER_RUN);
    const done: string[] = [];
    for (const ev of batch) {
      if (Date.now() > deadline) break;
      try {
        const r = (await handleEvent(ev)) as { status?: string } | undefined;
        // Space out replies sent without a person, so Meta doesn't read them as spam.
        if (r?.status === "auto_replied") await new Promise((res) => setTimeout(res, 1500));
      } catch (err) {
        console.error(`[sync] ${ws.slug}/${label} comment ${ev.externalId} failed:`, err);
      }
      done.push(ev.createdAt);
    }
    const cursor = nextCursor(since, done, now);
    if (cursor !== ch.synced_at) await updateChannel(ch.id, { synced_at: cursor });
    const closed = await closeAnsweredElsewhere(ws, ch).catch((err) => {
      console.error(`[sync] ${ws.slug}/${label} answered-check failed:`, err);
      return 0;
    });
    await releaseWaiting(ws, ch).catch((err) => console.error(`[sync] ${ws.slug}/${label} release failed:`, err));
    // Also works the queue with whatever time is left. A dedicated run
    // (/api/cron/sync?only=backlog) adds throughput; claims keep runs from overlapping.
    const backlog = await processBacklog(ws, ch, deadline).catch((err) => {
      console.error(`[sync] ${ws.slug}/${label} backlog failed:`, err);
      return undefined;
    });
    return { channel: label, found: found.length, handled: done.length, closed, backlog };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[sync] ${ws.slug}/${label} failed:`, message);
    return { channel: label, found: 0, handled: 0, error: message };
  }
}

export async function syncWorkspace(ws: WorkspaceRow, deadline = Date.now() + 45_000): Promise<SyncResult[]> {
  const out: SyncResult[] = [];
  for (const ch of await listChannels(ws.id)) {
    if (ch.status !== "active") continue;
    out.push(await syncChannel(ws, ch, deadline));
  }
  return out;
}

export async function syncAll(deadline = Date.now() + 50_000) {
  const out: Record<string, SyncResult[]> = {};
  for (const ws of await listAllWorkspaces()) {
    if (Date.now() > deadline) break;
    out[ws.slug] = await syncWorkspace(ws, deadline);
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
        console.error(`[backlog] ${ws.slug}/${ch.username ?? ch.name} failed:`, err);
        return { quick: 0, ai: 0, closed: 0 };
      });
      (out[ws.slug] ??= []).push({ channel: ch.username ?? ch.name, ...r });
    }
  }
  return out;
}
