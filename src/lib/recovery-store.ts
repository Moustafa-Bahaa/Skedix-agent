import { messageRecoveryMode } from "@/config";
import { DatabaseError } from "@/shared/errors";
import type { ChannelRow, RecoveredMessage } from "@/shared/types";
import { check, db } from "./db";

/**
 * The database's side of reading private messages back (supabase/proposals/message_recovery.sql). It decides who may
 * scan, what is stored and how far coverage goes; this file only asks. Ids of messages and people travel in the body
 * of a request, never in its address, because addresses end up in logs.
 */

export interface RecoveryScan {
  scan: string;
  /** "compare" also while the app is set to "store", until the connection has proven itself. */
  mode: "compare" | "store";
  since: string;
  until: string;
  progress: unknown;
  /** People with an open gap, and since when to read them again. */
  gaps: Record<string, string>;
}
export type RecoveryPlace = Pick<ChannelRow, "id" | "workspace_id" | "connection_rev">;

const at = (ch: RecoveryPlace) => ({ p_workspace: ch.workspace_id, p_channel: ch.id });
const inScan = (ch: RecoveryPlace, scan: string) => ({ ...at(ch), p_connection: String(ch.connection_rev), p_scan: scan });
const ask = async <T>(name: string, args: object) => check(await db().rpc(name, args)) as T;

/** Pages that are switched on, and due. */
export async function dueRecoveries(channels: ChannelRow[], now = new Date()): Promise<string[]> {
  if (!channels.length) return [];
  const rows = check(await db().from("message_recovery").select("channel_id,connection_rev,next_run_at,lease_until").eq("enabled", true).in("channel_id", channels.map((c) => c.id))) as {
    channel_id: string; connection_rev: number; next_run_at: string; lease_until: string | null;
  }[];
  const rev = new Map(channels.map((c) => [c.id, c.connection_rev]));
  return rows
    .filter((r) => Date.parse(r.next_run_at) <= now.getTime() || r.connection_rev !== rev.get(r.channel_id))
    .filter((r) => !r.lease_until || Date.parse(r.lease_until) <= now.getTime())
    .map((r) => r.channel_id);
}

export async function beginRecovery(ch: RecoveryPlace, mode: "compare" | "store", o: { delaySeconds: number; leaseSeconds: number }): Promise<RecoveryScan | { why: string }> {
  return ask("begin_recovery_scan", { ...at(ch), p_connection: String(ch.connection_rev), p_mode: mode, p_delay_seconds: o.delaySeconds, p_lease_seconds: o.leaseSeconds });
}

/** Of these people, those whose data was deleted on request. None, where recovery was never set up. */
export async function excludedPeople(ch: RecoveryPlace, people: string[]): Promise<Set<string>> {
  if (!people.length) return new Set();
  try {
    return new Set(await ask<string[]>("excluded_from_recovery", { ...at(ch), p_contacts: people }));
  } catch (err) {
    if (messageRecoveryMode() === "off" && err instanceof DatabaseError && ["PGRST202", "42883"].includes(err.code ?? "")) return new Set();
    throw err;
  }
}

/** Counts, and nothing is kept. The words are not even sent. */
export const compareChat = (ch: RecoveryPlace, person: string, messages: RecoveredMessage[], hidden: string[]) =>
  ask<Record<string, number>>("compare_recovery_thread", { ...at(ch), p_contact: person, p_messages: messages.map(({ id, direction }) => ({ id, direction })), p_hidden: hidden });

/** The chat was being created, or two transactions met: once more is enough. */
const again = <T>(f: () => Promise<T>) =>
  f().catch((err) => {
    if (err instanceof DatabaseError && ["40001", "40P01", "55P03"].includes(err.code ?? "")) return f();
    throw err;
  });

export const storeChat = (
  ch: RecoveryPlace,
  scan: string,
  c: { chat: string; person: string; name: string | null; messages: RecoveredMessage[]; hidden: string[]; since: string; visibleFrom: string | null; undecided: boolean; gap: "hidden" | "unusable" | null },
) =>
  again(() => ask<Record<string, number>>("store_recovered_thread", {
    ...inScan(ch, scan), p_contact: c.person, p_name: c.name, p_messages: c.messages, p_hidden: c.hidden, p_from: c.since, p_visible_from: c.visibleFrom, p_newer: c.undecided, p_gap: c.gap, p_thread: c.chat,
  }));

export const markUnreadable = (ch: RecoveryPlace, scan: string, subject: string) => ask<null>("mark_recovery_thread_unreadable", { ...inScan(ch, scan), p_subject: subject });
export const pauseRecovery = (ch: RecoveryPlace, scan: string, progress: object) => ask<null>("pause_recovery_scan", { ...inScan(ch, scan), p_progress: progress });
export const finishComparison = (ch: RecoveryPlace, scan: string, counts: Record<string, number>, waitSeconds: number) =>
  ask<Record<string, number>>("finish_recovery_comparison", { ...inScan(ch, scan), p_counts: counts, p_wait_seconds: waitSeconds });
export const closeRecovery = (ch: RecoveryPlace, scan: string, chats: number, counts: Record<string, number>, waitSeconds: number) =>
  ask<{ outcome: "verified" | "observed" | "not_believed"; witnesses?: number; witnesses_expected?: number; open_gaps?: number }>("close_recovery_scan", { ...inScan(ch, scan), p_threads: chats, p_counts: counts, p_wait_seconds: waitSeconds });
export const failRecovery = (ch: RecoveryPlace, scan: string, error: string, waitSeconds: number) => ask<null>("fail_recovery_scan", { ...at(ch), p_scan: scan, p_error: error, p_wait_seconds: waitSeconds });

/** Whether messages of this chat are known to be missing. For the inbox: never a reason not to show it. */
export async function hasRecoveryGap(conversationId: string): Promise<boolean> {
  if (messageRecoveryMode() === "off") return false;
  const rows = check(await db().from("message_recovery_gaps").select("id").eq("conversation_id", conversationId).is("resolved_at", null).limit(1)) as { id: string }[];
  return rows.length > 0;
}
