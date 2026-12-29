import { messageRecoveryMode } from "@/config";
import { restingChannels } from "@/lib/job-store";
import { beginRecovery, closeRecovery, compareChat, excludedPeople, failRecovery, finishComparison, markUnreadable, pauseRecovery, storeChat } from "@/lib/recovery-store";
import { platformOf } from "@/modules/integrations";
import { DatabaseError, PlatformError } from "@/shared/errors";
import { log } from "@/shared/log";
import type { ChannelRow } from "@/shared/types";
import { newScan, readState, runScan, ScanError, type ScanDoor } from "./scan";

/**
 * Private messages that no webhook brought, read back from the platform. Off by default (MESSAGE_RECOVERY), and off for
 * every page that wasn't switched on in the database.
 *
 *   compare   reads and counts. Keeps nothing of what it read: no words, no ids.
 *   store     keeps what is missing, as part of the chat. A chat that needs an answer goes to the owner.
 *
 * Neither starts the agent, a reply, a notification or a job, and nothing here can: it imports none of them
 * (tests/architecture.test.ts). What is stored, and how far coverage goes, is up to the database.
 */

/** Webhooks normally come within seconds. This far behind the present, recovery doesn't race with them. */
const DELAY_SECONDS = 15 * 60;
const EVERY_SECONDS = 6 * 3600;
/** One run. The rest of a long scan is for the next one (store mode); a comparison ends where it is. */
const BUDGET_MS = 90_000;
const LEASE_SECONDS = 6 * 60;

/** Returns fixed words and counts: this ends up in the job's record. */
export async function recoverMessages(ch: ChannelRow, now: { budgetMs?: number; sleep?: (ms: number) => Promise<void> } = {}): Promise<{ recovery: string } & Record<string, unknown>> {
  const set = messageRecoveryMode();
  if (set === "off") return { recovery: "off" };
  if (ch.status !== "active" || ch.moved_at) return { recovery: "not_connected" };
  if ((await restingChannels(ch.workspace_id)).has(ch.id)) return { recovery: "resting" };
  const scan = await beginRecovery(ch, set, { delaySeconds: DELAY_SECONDS, leaseSeconds: LEASE_SECONDS });
  if ("why" in scan) return { recovery: scan.why };

  const p = platformOf(ch);
  const state = (scan.mode === "store" && readState(scan.progress)) || newScan();
  const stores = scan.mode === "store";
  const door: ScanDoor = {
    chatPage: (after, limit) => p.chatPage(ch, after, limit),
    readChat: (id, window) => p.readChat(ch, id, window),
    chatIds: (id, after, limit) => p.chatIds(ch, id, after, limit),
    excluded: (people) => excludedPeople(ch, people),
    take: ({ id, person, name, since, read, hidden, gap }) =>
      stores
        ? storeChat(ch, scan.scan, { chat: id, person, name, messages: read.messages, hidden, since, visibleFrom: read.mayHideMore && !hidden.length ? read.visibleFrom : null, undecided: read.newer || read.unusable > 0, gap })
        : compareChat(ch, person, read.messages, hidden),
    unreadable: async (subject) => { if (stores) await markUnreadable(ch, scan.scan, subject); },
  };
  try {
    const end = await runScan(door, scan, scan.gaps, state, Date.now() + (now.budgetMs ?? BUDGET_MS), now.sleep);
    const chats = Object.keys(state.seen).length;
    const counts = { ...state.counts, rounds: state.round, listed: chats };
    if (!stores) return { recovery: "compared", ...(await finishComparison(ch, scan.scan, { ...counts, unfinished: end === "paused" ? 1 : 0 }, EVERY_SECONDS)) };
    if (end === "paused") {
      await pauseRecovery(ch, scan.scan, state);
      return { recovery: "paused", ...counts };
    }
    const closed = await closeRecovery(ch, scan.scan, chats, counts, EVERY_SECONDS);
    if (closed.outcome === "not_believed") log.warn("[recovery] the platform's answer leaves out what we know", { workspace: ch.workspace_id, channel: ch.id });
    return { recovery: closed.outcome, ...counts, open_gaps: closed.open_gaps };
  } catch (err) {
    const f = failureOf(err);
    // The error itself may name a chat or a person: only its kind is written down.
    log.error("[recovery] stopped", undefined, { workspace: ch.workspace_id, channel: ch.id, mode: scan.mode, why: f.why });
    await failRecovery(ch, scan.scan, f.why, f.wait).catch(() => log.error("[recovery] not noted; the lease runs out by itself", undefined, { channel: ch.id }));
    return { recovery: "stopped", why: f.why };
  }
}

function failureOf(err: unknown): { why: string; wait: number } {
  if (err instanceof ScanError) return { why: err.why, wait: 3600 };
  if (err instanceof PlatformError) return err.permission ? { why: "permission", wait: 6 * 3600 } : err.rateLimited ? { why: "rate_limited", wait: 1800 } : { why: err.refused || err.gone ? "refused" : "platform", wait: 600 };
  if (err instanceof DatabaseError) return { why: err.code === "SK004" ? "changed" : "database", wait: 300 };
  return { why: "internal", wait: 3600 };
}
