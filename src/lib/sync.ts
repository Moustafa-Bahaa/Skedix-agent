import { handleEvent } from "./agent";
import { listAllWorkspaces, listChannels, updateChannel, type ChannelRow, type WorkspaceRow } from "./db";
import { fetchNewComments } from "./meta/comments";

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
  error?: string;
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
        await handleEvent(ev);
      } catch (err) {
        console.error(`[sync] ${ws.slug}/${label} comment ${ev.externalId} failed:`, err);
      }
      done.push(ev.createdAt);
    }
    const cursor = nextCursor(since, done, now);
    if (cursor !== ch.synced_at) await updateChannel(ch.id, { synced_at: cursor });
    return { channel: label, found: found.length, handled: done.length };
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
