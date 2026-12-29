import { findConversation, findOwnChannel, lastInboundMessage, openAction } from "@/lib/db";
import { captureWork, versioned } from "@/lib/message-work";
import { sendTelegram, telegramReady } from "@/lib/telegram";
import { BUCKETS, CATEGORY_LABEL } from "@/modules/conversations/rules";
import { classifyFailure } from "@/modules/events/failures";
import { retryDelay } from "@/modules/jobs/job";
import { enqueueQuietly } from "@/modules/jobs/queue";
import type { WorkspaceRow } from "@/shared/types";

/** Telling the owner on the Telegram chat they linked. The words are made at the moment of sending, from how things are then. */

export interface Notice {
  about: "needs_owner" | "send_unknown";
  conversationId: string;
}

/** Null when there is nothing to tell any more. */
async function wording(ws: WorkspaceRow, n: Notice): Promise<string | null> {
  const conv = await findConversation(ws.id, n.conversationId);
  if (!conv || [...BUCKETS.answered, ...BUCKETS.closed].includes(conv.status)) return null; // dealt with since
  const who = conv.contact_name ?? "حد";
  if (n.about === "send_unknown") {
    const a = await openAction(conv.id);
    return a ? `رد على ${who} مش عارفين وصل ولا لأ، لأن الاتصال بميتا اتقطع.\nافتح المحادثة في Skedix وأكّد حصل إيه.\n\n${a.text.slice(0, 500)}`.trim() : null;
  }
  const [channel, msg] = await Promise.all([findOwnChannel(ws.id, conv.channel_id), lastInboundMessage(conv.id)]);
  if (versioned(conv)) {
    // Asked right before it leaves: words that are gone, or about to be, don't go to another service.
    const now = channel && msg ? await captureWork(channel, conv, msg, { follow: true, limit: 1 }) : { state: "deleted" as const };
    if ("state" in now && (now.state === "deleted" || now.state === "pending_deletion")) return null;
  }
  return [
    `${CATEGORY_LABEL[conv.category ?? ""] ?? "محتاج ردك"} من ${who}`,
    conv.kind === "message" ? `رسالة خاصة على ${channel?.name ?? ""}` : `كومنت على ${channel?.name ?? ""}`,
    "",
    (msg?.text ?? "").slice(0, 700),
  ].join("\n");
}

/** One try. Throws when it was not delivered. */
export async function deliverNotice(ws: WorkspaceRow, n: Notice): Promise<"delivered" | "not linked" | "nothing to tell"> {
  if (!ws.telegram_chat_id || !telegramReady()) return "not linked";
  const text = await wording(ws, n);
  if (!text) return "nothing to tell";
  await sendTelegram(ws.telegram_chat_id, text);
  return "delivered";
}

/** Tells the owner now; if that fails and may work later, a job goes on trying. Throws like deliverNotice. */
export async function tellOwner(ws: WorkspaceRow, n: Notice) {
  try {
    return await deliverNotice(ws, n);
  } catch (err) {
    const f = classifyFailure(err);
    if (f.retryable) await enqueueQuietly({ workspaceId: ws.id, type: "send_notification", payload: n, runAt: new Date(Date.now() + retryDelay("send_notification", 1, f, Math.random())) });
    throw err;
  }
}
