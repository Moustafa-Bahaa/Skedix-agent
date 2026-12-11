import { createHmac, timingSafeEqual } from "node:crypto";

/** Verifies X-Hub-Signature-256 against the raw request body. */
export function verifySignature(rawBody: string, header: string | null, appSecret: string): boolean {
  if (!header || !header.startsWith("sha256=")) return false;
  const expected = createHmac("sha256", appSecret).update(rawBody, "utf8").digest("hex");
  const given = header.slice("sha256=".length);
  if (given.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(given, "hex"), Buffer.from(expected, "hex"));
}

export interface IncomingComment {
  platform: "facebook" | "instagram";
  externalId: string; // comment id
  postId: string;
  parentId: string | null;
  authorId: string | null;
  authorName: string | null;
  text: string;
  createdAt: string;
}

interface Change {
  field?: string;
  value?: Record<string, unknown>;
}

interface Entry {
  id?: string;
  changes?: Change[];
}

const str = (v: unknown): string | null => (typeof v === "string" && v.length ? v : null);

/**
 * Turns a Meta webhook payload into new comments.
 * Skips edits/removals, comments without text, and anything written by the page itself
 * (otherwise the agent would answer its own replies).
 */
export function parseCommentEvents(
  payload: unknown,
  own: { pageId: string; igUserId: string; igUsername?: string },
): IncomingComment[] {
  const out: IncomingComment[] = [];
  if (!payload || typeof payload !== "object") return out;
  const p = payload as { object?: string; entry?: Entry[] };

  for (const entry of p.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const v = change.value ?? {};

      if (p.object === "page" && change.field === "feed") {
        if (v.item !== "comment" || v.verb !== "add") continue;
        const from = (v.from ?? {}) as Record<string, unknown>;
        const text = str(v.message);
        const commentId = str(v.comment_id);
        const postId = str(v.post_id);
        if (!text || !commentId || !postId) continue;
        if (str(from.id) === own.pageId) continue;
        const created =
          typeof v.created_time === "number"
            ? new Date(v.created_time * 1000).toISOString()
            : new Date().toISOString();
        out.push({
          platform: "facebook",
          externalId: commentId,
          postId,
          parentId: str(v.parent_id) === postId ? null : str(v.parent_id),
          authorId: str(from.id),
          authorName: str(from.name),
          text,
          createdAt: created,
        });
      }

      if (p.object === "instagram" && change.field === "comments") {
        const from = (v.from ?? {}) as Record<string, unknown>;
        const media = (v.media ?? {}) as Record<string, unknown>;
        const text = str(v.text);
        const commentId = str(v.id);
        const mediaId = str(media.id);
        if (!text || !commentId || !mediaId) continue;
        const fromId = str(from.id);
        const fromUser = str(from.username);
        if (fromId === own.igUserId) continue;
        if (own.igUsername && fromUser && fromUser.toLowerCase() === own.igUsername.toLowerCase()) continue;
        out.push({
          platform: "instagram",
          externalId: commentId,
          postId: mediaId,
          parentId: str(v.parent_id),
          authorId: fromId,
          authorName: fromUser,
          text,
          createdAt: new Date().toISOString(),
        });
      }
    }
  }
  return out;
}
