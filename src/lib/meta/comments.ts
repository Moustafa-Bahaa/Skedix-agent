import type { ChannelRow } from "../db";
import { channelToken, graph } from "./graph";
import type { IncomingComment } from "./webhook";

/**
 * Reads new comments straight from the Graph API.
 *
 * While the Meta app is unpublished, Meta delivers webhooks only for people who
 * have a role on the app. The API itself still returns every comment on the
 * owner's own posts, so the sync (sync.ts) reads them on a timer and feeds them
 * into the same pipeline as webhook events. Duplicates are dropped by message id.
 */

const RECENT_POSTS = 8; // posts checked on each run, newest first
const PAGES_PER_POST = 3; // pages of comments read per post before stopping

interface IgComment {
  id: string;
  text?: string;
  timestamp: string;
  username?: string;
  from?: { id?: string; username?: string };
  replies?: { data?: IgComment[] };
}

interface FbComment {
  id: string;
  message?: string;
  created_time: string;
  from?: { id?: string; name?: string };
  parent?: { id?: string };
}

interface Page<T> {
  data: T[];
  paging?: { cursors?: { after?: string }; next?: string };
}

const newer = (iso: string, since: number) => new Date(iso).getTime() > since;

/** Instagram comments and replies on one media newer than `since`. Exported for tests. */
export function igToEvents(ch: Pick<ChannelRow, "external_id" | "username">, mediaId: string, rows: IgComment[], since: number) {
  const out: IncomingComment[] = [];
  const own = (c: IgComment) =>
    c.from?.id === ch.external_id || (!!ch.username && (c.username ?? c.from?.username) === ch.username);
  const push = (c: IgComment, parentId: string | null) => {
    if (!c.text || own(c) || !newer(c.timestamp, since)) return;
    out.push({
      type: "comment",
      platform: "instagram",
      accountId: ch.external_id,
      externalId: c.id,
      postId: mediaId,
      parentId,
      authorId: c.from?.id ?? null,
      authorName: c.username ?? c.from?.username ?? null,
      text: c.text,
      createdAt: new Date(c.timestamp).toISOString(),
    });
  };
  for (const c of rows) {
    push(c, null);
    for (const r of c.replies?.data ?? []) push(r, c.id);
  }
  return out;
}

/** Facebook comments on one post newer than `since`. Exported for tests. */
export function fbToEvents(ch: Pick<ChannelRow, "external_id">, postId: string, rows: FbComment[], since: number) {
  const out: IncomingComment[] = [];
  for (const c of rows) {
    if (!c.message || c.from?.id === ch.external_id || !newer(c.created_time, since)) continue;
    out.push({
      type: "comment",
      platform: "facebook",
      accountId: ch.external_id,
      externalId: c.id,
      postId,
      parentId: c.parent?.id && c.parent.id !== postId ? c.parent.id : null,
      authorId: c.from?.id ?? null,
      authorName: c.from?.name ?? null,
      text: c.message,
      createdAt: new Date(c.created_time).toISOString(),
    });
  }
  return out;
}

async function instagramComments(ch: ChannelRow, since: number): Promise<IncomingComment[]> {
  const token = channelToken(ch);
  const media = await graph<Page<{ id: string; comments_count?: number }>>(`${ch.external_id}/media`, token, {
    params: { limit: String(RECENT_POSTS), fields: "id,comments_count" },
  });
  const out: IncomingComment[] = [];
  for (const m of media.data) {
    if (!m.comments_count) continue;
    let after: string | undefined;
    for (let page = 0; page < PAGES_PER_POST; page++) {
      const res = await graph<Page<IgComment>>(`${m.id}/comments`, token, {
        params: {
          limit: "50",
          fields: "id,text,timestamp,username,from{id,username},replies{id,text,timestamp,username,from{id,username}}",
          ...(after ? { after } : {}),
        },
      });
      out.push(...igToEvents(ch, m.id, res.data, since));
      // Newest first: once a page reaches older comments, the rest are older too.
      const oldest = res.data.at(-1);
      after = res.paging?.next ? res.paging.cursors?.after : undefined;
      if (!after || !oldest || !newer(oldest.timestamp, since)) break;
    }
  }
  return out;
}

async function facebookComments(ch: ChannelRow, since: number): Promise<IncomingComment[]> {
  const token = channelToken(ch);
  const posts = await graph<Page<{ id: string }>>(`${ch.external_id}/posts`, token, {
    params: { limit: String(RECENT_POSTS), fields: "id" },
  });
  const out: IncomingComment[] = [];
  for (const p of posts.data) {
    let after: string | undefined;
    for (let page = 0; page < PAGES_PER_POST; page++) {
      const res = await graph<Page<FbComment>>(`${p.id}/comments`, token, {
        params: {
          limit: "50",
          filter: "stream", // replies too, not only top comments
          order: "reverse_chronological",
          fields: "id,message,created_time,from{id,name},parent{id}",
          ...(after ? { after } : {}),
        },
      });
      out.push(...fbToEvents(ch, p.id, res.data, since));
      const oldest = res.data.at(-1);
      after = res.paging?.next ? res.paging.cursors?.after : undefined;
      if (!after || !oldest || !newer(oldest.created_time, since)) break;
    }
  }
  return out;
}

/** New comments on a channel's recent posts since `sinceIso`, oldest first. */
export async function fetchNewComments(ch: ChannelRow, sinceIso: string): Promise<IncomingComment[]> {
  const since = new Date(sinceIso).getTime();
  const rows = ch.platform === "instagram" ? await instagramComments(ch, since) : await facebookComments(ch, since);
  return rows.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}
