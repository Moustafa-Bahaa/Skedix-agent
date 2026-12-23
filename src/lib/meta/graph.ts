import { createHmac } from "node:crypto";
import { decryptSecret } from "../crypto";
import type { ChannelRow, Platform } from "../db";
import { env } from "../env";

/**
 * Graph API client. Every call runs with the Page token of one channel
 * (an Instagram account uses the token of the Facebook Page it is linked to).
 */

export interface PostMetrics {
  id: string;
  platform: Platform;
  text: string;
  createdAt: string;
  likes: number;
  comments: number;
  shares: number | null;
  permalink: string | null;
}

export class GraphError extends Error {
  constructor(
    message: string,
    public status: number,
    public code?: number,
  ) {
    super(message);
  }
}

/** The request got no usable answer: Meta may or may not have acted on it. */
export class GraphNetworkError extends Error {
  constructor(
    message: string,
    public neverSent = false,
  ) {
    super(message);
  }
}

/** Below every route's time limit, so a hanging call ends as an error we can record. */
const TIMEOUT_MS = 20_000;
const NEVER_CONNECTED = new Set(["ENOTFOUND", "ECONNREFUSED", "EAI_AGAIN", "ENETUNREACH", "EHOSTUNREACH"]);

async function call(url: URL, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (err) {
    const code = (err as { cause?: { code?: string } })?.cause?.code ?? "";
    throw new GraphNetworkError(`Graph API: ${(err as Error).message}${code ? ` (${code})` : ""}`, NEVER_CONNECTED.has(code));
  }
}

/**
 * True when a failed send certainly posted nothing. Server errors, codes 1 and 2
 * ("unknown error", "service unavailable") and dropped connections prove nothing.
 */
export function certainlyNotSent(err: unknown): boolean {
  if (err instanceof GraphNetworkError) return err.neverSent;
  if (err instanceof GraphError) return err.status < 500 && err.code !== 1 && err.code !== 2;
  return true; // our own checks, before any request
}

function appSecretProof(token: string) {
  return createHmac("sha256", env().META_APP_SECRET).update(token).digest("hex");
}

export function channelToken(ch: Pick<ChannelRow, "access_token" | "name">): string {
  if (!ch.access_token) throw new Error(`${ch.name} has no access token: connect it again in Settings`);
  return decryptSecret(ch.access_token, env().TOKEN_ENCRYPTION_KEY);
}

export async function graph<T>(
  path: string,
  token: string,
  opts: { method?: "GET" | "POST" | "DELETE"; params?: Record<string, string>; json?: object } = {},
): Promise<T> {
  const e = env();
  const url = new URL(`https://graph.facebook.com/${e.META_GRAPH_VERSION}/${path.replace(/^\//, "")}`);
  const auth = { access_token: token, appsecret_proof: appSecretProof(token) };
  const method = opts.method ?? "GET";

  let res: Response;
  if (method === "GET" || method === "DELETE") {
    for (const [k, v] of Object.entries({ ...(opts.params ?? {}), ...auth })) url.searchParams.set(k, v);
    res = await call(url, { method });
  } else if (opts.json) {
    for (const [k, v] of Object.entries(auth)) url.searchParams.set(k, v);
    res = await call(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(opts.json) });
  } else {
    res = await call(url, {
      method,
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ ...(opts.params ?? {}), ...auth }),
    });
  }

  const body = (await res.json().catch(() => ({}))) as { error?: { message: string; code: number } } & T;
  if (!res.ok || body.error) {
    throw new GraphError(body.error?.message ?? `Graph API ${res.status}`, res.status, body.error?.code);
  }
  return body;
}

// ---------- Reading ----------

interface FbPost {
  id: string;
  message?: string;
  created_time: string;
  permalink_url?: string;
  shares?: { count: number };
  reactions?: { summary?: { total_count: number } };
  comments?: { summary?: { total_count: number } };
}

async function facebookPosts(ch: ChannelRow, sinceDays: number): Promise<PostMetrics[]> {
  const since = Math.floor(Date.now() / 1000) - sinceDays * 86400;
  const res = await graph<{ data: FbPost[] }>(`${ch.external_id}/posts`, channelToken(ch), {
    params: {
      since: String(since),
      limit: "50",
      fields:
        "id,message,created_time,permalink_url,shares,reactions.summary(total_count).limit(0),comments.summary(total_count).limit(0)",
    },
  });
  return res.data.map((p) => ({
    id: p.id,
    platform: "facebook",
    text: p.message ?? "",
    createdAt: p.created_time,
    likes: p.reactions?.summary?.total_count ?? 0,
    comments: p.comments?.summary?.total_count ?? 0,
    shares: p.shares?.count ?? 0,
    permalink: p.permalink_url ?? null,
  }));
}

interface IgMedia {
  id: string;
  caption?: string;
  timestamp: string;
  like_count?: number;
  comments_count?: number;
  permalink?: string;
}

async function instagramMedia(ch: ChannelRow, sinceDays: number): Promise<PostMetrics[]> {
  const cutoff = Date.now() - sinceDays * 86400 * 1000;
  const res = await graph<{ data: IgMedia[] }>(`${ch.external_id}/media`, channelToken(ch), {
    params: { limit: "50", fields: "id,caption,timestamp,like_count,comments_count,permalink" },
  });
  return res.data
    .filter((m) => new Date(m.timestamp).getTime() >= cutoff)
    .map((m) => ({
      id: m.id,
      platform: "instagram",
      text: m.caption ?? "",
      createdAt: m.timestamp,
      likes: m.like_count ?? 0,
      comments: m.comments_count ?? 0,
      shares: null,
      permalink: m.permalink ?? null,
    }));
}

/** Recent posts on all of a workspace's channels. A channel that fails is skipped and logged. */
export async function getRecentPosts(channels: ChannelRow[], sinceDays = 7): Promise<PostMetrics[]> {
  const active = channels.filter((c) => c.status === "active");
  const results = await Promise.allSettled(
    active.map((c) => (c.platform === "facebook" ? facebookPosts(c, sinceDays) : instagramMedia(c, sinceDays))),
  );
  const out: PostMetrics[] = [];
  results.forEach((r, i) => {
    if (r.status === "fulfilled") out.push(...r.value);
    else console.error(`[graph] posts for ${active[i].name} failed:`, r.reason);
  });
  return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** Text of the post a comment belongs to, for context. Best effort. */
export async function getPostText(ch: ChannelRow, postId: string): Promise<string | null> {
  try {
    const field = ch.platform === "facebook" ? "message" : "caption";
    const p = await graph<Record<string, string | undefined>>(postId, channelToken(ch), { params: { fields: field } });
    return p[field] ?? null;
  } catch {
    return null;
  }
}

/** Name of a person who sent a private message. Best effort. */
export async function getSenderName(ch: ChannelRow, personId: string): Promise<string | null> {
  try {
    const fields = ch.platform === "facebook" ? "name" : "name,username";
    const p = await graph<{ name?: string; username?: string }>(personId, channelToken(ch), { params: { fields } });
    return p.name ?? p.username ?? null;
  } catch {
    return null;
  }
}

// ---------- Writing (only after approval, or by the auto-reply policy) ----------

export async function replyToComment(ch: ChannelRow, commentId: string, message: string): Promise<{ id: string }> {
  const edge = ch.platform === "facebook" ? "comments" : "replies";
  const res = await graph<{ id: string }>(`${commentId}/${edge}`, channelToken(ch), { method: "POST", params: { message } });
  if (!res.id) throw new GraphNetworkError("Graph API: the answer has no reply id");
  return res;
}

/**
 * Sends a private message. Meta allows a normal reply only within 24 hours of
 * the person's last message; callers check that window first (see inbox.ts).
 */
export async function sendPrivateMessage(ch: ChannelRow, recipientId: string, text: string): Promise<{ id: string }> {
  const res = await graph<{ message_id: string }>(`${ch.page_id}/messages`, channelToken(ch), {
    method: "POST",
    // The same Page endpoint sends to Instagram when the recipient is an Instagram-scoped id.
    json: { recipient: { id: recipientId }, messaging_type: "RESPONSE", message: { text } },
  });
  if (!res.message_id) throw new GraphNetworkError("Graph API: the answer has no message id");
  return { id: res.message_id };
}

/** The account's own latest messages to one person (Meta shows the details of about 20). */
export async function fetchOwnMessages(ch: ChannelRow, personId: string): Promise<{ id: string; text: string; createdAt: string }[]> {
  type Msg = { id: string; message?: string; created_time: string; from?: { id?: string } };
  const res = await graph<{ data: { messages?: { data?: Msg[] } }[] }>(`${ch.page_id}/conversations`, channelToken(ch), {
    params: {
      platform: ch.platform === "instagram" ? "instagram" : "messenger",
      user_id: personId,
      fields: "messages.limit(20){id,message,created_time,from}",
    },
  });
  return res.data
    .flatMap((t) => t.messages?.data ?? [])
    .filter((m) => m.message && m.from?.id && m.from.id !== personId)
    .map((m) => ({ id: m.id, text: m.message as string, createdAt: new Date(m.created_time).toISOString() }));
}

/** Hides a comment from the public (spam). */
export async function hideComment(ch: ChannelRow, commentId: string): Promise<void> {
  const params: Record<string, string> = ch.platform === "facebook" ? { is_hidden: "true" } : { hide: "true" };
  await graph(commentId, channelToken(ch), { method: "POST", params });
}

/**
 * Turns on webhook delivery for a Facebook Page: comments, plus private messages
 * when the app has pages_messaging. Without it Meta refuses the message fields,
 * so we fall back to comments only.
 */
export async function subscribePage(pageId: string, pageToken: string): Promise<"feed,messages" | "feed"> {
  try {
    await graph(`${pageId}/subscribed_apps`, pageToken, {
      method: "POST",
      params: { subscribed_fields: "feed,messages" },
    });
    return "feed,messages";
  } catch (err) {
    if (!(err instanceof GraphError) || !/pages_messaging/.test(err.message)) throw err;
    await graph(`${pageId}/subscribed_apps`, pageToken, { method: "POST", params: { subscribed_fields: "feed" } });
    return "feed";
  }
}
