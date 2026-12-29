import type { ChannelRow, IncomingComment } from "@/shared/types";
import { apiComment, asReply, newer, obj, str, webhookComment, webhookMessage, webhookTime, type WebhookEntry } from "./shared";

export interface IgComment {
  id: string;
  text?: string;
  timestamp: string;
  username?: string;
  from?: { id?: string; username?: string };
  replies?: { data?: IgComment[] };
}

function comment(accountId: string, v: Record<string, unknown>) {
  const from = obj(v.from);
  return webhookComment({
    platform: "instagram",
    accountId,
    externalId: str(v.id),
    postId: str(obj(v.media).id),
    parentId: str(v.parent_id),
    author: { id: str(from.id), name: str(from.username) },
    text: str(v.text),
    createdAt: webhookTime(undefined, 1), // Instagram's comment webhook has no time in it
    raw: v,
  });
}

/** Dashboard field/value messages are diagnostic only until the delivery schema for
 * our actual login is verified. This function cannot produce an IncomingEvent.
 */
export function diagnoseInstagramMessageChange(accountId: string | null, value: unknown) {
  const v = obj(value);
  const m = obj(v.message);
  if (v.read || v.delivery || v.postback || v.reaction || v.pass_thread_control ||
      m.is_deleted === true || m.is_self === true || m.is_replay === true ||
      m.is_unsupported === true || m.admin_text || m.handoff_reason) return "unsupported";
  if (!v.message || typeof v.message !== "object" || Array.isArray(v.message)) return "invalid";
  const flags = [m.is_echo, m.is_deleted, m.is_self, m.is_replay, m.is_unsupported];
  if (flags.some((f) => f !== undefined && typeof f !== "boolean")) return "invalid";
  const sender = str(obj(v.sender).id);
  const recipient = str(obj(v.recipient).id);
  const validId = (id: string | null): id is string => !!id && !!id.trim() && id.length <= 1000 && !/[\u0000-\u001f\u007f]/.test(id);
  if (!validId(accountId) || !validId(sender) || !validId(recipient) || sender === recipient ||
      (sender !== accountId && recipient !== accountId) ||
      (m.is_echo === true && sender !== accountId) ||
      (m.is_echo === false && sender === accountId)) return "invalidAccount";
  if (!validId(str(m.mid)) || (m.text !== undefined && typeof m.text !== "string") ||
      (m.attachments !== undefined && !Array.isArray(m.attachments))) return "invalid";
  if (!str(m.text) && !(Array.isArray(m.attachments) && m.attachments.length)) return "unsupported";
  // Validate observed seconds-string or milliseconds without ever storing a time or message.
  const t = typeof v.timestamp === "string" || typeof v.timestamp === "number" ? String(v.timestamp) : "";
  if (!/^(?:[1-9]\d{9}|[1-9]\d{12})$/.test(t)) return "invalidTime";
  const seconds = t.length === 10;
  const ms = Number(t) * (seconds ? 1000 : 1);
  if (ms > Date.now() + 86_400_000) return "invalidTime";
  return seconds ? "validSeconds" : "validMilliseconds";
}

export const instagramWebhook = (accountId: string, entry: WebhookEntry) => [
  ...(entry.changes ?? []).map((c) => (c?.field === "comments" ? comment(accountId, obj(c.value)) : null)),
  ...(entry.messaging ?? []).map((m) => webhookMessage("instagram", accountId, m)),
];

export function isOwnIg(ch: Pick<ChannelRow, "external_id" | "username">, c: IgComment) {
  return c.from?.id === ch.external_id || (!!ch.username && (c.username ?? c.from?.username) === ch.username);
}

/** Instagram comments and replies on one media newer than `since`. */
export function igToEvents(ch: Pick<ChannelRow, "external_id" | "username">, mediaId: string, rows: IgComment[], since: number): IncomingComment[] {
  return rows.flatMap((top) => {
    const replies = top.replies?.data ?? [];
    const ownReplies = replies.filter((r) => isOwnIg(ch, r)).map((r) => asReply(r, r.timestamp));
    return [{ c: top, parentId: null as string | null }, ...replies.map((c) => ({ c, parentId: top.id }))]
      .filter(({ c }) => c.text && !isOwnIg(ch, c) && newer(c.timestamp, since))
      .map(({ c, parentId }) =>
        apiComment("instagram", ch.external_id, mediaId, {
          id: c.id,
          parentId,
          author: { id: c.from?.id ?? null, name: c.username ?? c.from?.username ?? null },
          text: c.text as string,
          at: c.timestamp,
          ownReplies,
          raw: { ...c, replies: undefined }, // each reply is an event of its own
        }),
      );
  });
}
