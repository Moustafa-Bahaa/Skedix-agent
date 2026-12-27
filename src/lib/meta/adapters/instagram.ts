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
