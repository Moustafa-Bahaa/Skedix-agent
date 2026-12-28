import type { OwnReplies } from "@/modules/integrations/platform";
import { PlatformError } from "@/shared/errors";
import { log } from "@/shared/log";
import type { ChannelRow, IncomingComment, PageReply, SyncGap } from "@/shared/types";
import { fbToEvents, type FbComment } from "./adapters/facebook";
import { igToEvents, isOwnIg, type IgComment } from "./adapters/instagram";
import { asReply, newer } from "./adapters/shared";
import { BATCH_SIZE, channelToken, graph, graphMany } from "./graph";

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

interface Page<T> {
  data: T[];
  paging?: { cursors?: { after?: string }; next?: string };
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

/** Posts read at the same time: shorter runs, without a burst that Meta would count against the page. */
const AT_ONCE = 3;

/** Runs `work` on a few items at a time. After a failure nothing more is started, and it is thrown once the rest has ended. */
async function fewAtATime<T>(items: T[], work: (item: T) => Promise<void>): Promise<void> {
  const waiting = [...items];
  const failed: unknown[] = [];
  const worker = async () => {
    for (let item = waiting.shift(); item !== undefined && !failed.length; item = waiting.shift()) await work(item).catch((err) => void failed.push(err));
  };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
  if (failed.length) throw failed[0];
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
  await fewAtATime(await recentPosts(ch), async (post) => {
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
  });
  comments.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return { comments, gaps };
}

/** Requests one look at the replies may cost, however many of them fail. Without failures it takes one for every 50 threads. */
export const REPLY_READS = 6;

/**
 * The account's own replies in already-known comment threads, keyed by the thread's
 * top comment id. Used to close threads answered outside Skedix after they arrived
 * (by hand in the Meta apps, or by a Business Suite automation).
 *
 * A comment that can't be read costs only its own answer. When a whole request fails it is
 * asked again in halves, but never past REPLY_READS requests, and not at all when Meta says
 * "too many calls" or refuses the token. What was not read is in `unread`, and `failure` says why.
 */
export async function fetchPageReplies(ch: ChannelRow, threadIds: string[]): Promise<OwnReplies> {
  const replies = new Map<string, PageReply[]>();
  const gone: string[] = [];
  const unread = new Set(threadIds);
  let failure: PlatformError | undefined;
  const token = channelToken(ch);
  const fields =
    ch.platform === "instagram"
      ? "replies{id,text,timestamp,username,from{id,username}}"
      : "comments.limit(50){id,message,created_time,from{id}}";

  type Thread = { replies?: { data?: IgComment[] }; comments?: { data?: FbComment[] } };
  const read = (id: string, c: Thread) => {
    const own =
      ch.platform === "instagram"
        ? (c.replies?.data ?? []).filter((r) => isOwnIg(ch, r) && r.text).map((r) => asReply(r, r.timestamp))
        : (c.comments?.data ?? []).filter((r) => r.from?.id === ch.external_id && r.message).map((r) => asReply(r, r.created_time));
    if (own.length) replies.set(id, own);
    unread.delete(id);
  };

  const queue: string[][] = [];
  for (let i = 0; i < threadIds.length; i += BATCH_SIZE) queue.push(threadIds.slice(i, i + BATCH_SIZE));
  const skipped: string[] = [];
  let askedAgain = false;
  for (let left = REPLY_READS; left > 0; left--) {
    if (!queue.length && skipped.length && !askedAgain) {
      askedAgain = true; // Meta ran out of time for these: once more, by themselves
      queue.push(...[skipped.slice(0, BATCH_SIZE), skipped.slice(BATCH_SIZE)].filter((x) => x.length));
    }
    const part = queue.shift();
    if (!part) break;
    try {
      const answers = part.length > 1 ? await graphMany<Thread>(part.map((id) => ({ id, fields })), token) : [await graph<Thread>(part[0], token, { params: { fields } })];
      let limited = false;
      answers.forEach((c, i) => {
        if (c === null) skipped.push(part[i]);
        else if (!(c instanceof PlatformError)) read(part[i], c);
        else if (c.gone) gone.push(part[i]), unread.delete(part[i]);
        else (failure ??= c), (limited ||= c.rateLimited);
      });
      if (limited) break;
    } catch (err) {
      const why = err instanceof PlatformError ? err : new PlatformError(String(err));
      if (why.gone && part.length === 1) {
        gone.push(part[0]);
        unread.delete(part[0]);
        continue;
      }
      failure = why;
      if (why.rateLimited || why.permission) break;
      const half = Math.ceil(part.length / 2);
      if (part.length > 1) queue.push(part.slice(0, half), part.slice(half));
    }
  }
  if (unread.size) log.warn("[meta] replies not read", { threads: threadIds.length, unread: unread.size, why: failure ? `${failure.name}: ${failure.message.slice(0, 200)}` : "no answer" });
  return { replies, gone, unread: [...unread], failure };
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
