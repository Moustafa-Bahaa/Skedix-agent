import { createHmac } from "node:crypto";
import { env } from "../env";

/**
 * Minimal Graph API client for one Facebook Page and its linked Instagram
 * professional account. Phase 1 uses Standard Access on pages the owner
 * manages, so no App Review is needed.
 */

export interface PostMetrics {
  id: string;
  platform: "facebook" | "instagram";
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

function appSecretProof(token: string) {
  return createHmac("sha256", env().META_APP_SECRET).update(token).digest("hex");
}

async function graph<T>(
  path: string,
  opts: { method?: "GET" | "POST"; params?: Record<string, string> } = {},
): Promise<T> {
  const e = env();
  const token = e.FB_PAGE_ACCESS_TOKEN;
  const url = new URL(`https://graph.facebook.com/${e.META_GRAPH_VERSION}/${path.replace(/^\//, "")}`);
  const params = new URLSearchParams({
    ...(opts.params ?? {}),
    access_token: token,
    appsecret_proof: appSecretProof(token),
  });

  let res: Response;
  if ((opts.method ?? "GET") === "GET") {
    params.forEach((v, k) => url.searchParams.set(k, v));
    res = await fetch(url, { method: "GET" });
  } else {
    res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: params,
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

export async function getFacebookPosts(sinceDays = 7): Promise<PostMetrics[]> {
  const since = Math.floor(Date.now() / 1000) - sinceDays * 86400;
  const res = await graph<{ data: FbPost[] }>(`${env().FB_PAGE_ID}/posts`, {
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

export async function getInstagramMedia(sinceDays = 7): Promise<PostMetrics[]> {
  const cutoff = Date.now() - sinceDays * 86400 * 1000;
  const res = await graph<{ data: IgMedia[] }>(`${env().IG_USER_ID}/media`, {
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

export async function getRecentPosts(sinceDays = 7): Promise<PostMetrics[]> {
  const [fb, ig] = await Promise.allSettled([getFacebookPosts(sinceDays), getInstagramMedia(sinceDays)]);
  const out: PostMetrics[] = [];
  if (fb.status === "fulfilled") out.push(...fb.value);
  else console.error("[graph] facebook posts failed:", fb.reason);
  if (ig.status === "fulfilled") out.push(...ig.value);
  else console.error("[graph] instagram media failed:", ig.reason);
  return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** Text of the post a comment belongs to, for context. Best effort. */
export async function getPostText(platform: "facebook" | "instagram", postId: string): Promise<string | null> {
  try {
    if (platform === "facebook") {
      const p = await graph<{ message?: string }>(postId, { params: { fields: "message" } });
      return p.message ?? null;
    }
    const m = await graph<{ caption?: string }>(postId, { params: { fields: "caption" } });
    return m.caption ?? null;
  } catch {
    return null;
  }
}

// ---------- Writing (only ever called after approval or by the auto-reply policy) ----------

export async function replyToComment(
  platform: "facebook" | "instagram",
  commentId: string,
  message: string,
): Promise<{ id: string }> {
  if (platform === "facebook") {
    return graph<{ id: string }>(`${commentId}/comments`, { method: "POST", params: { message } });
  }
  return graph<{ id: string }>(`${commentId}/replies`, { method: "POST", params: { message } });
}
