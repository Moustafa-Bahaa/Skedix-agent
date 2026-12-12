import { createHmac, timingSafeEqual } from "node:crypto";
import type { Platform } from "../db";

/** Verifies X-Hub-Signature-256 against the raw request body. */
export function verifySignature(rawBody: string, header: string | null, appSecret: string): boolean {
  if (!header || !header.startsWith("sha256=")) return false;
  const expected = createHmac("sha256", appSecret).update(rawBody, "utf8").digest("hex");
  const given = header.slice("sha256=".length);
  if (given.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(given, "hex"), Buffer.from(expected, "hex"));
}

export interface IncomingComment {
  type: "comment";
  platform: Platform;
  accountId: string; // the Page id or Instagram account id that received it
  externalId: string; // comment id
  postId: string;
  parentId: string | null; // the top comment this one answers, if any
  authorId: string | null;
  authorName: string | null;
  text: string;
  createdAt: string;
  /**
   * Replies the account itself already wrote in this thread after this comment
   * (from the Meta apps or a Business Suite automation). Filled by the sync only.
   */
  pageReplies?: PageReply[];
}

export interface PageReply {
  id: string;
  text: string;
  createdAt: string;
}

export interface IncomingMessage {
  type: "message";
  platform: Platform;
  accountId: string;
  /** The other person (sender of an inbound message, recipient of an echo). */
  contactId: string;
  messageId: string;
  text: string;
  /** True when the Page itself sent it (from Skedix, or from the Meta apps). */
  fromPage: boolean;
  createdAt: string;
}

export type IncomingEvent = IncomingComment | IncomingMessage;

interface Change {
  field?: string;
  value?: Record<string, unknown>;
}

interface MessagingItem {
  sender?: { id?: string };
  recipient?: { id?: string };
  timestamp?: number;
  message?: { mid?: string; text?: string; is_echo?: boolean; is_deleted?: boolean; attachments?: unknown[] };
}

interface Entry {
  id?: string;
  changes?: Change[];
  messaging?: MessagingItem[];
}

const str = (v: unknown): string | null => (typeof v === "string" && v.length ? v : null);

export const ATTACHMENT_TEXT = "(صورة أو ملف مرفق)";

/**
 * Turns a Meta webhook payload into new comments and private messages.
 * Skips comment edits/removals, empty comments, and comments written by the
 * account itself (otherwise the agent would answer its own replies).
 * Message echoes (sent by the Page) are kept so the thread shows them.
 */
export function parseWebhook(payload: unknown): IncomingEvent[] {
  const out: IncomingEvent[] = [];
  if (!payload || typeof payload !== "object") return out;
  const p = payload as { object?: string; entry?: Entry[] };
  const platform: Platform | null = p.object === "page" ? "facebook" : p.object === "instagram" ? "instagram" : null;
  if (!platform) return out;

  for (const entry of p.entry ?? []) {
    const accountId = str(entry.id);
    if (!accountId) continue;

    for (const change of entry.changes ?? []) {
      const v = change.value ?? {};

      if (platform === "facebook" && change.field === "feed") {
        if (v.item !== "comment" || v.verb !== "add") continue;
        const from = (v.from ?? {}) as Record<string, unknown>;
        const text = str(v.message);
        const commentId = str(v.comment_id);
        const postId = str(v.post_id);
        if (!text || !commentId || !postId) continue;
        if (str(from.id) === accountId) continue;
        const created =
          typeof v.created_time === "number" ? new Date(v.created_time * 1000).toISOString() : new Date().toISOString();
        out.push({
          type: "comment",
          platform,
          accountId,
          externalId: commentId,
          postId,
          parentId: str(v.parent_id) === postId ? null : str(v.parent_id),
          authorId: str(from.id),
          authorName: str(from.name),
          text,
          createdAt: created,
        });
      }

      if (platform === "instagram" && change.field === "comments") {
        const from = (v.from ?? {}) as Record<string, unknown>;
        const media = (v.media ?? {}) as Record<string, unknown>;
        const text = str(v.text);
        const commentId = str(v.id);
        const mediaId = str(media.id);
        if (!text || !commentId || !mediaId) continue;
        if (str(from.id) === accountId) continue;
        out.push({
          type: "comment",
          platform,
          accountId,
          externalId: commentId,
          postId: mediaId,
          parentId: str(v.parent_id),
          authorId: str(from.id),
          authorName: str(from.username),
          text,
          createdAt: new Date().toISOString(),
        });
      }
    }

    for (const m of entry.messaging ?? []) {
      const msg = m.message;
      if (!msg?.mid || msg.is_deleted) continue;
      const sender = str(m.sender?.id);
      const recipient = str(m.recipient?.id);
      if (!sender || !recipient) continue;
      const fromPage = Boolean(msg.is_echo) || sender === accountId;
      const text = str(msg.text) ?? (msg.attachments?.length ? ATTACHMENT_TEXT : null);
      if (!text) continue;
      out.push({
        type: "message",
        platform,
        accountId,
        contactId: fromPage ? recipient : sender,
        messageId: msg.mid,
        text,
        fromPage,
        createdAt: typeof m.timestamp === "number" ? new Date(m.timestamp).toISOString() : new Date().toISOString(),
      });
    }
  }
  return out;
}
