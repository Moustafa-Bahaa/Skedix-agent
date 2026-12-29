import { messageLifecycleConfig } from "@/config";
import { check, db, findChannel, getWorkspace, logAction } from "@/lib/db";
import { DatabaseError } from "@/shared/errors";
import { log } from "@/shared/log";
import type { DeletionRead, MessageDeletion, Platform } from "@/shared/types";

/**
 * Messages people unsend. Two steps, so that nothing is lost in between:
 *
 *   notice -> on record (before the platform gets its 200) -> erased, now or at the next sync
 *
 * From the moment it is on record, nothing new is saved or sent in that chat, and a copy that is
 * delivered late is refused. A notice that could not be carried out stays, and is tried again with
 * longer and longer waits; it is never given up. The work is in supabase/proposals/message_lifecycle.sql.
 */

type Registered = { workspaceId: string; channelId: string; result: "registered" | "already_pending" | "already_applied" | "conflict" | "prior_copy" };
interface Pending {
  workspace_id: string;
  channel_id: string;
  external_id: string;
  attempts: number;
}

/** After this many failed tries it is said out loud, once. */
const ALARM_AT = 5;

/** Puts a verified notice on record for every row of the page it concerns. Throws when it could not: the platform must send it again. */
export async function takeDeletion(e: MessageDeletion): Promise<{ channels: string[]; refused: number }> {
  const rows = check(
    await db().rpc("register_page_message_deletion", {
      p_platform: e.platform, p_account: e.accountId, p_mid: e.messageId, p_contact: e.contactId, p_direction: e.direction, p_at: e.occurredAt, p_prior: messageLifecycleConfig().priorWorkspaces,
    }),
  ) as Registered[];
  const refused = rows.filter((r) => r.result === "conflict" || r.result === "prior_copy");
  for (const r of refused) await complain(r.workspaceId, r.channelId, r.result);
  return { channels: rows.filter((r) => r.result === "registered" || r.result === "already_pending").map((r) => r.channelId), refused: refused.length };
}

/** A notice that can't be read is not an ordinary message, and must not disappear either. Never says what was in it. */
export async function refuseDeletion(platform: Platform, accountId: string, reason: Extract<DeletionRead, { kind: "invalid" }>["reason"]) {
  const channel = await findChannel(platform, accountId);
  if (channel) await complain(channel.workspace_id, channel.id, `unreadable: ${reason}`);
}

async function complain(workspaceId: string, channelId: string, why: string) {
  log.error("[deletions] a notice was not carried out", undefined, { workspace: workspaceId, channel: channelId, why });
  try {
    const ws = await getWorkspace(workspaceId);
    if (ws) await logAction(ws, "message_deletion_refused", channelId, { why });
  } catch (err) {
    log.error("[deletions] not on record:", err);
  }
}

/** Erases what is due, of these channels or of all. One that fails doesn't hold up the others. */
export async function applyDeletions(deadline: number, channelIds?: string[]): Promise<{ applied: number; failed: number }> {
  const sum = { applied: 0, failed: 0 };
  if (!messageLifecycleConfig().on || channelIds?.length === 0) return sum;
  let q = db().from("pending_message_deletions").select("workspace_id,channel_id,external_id,attempts").lte("next_attempt_at", new Date().toISOString()).order("next_attempt_at").limit(100);
  if (channelIds) q = q.in("channel_id", channelIds);
  for (const p of check(await q) as Pending[]) {
    if (Date.now() > deadline) break;
    const at = { p_workspace: p.workspace_id, p_channel: p.channel_id, p_mid: p.external_id };
    try {
      check(await db().rpc("apply_message_deletion", at));
      sum.applied++;
    } catch (err) {
      sum.failed++;
      const code = err instanceof DatabaseError ? (err.code ?? "") : "";
      log.error("[deletions] not erased yet", undefined, { workspace: p.workspace_id, channel: p.channel_id, code, try: p.attempts + 1 });
      // Not even written down: then it is simply due again next time.
      const tries = await Promise.resolve(db().rpc("defer_message_deletion", { ...at, p_code: code })).then(check).catch((e) => (log.error("[deletions] wait not saved:", e), 0));
      if (tries === ALARM_AT) await complain(p.workspace_id, p.channel_id, `not erased after ${tries} tries`);
    }
  }
  return sum;
}
