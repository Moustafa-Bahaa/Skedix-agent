import { retryConversation } from "@/lib/agent";
import { findOwnChannel, updateChannel } from "@/lib/db";
import { restingChannels } from "@/lib/job-store";
import { closeAnsweredElsewhere, syncChannel } from "@/lib/sync";
import { runWeeklyReportIfDue } from "@/modules/analytics/weekly-report";
import { resumeApproval } from "@/modules/approvals/decisions";
import { resumeEvent } from "@/modules/events/engine";
import { platformOf } from "@/modules/integrations";
import { deliverNotice } from "@/modules/notifications/owner";
import { recoverMessages } from "@/modules/recovery/run";
import { PlatformError } from "@/shared/errors";
import type { WorkspaceRow } from "@/shared/types";
import { JobError, type JobTypeName, type PayloadOf } from "./job";

/**
 * What each job does. Every handler finds its target inside the job's own workspace, looks at
 * how things are now, and may be run twice: the work underneath (leases, claims, one reply per
 * message) decides, not the job. The answer is a short safe note for the record.
 */
type Handler<T extends JobTypeName> = (ws: WorkspaceRow, payload: PayloadOf<T>, o: { deadline: number }) => Promise<unknown>;

export const HANDLERS: { [T in JobTypeName]: Handler<T> } = {
  execute_approval: (ws, p) => resumeApproval(ws, p.approvalId),
  send_notification: (ws, p) => deliverNotice(ws, p),
  process_event: (ws, p) => resumeEvent(ws, p.eventId),
  run_agent: (ws, p) => retryConversation(ws, p.conversationId, p.messageId),
  scheduled_report: (ws) => runWeeklyReportIfDue(ws),

  async sync_comments(ws, { channelId }, { deadline }) {
    const ch = await findOwnChannel(ws.id, channelId);
    if (ch?.status !== "active") return "the channel is not connected";
    const { error: _, failure, ...r } = await syncChannel(ws, ch, deadline, false);
    if (failure) throw new JobError(failure);
    return r;
  },

  async check_answered(ws, { channelId }) {
    const ch = await findOwnChannel(ws.id, channelId);
    if (ch?.status !== "active") return "the channel is not connected";
    if ((await restingChannels(ws.id)).has(ch.id)) return "the platform asked for a rest"; // the next half hour looks again
    return { channel: ch.username ?? ch.name, closed: await closeAnsweredElsewhere(ws, ch) };
  },

  async recover_messages(ws, { channelId }) {
    const ch = await findOwnChannel(ws.id, channelId);
    return ch ? recoverMessages(ch) : "the channel is gone";
  },

  async refresh_channel(ws, { channelId }) {
    const ch = await findOwnChannel(ws.id, channelId);
    if (ch?.status !== "active") return "the channel is not connected";
    try {
      const now = await platformOf(ch).channelInfo(ch);
      const patch = { name: now.name ?? ch.name, username: now.username ?? ch.username, error: null };
      const same = patch.name === ch.name && patch.username === ch.username && !ch.error;
      if (!same) await updateChannel(ch.id, patch);
      return same ? "up to date" : "updated";
    } catch (err) {
      // Settings shows that it must be connected again.
      if (err instanceof PlatformError && err.permission) await updateChannel(ch.id, { error: err.message.slice(0, 500) });
      throw err;
    }
  },
};
