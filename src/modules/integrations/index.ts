import { meta } from "@/lib/meta";
import { log } from "@/shared/log";
import type { ChannelRow, Platform, PostMetrics } from "@/shared/types";
import type { SocialPlatform } from "./platform";

/** One adapter per platform: a new name in Platform doesn't compile until it has one. */
const adapters: Record<Platform, SocialPlatform> = { facebook: meta, instagram: meta };

export const platformOf = (ch: Pick<ChannelRow, "platform">): SocialPlatform => adapters[ch.platform];

/** Recent posts on all of a workspace's channels, newest first. A channel that fails is skipped and logged. */
export async function getRecentPosts(channels: ChannelRow[], sinceDays = 7): Promise<PostMetrics[]> {
  const active = channels.filter((c) => c.status === "active");
  const results = await Promise.allSettled(active.map((c) => platformOf(c).posts(c, sinceDays)));
  const out: PostMetrics[] = [];
  results.forEach((r, i) => {
    if (r.status === "fulfilled") out.push(...r.value);
    else log.error(`[posts] ${active[i].name} failed:`, r.reason);
  });
  return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
