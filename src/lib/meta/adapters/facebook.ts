import type { ChannelRow, IncomingComment, PageReply } from "@/shared/types";
import { apiComment, asReply, newer, obj, str, webhookComment, webhookMessage, webhookTime, type WebhookEntry } from "./shared";

export interface FbComment {
  id: string;
  message?: string;
  created_time: string;
  from?: { id?: string; name?: string };
  parent?: { id?: string };
}

/** Comments arrive in the page's "feed", among posts, reactions and edits. */
function comment(accountId: string, v: Record<string, unknown>) {
  if (v.item !== "comment" || v.verb !== "add") return null;
  const from = obj(v.from);
  return webhookComment({
    platform: "facebook",
    accountId,
    externalId: str(v.comment_id),
    postId: str(v.post_id),
    parentId: str(v.parent_id), // the post itself for a top comment
    author: { id: str(from.id), name: str(from.name) },
    text: str(v.message),
    createdAt: webhookTime(v.created_time, 1000),
    raw: v,
  });
}

export const facebookWebhook = (accountId: string, entry: WebhookEntry) => [
  ...(entry.changes ?? []).map((c) => (c?.field === "feed" ? comment(accountId, obj(c.value)) : null)),
  ...(entry.messaging ?? []).map((m) => webhookMessage("facebook", accountId, m)),
];

/** Facebook comments on one post newer than `since`. */
export function fbToEvents(ch: Pick<ChannelRow, "external_id">, postId: string, rows: FbComment[], since: number): IncomingComment[] {
  const parent = (c: FbComment) => (c.parent?.id && c.parent.id !== postId ? c.parent.id : null);
  const ownByThread = new Map<string, PageReply[]>();
  for (const c of rows) {
    if (c.from?.id !== ch.external_id || !c.message) continue;
    const root = parent(c) ?? c.id;
    ownByThread.set(root, [...(ownByThread.get(root) ?? []), asReply(c, c.created_time)]);
  }
  return rows
    .filter((c) => c.message && c.from?.id !== ch.external_id && newer(c.created_time, since))
    .map((c) =>
      apiComment("facebook", ch.external_id, postId, {
        id: c.id,
        parentId: parent(c),
        author: { id: c.from?.id ?? null, name: c.from?.name ?? null },
        text: c.message as string,
        at: c.created_time,
        ownReplies: ownByThread.get(parent(c) ?? c.id) ?? [],
        raw: c,
      }),
    );
}
