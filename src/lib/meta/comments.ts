import type { ChannelRow, SyncGap } from "../db";
import { channelToken, graph } from "./graph";
import type { IncomingComment, PageReply } from "./webhook";

/**
 * Reads new comments straight from the Graph API.
 *
 * While the Meta app is unpublished, Meta delivers webhooks only for people who
 * have a role on the app. The API itself still returns every comment on the
 * owner's own posts, so the sync (sync.ts) reads them on a timer and feeds them
 * into the same pipeline as webhook events. Duplicates are dropped by message id.
 */

const RECENT_POSTS = 8; // posts checked on each run, newest first
/** Pages of one post read in one go (2,000 comments); the rest becomes a gap. */
const PAGES_PER_POST = 40;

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
export function isOwnIg(ch: Pick<ChannelRow, "external_id" | "username">, c: IgComment) {
  return c.from?.id === ch.external_id || (!!ch.username && (c.username ?? c.from?.username) === ch.username);
}

const asReply = (c: { id: string; text?: string; message?: string }, at: string): PageReply => ({
  id: c.id,
  text: c.text ?? c.message ?? "",
  createdAt: new Date(at).toISOString(),
});

/** The account's own replies in a thread written at or after `at`. */
const repliesAfter = (own: PageReply[], at: string) => own.filter((r) => r.createdAt >= new Date(at).toISOString());

export function igToEvents(ch: Pick<ChannelRow, "external_id" | "username">, mediaId: string, rows: IgComment[], since: number) {
  const out: IncomingComment[] = [];
  const own = (c: IgComment) => isOwnIg(ch, c);
  let threadOwn: PageReply[] = [];
  const push = (c: IgComment, parentId: string | null) => {
    if (!c.text || own(c) || !newer(c.timestamp, since)) return;
    const pageReplies = repliesAfter(threadOwn, c.timestamp);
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
      ...(pageReplies.length ? { pageReplies } : {}),
    });
  };
  for (const c of rows) {
    threadOwn = (c.replies?.data ?? []).filter(own).map((r) => asReply(r, r.timestamp));
    push(c, null);
    for (const r of c.replies?.data ?? []) push(r, c.id);
  }
  return out;
}

/** Facebook comments on one post newer than `since`. Exported for tests. */
export function fbToEvents(ch: Pick<ChannelRow, "external_id">, postId: string, rows: FbComment[], since: number) {
  const out: IncomingComment[] = [];
  const root = (c: FbComment) => (c.parent?.id && c.parent.id !== postId ? c.parent.id : c.id);
  const ownByThread = new Map<string, PageReply[]>();
  for (const c of rows) {
    if (c.from?.id !== ch.external_id || !c.message) continue;
    const list = ownByThread.get(root(c)) ?? [];
    list.push(asReply(c, c.created_time));
    ownByThread.set(root(c), list);
  }
  for (const c of rows) {
    if (!c.message || c.from?.id === ch.external_id || !newer(c.created_time, since)) continue;
    const pageReplies = repliesAfter(ownByThread.get(root(c)) ?? [], c.created_time);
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
      ...(pageReplies.length ? { pageReplies } : {}),
    });
  }
  return out;
}

/** One page of a post's comments, newest first. `next` is null once everything newer than `since` was read. */
export async function fetchCommentPage(ch: ChannelRow, postId: string, after: string | null, since: number): Promise<{ events: IncomingComment[]; next: string | null }> {
  const token = channelToken(ch);
  const more = <T>(res: Page<T>, at: (c: T) => string) => {
    const oldest = res.data.at(-1);
    // Once a page reaches older comments, the rest are older too.
    return oldest && newer(at(oldest), since) && res.paging?.next ? (res.paging.cursors?.after ?? null) : null;
  };
  if (ch.platform === "instagram") {
    const res = await graph<Page<IgComment>>(`${postId}/comments`, token, {
      params: {
        limit: "50",
        fields: "id,text,timestamp,username,from{id,username},replies{id,text,timestamp,username,from{id,username}}",
        ...(after ? { after } : {}),
      },
    });
    return { events: igToEvents(ch, postId, res.data, since), next: more(res, (c) => c.timestamp) };
  }
  const res = await graph<Page<FbComment>>(`${postId}/comments`, token, {
    params: {
      limit: "50",
      filter: "stream", // replies too, not only top comments
      order: "reverse_chronological",
      fields: "id,message,created_time,from{id,name},parent{id}",
      ...(after ? { after } : {}),
    },
  });
  return { events: fbToEvents(ch, postId, res.data, since), next: more(res, (c) => c.created_time) };
}

/** Posts checked for new comments, newest first. */
async function recentPosts(ch: ChannelRow): Promise<string[]> {
  const ig = ch.platform === "instagram";
  const res = await graph<Page<{ id: string; comments_count?: number }>>(`${ch.external_id}/${ig ? "media" : "posts"}`, channelToken(ch), {
    params: { limit: String(RECENT_POSTS), fields: ig ? "id,comments_count" : "id" },
  });
  return res.data.filter((p) => !ig || p.comments_count).map((p) => p.id);
}

/**
 * New comments on a channel's recent posts since `sinceIso`, oldest first. What didn't fit
 * in the time or page limit comes back as gaps, to be read later: nothing is left out silently.
 */
export async function fetchNewComments(
  ch: ChannelRow,
  sinceIso: string,
  deadline = Date.now() + 30_000,
): Promise<{ comments: IncomingComment[]; gaps: SyncGap[] }> {
  const since = new Date(sinceIso).getTime();
  const comments: IncomingComment[] = [];
  const gaps: SyncGap[] = [];
  for (const post of await recentPosts(ch)) {
    let after: string | null = null;
    for (let page = 0; ; page++) {
      if (page >= PAGES_PER_POST || Date.now() > deadline) {
        gaps.push({ post, after, since: sinceIso });
        break;
      }
      const res = await fetchCommentPage(ch, post, after, since);
      comments.push(...res.events);
      if (!res.next) break;
      after = res.next;
    }
  }
  comments.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return { comments, gaps };
}

/**
 * The account's own replies in already-known comment threads, keyed by the thread's
 * top comment id. Used to close threads answered outside Skedix after they arrived
 * (by hand in the Meta apps, or by a Business Suite automation). One API call per 50 threads.
 */
export async function fetchPageReplies(
  ch: ChannelRow,
  threadIds: string[],
): Promise<{ replies: Map<string, PageReply[]>; gone: string[] }> {
  const replies = new Map<string, PageReply[]>();
  const gone: string[] = [];
  const token = channelToken(ch);
  const fields =
    ch.platform === "instagram"
      ? "replies{id,text,timestamp,username,from{id,username}}"
      : "comments.limit(50){id,message,created_time,from{id}}";

  const read = (id: string, c: { replies?: { data?: IgComment[] }; comments?: { data?: FbComment[] } }) => {
    const own =
      ch.platform === "instagram"
        ? (c.replies?.data ?? []).filter((r) => isOwnIg(ch, r) && r.text).map((r) => asReply(r, r.timestamp))
        : (c.comments?.data ?? []).filter((r) => r.from?.id === ch.external_id && r.message).map((r) => asReply(r, r.created_time));
    if (own.length) replies.set(id, own);
  };

  for (let i = 0; i < threadIds.length; i += 50) {
    const chunk = threadIds.slice(i, i + 50);
    try {
      const res = await graph<Record<string, { replies?: { data?: IgComment[] }; comments?: { data?: FbComment[] } }>>("", token, {
        params: { ids: chunk.join(","), fields },
      });
      for (const [id, c] of Object.entries(res)) read(id, c);
    } catch {
      // One deleted comment fails the whole batch: check them one by one.
      for (const id of chunk) {
        try {
          read(id, await graph(id, token, { params: { fields } }));
        } catch (err) {
          if (/does not exist|cannot be loaded/i.test(err instanceof Error ? err.message : "")) gone.push(id);
        }
      }
    }
  }
  return { replies, gone };
}

/**
 * Top-level comments on the channel's recent posts that the account never answered
 * publicly. Reads newest posts first and stops at the deadline; `done` is false
 * when it stopped early (run again: comments already imported are skipped).
 */
export async function fetchUnansweredComments(
  ch: ChannelRow,
  opts: { posts?: number; pagesPerPost?: number; deadline: number },
): Promise<{ comments: IncomingComment[]; postsRead: number; done: boolean }> {
  const token = channelToken(ch);
  const postsLimit = String(opts.posts ?? 10);
  const pages = opts.pagesPerPost ?? 30;
  const out: IncomingComment[] = [];
  let postsRead = 0;

  const ids =
    ch.platform === "instagram"
      ? (await graph<Page<{ id: string; comments_count?: number }>>(`${ch.external_id}/media`, token, {
          params: { limit: postsLimit, fields: "id,comments_count" },
        })).data.filter((m) => m.comments_count)
      : (await graph<Page<{ id: string }>>(`${ch.external_id}/posts`, token, { params: { limit: postsLimit, fields: "id" } })).data;

  for (const post of ids) {
    let after: string | undefined;
    for (let page = 0; page < pages; page++) {
      if (Date.now() > opts.deadline) return { comments: out, postsRead, done: false };
      if (ch.platform === "instagram") {
        const res = await graph<Page<IgComment>>(`${post.id}/comments`, token, {
          params: {
            limit: "50",
            fields: "id,text,timestamp,username,from{id,username},replies{id,text,timestamp,username,from{id,username}}",
            ...(after ? { after } : {}),
          },
        });
        out.push(...igToEvents(ch, post.id, res.data, 0).filter((e) => !e.parentId && !e.pageReplies));
        after = res.paging?.next ? res.paging.cursors?.after : undefined;
      } else {
        const res = await graph<Page<FbComment & { comments?: { data?: FbComment[] } }>>(`${post.id}/comments`, token, {
          params: {
            limit: "50",
            filter: "toplevel",
            fields: "id,message,created_time,from{id,name},comments.limit(25){id,message,created_time,from{id}}",
            ...(after ? { after } : {}),
          },
        });
        const flat: FbComment[] = res.data.flatMap((c) => [c, ...(c.comments?.data ?? []).map((r) => ({ ...r, parent: { id: c.id } }))]);
        out.push(...fbToEvents(ch, post.id, flat, 0).filter((e) => !e.parentId && !e.pageReplies));
        after = res.paging?.next ? res.paging.cursors?.after : undefined;
      }
      if (!after) break;
    }
    postsRead++;
  }
  return { comments: out, postsRead, done: true };
}
