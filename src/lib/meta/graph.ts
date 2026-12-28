import { createHmac } from "node:crypto";
import { metaConfig, tokenEncryptionKey } from "@/config";
import { PlatformError } from "@/shared/errors";
import type { ChannelRow, IncomingMessage, PostMetrics } from "@/shared/types";
import { decryptSecret } from "../crypto";
import { callOut } from "../external";
import { ATTACHMENT_TEXT } from "./adapters/shared";

/**
 * Graph API client. Every call runs with the Page token of one channel
 * (an Instagram account uses the token of the Facebook Page it is linked to).
 */

/** Meta answered with an error. */
export class GraphError extends PlatformError {
  constructor(
    message: string,
    public httpStatus: number,
    public code?: number,
  ) {
    super(message, {
      // Server errors and codes 1 and 2 ("unknown error", "service unavailable") prove nothing.
      certainlyNotSent: httpStatus < 500 && code !== 1 && code !== 2,
      gone: /does not exist|cannot be loaded/i.test(message),
      refused: code === 100,
      // 190 and 102: the token is no longer good. 10 and 200-299: the permission was not given.
      permission: code === 190 || code === 102 || code === 10 || (code !== undefined && code >= 200 && code <= 299),
      // 4, 17, 32, 613: too many calls, by app, user, page or custom limit. 80000 and up: the same, by kind of business use.
      rateLimited: code === 4 || code === 17 || code === 32 || code === 613 || (code !== undefined && code >= 80000 && code <= 80014),
    });
  }
}

/** The request got no usable answer: Meta may or may not have acted on it. */
export class GraphNetworkError extends PlatformError {
  constructor(message: string, neverSent = false) {
    super(message, { certainlyNotSent: neverSent });
  }
}

/** Below every route's time limit, so a hanging call ends as an error we can record. */
const TIMEOUT_MS = 20_000;
const NEVER_CONNECTED = new Set(["ENOTFOUND", "ECONNREFUSED", "EAI_AGAIN", "ENETUNREACH", "EHOSTUNREACH"]);

/** One request to Meta. Any fault on the way comes out as a GraphNetworkError. */
export async function callMeta(path: string, url: URL, init: RequestInit = {}): Promise<Response> {
  try {
    return await callOut("meta", path, url, { ...init, timeoutMs: TIMEOUT_MS });
  } catch (err) {
    const code = (err as { cause?: { code?: string } })?.cause?.code ?? "";
    throw new GraphNetworkError(`Graph API: ${(err as Error).message}${code ? ` (${code})` : ""}`, NEVER_CONNECTED.has(code));
  }
}

function appSecretProof(token: string) {
  return createHmac("sha256", metaConfig().appSecret).update(token).digest("hex");
}

export function channelToken(ch: Pick<ChannelRow, "access_token" | "name">): string {
  if (!ch.access_token) throw new PlatformError(`${ch.name} محتاجة تتربط تاني من الإعدادات`, { permission: true }, { name: ch.name });
  return decryptSecret(ch.access_token, tokenEncryptionKey());
}

export async function graph<T>(
  path: string,
  token: string,
  opts: { method?: "GET" | "POST" | "DELETE"; params?: Record<string, string>; json?: object } = {},
): Promise<T> {
  const url = new URL(`https://graph.facebook.com/${metaConfig().graphVersion}/${path.replace(/^\//, "")}`);
  const auth = { access_token: token, appsecret_proof: appSecretProof(token) };
  const method = opts.method ?? "GET";

  let res: Response;
  if (method === "GET" || method === "DELETE") {
    for (const [k, v] of Object.entries({ ...(opts.params ?? {}), ...auth })) url.searchParams.set(k, v);
    res = await callMeta(path, url, { method });
  } else if (opts.json) {
    for (const [k, v] of Object.entries(auth)) url.searchParams.set(k, v);
    res = await callMeta(path, url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(opts.json) });
  } else {
    res = await callMeta(path, url, {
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

/** Meta takes this many reads in one request. */
export const BATCH_SIZE = 50;

/**
 * Many reads in one request (Graph API batch). Each has an answer of its own, in order: what was
 * asked for, the error for that one alone, or null when Meta ran out of time for it. Throws when
 * the request as a whole failed. Meta counts every read in it towards its limits.
 */
export async function graphMany<T>(reads: { id: string; fields: string }[], token: string): Promise<(T | GraphError | null)[]> {
  const batch = reads.map((r) => ({ method: "GET", relative_url: `${encodeURIComponent(r.id)}?${new URLSearchParams({ fields: r.fields })}` }));
  const res = await graph<({ code: number; body: string } | null)[]>("", token, { method: "POST", params: { batch: JSON.stringify(batch), include_headers: "false" } });
  if (!Array.isArray(res) || res.length !== reads.length) throw new GraphNetworkError("Graph API: the answer doesn't fit the batch");
  return res.map((one) => {
    if (!one) return null;
    let body: { error?: { message: string; code: number } } & T;
    try {
      body = JSON.parse(one.body);
    } catch {
      return null;
    }
    return one.code >= 400 || body.error ? new GraphError(body.error?.message ?? `Graph API ${one.code}`, one.code, body.error?.code) : body;
  });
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

/** The channel's own posts from the last `sinceDays` days, with their numbers. */
export const channelPosts = (ch: ChannelRow, sinceDays: number) =>
  ch.platform === "facebook" ? facebookPosts(ch, sinceDays) : instagramMedia(ch, sinceDays);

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
 * the person's last message; outbound.ts checks that window first.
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

/**
 * Chats where the person wrote last, and what they wrote since a time: who is still waiting when a
 * page comes to a new workspace. Meta shows the details of about 20 messages of a chat.
 */
export async function fetchUnansweredMessages(ch: ChannelRow, sinceIso: string): Promise<IncomingMessage[]> {
  type Msg = { id: string; message?: string; created_time: string; from?: { id?: string } };
  type Chats = { data: { updated_time?: string; messages?: { data?: Msg[] } }[]; paging?: { next?: string; cursors?: { after?: string } } };
  const since = Date.parse(sinceIso);
  const own = [ch.external_id, ch.page_id];
  const out: IncomingMessage[] = [];
  let after: string | undefined;
  for (let page = 0; page < 10; page++) {
    const res: Chats = await graph<Chats>(`${ch.page_id}/conversations`, channelToken(ch), {
      params: { platform: ch.platform === "instagram" ? "instagram" : "messenger", limit: "25", fields: "updated_time,messages.limit(20){id,message,created_time,from}", ...(after ? { after } : {}) },
    });
    for (const chat of res.data) {
      const all = (chat.messages?.data ?? []).filter((m) => m.from?.id).sort((a, b) => Date.parse(a.created_time) - Date.parse(b.created_time));
      const person = all.at(-1)?.from?.id;
      if (!person || own.includes(person)) continue; // the page had the last word
      for (const m of all) {
        if (m.from!.id !== person || Date.parse(m.created_time) < since) continue;
        out.push({ type: "message", platform: ch.platform, accountId: ch.external_id, contactId: person, messageId: m.id, text: m.message || ATTACHMENT_TEXT, fromPage: false, createdAt: new Date(m.created_time).toISOString(), raw: m });
      }
    }
    const last = res.data.at(-1)?.updated_time;
    after = res.paging?.next ? res.paging.cursors?.after : undefined;
    if (!after || (last && Date.parse(last) < since)) break; // newest first: the rest are older
  }
  return out.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/** What the account is called now. Fails when its connection no longer works. */
export async function getChannelInfo(ch: ChannelRow): Promise<{ name: string | null; username: string | null }> {
  const fields = ch.platform === "instagram" ? "username,name" : "name";
  const r = await graph<{ name?: string; username?: string }>(ch.external_id, channelToken(ch), { params: { fields } });
  // As when it was connected: an Instagram account goes by its username.
  return { name: r.username || r.name || null, username: r.username ?? null };
}

/** Hides a comment from the public (spam). */
export async function hideComment(ch: ChannelRow, commentId: string): Promise<void> {
  const params: Record<string, string> = ch.platform === "facebook" ? { is_hidden: "true" } : { hide: "true" };
  const r = await graph<{ success?: boolean }>(commentId, channelToken(ch), { method: "POST", params });
  if (r.success !== true) throw new GraphNetworkError("Graph API: the answer doesn't say that the comment was hidden");
}

/** Whether a comment is hidden now. */
export async function isCommentHidden(ch: ChannelRow, commentId: string): Promise<boolean | null> {
  const field = ch.platform === "facebook" ? "is_hidden" : "hidden";
  const r = await graph<Record<string, unknown>>(commentId, channelToken(ch), { params: { fields: field } });
  return typeof r[field] === "boolean" ? r[field] : null;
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
