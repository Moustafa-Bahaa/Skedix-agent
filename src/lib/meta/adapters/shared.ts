import type { IncomingComment, IncomingMessage, InvalidEvent, PageReply, Platform } from "@/shared/types";

/** What both adapters need to read Meta's payloads. */

export const ATTACHMENT_TEXT = "(صورة أو ملف مرفق)";

/** One entry of a webhook payload, as Meta documents it. Every field may be missing. */
export interface WebhookEntry {
  id?: string;
  changes?: { field?: string; value?: Record<string, unknown> }[];
  messaging?: MessagingItem[];
}

interface MessagingItem {
  sender?: { id?: string };
  recipient?: { id?: string };
  timestamp?: number;
  message?: { mid?: string; text?: string; is_echo?: boolean; is_deleted?: boolean; attachments?: unknown[] };
}

/** An event, something that should have been one, or null for what is none of our business. */
export type Read<T> = T | { invalid: InvalidEvent } | null;

export const str = (v: unknown): string | null => (typeof v === "string" && v.length ? v : null);
export const obj = (v: unknown) => (v && typeof v === "object" ? v : {}) as Record<string, unknown>;

/** Webhook times are numbers (or, on some fields, dates as text). None given: now. Not a real time: null. */
export function webhookTime(v: unknown, unitMs: number): string | null {
  if (v === undefined || v === null) return new Date().toISOString();
  const d = typeof v === "string" && Number.isNaN(Number(v)) ? new Date(v) : new Date(Number(v) * unitMs);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

interface CommentFields {
  platform: Platform;
  accountId: string;
  externalId: string | null;
  postId: string | null;
  parentId: string | null;
  author: { id: string | null; name: string | null };
  text: string | null;
  createdAt: string | null;
  raw: unknown;
}

/** The checks every webhook comment goes through. Comments without text, and the account's own, are not for us. */
export function webhookComment(f: CommentFields): Read<IncomingComment> {
  if (!f.text || f.author.id === f.accountId) return null;
  const missing = [!f.externalId && "comment id", !f.postId && "post id", !f.createdAt && "time"].filter(Boolean);
  if (!f.externalId || !f.postId || !f.createdAt) {
    return { invalid: { platform: f.platform, accountId: f.accountId, type: "comment", externalId: f.externalId, reason: `missing or unreadable: ${missing.join(", ")}`, raw: f.raw } };
  }
  return {
    type: "comment",
    platform: f.platform,
    accountId: f.accountId,
    externalId: f.externalId,
    postId: f.postId,
    parentId: f.parentId === f.postId ? null : f.parentId,
    authorId: f.author.id,
    authorName: f.author.name,
    text: f.text,
    createdAt: f.createdAt,
    raw: f.raw,
  };
}

/** Private messages look the same on Messenger and Instagram. Read receipts, deletions and empty ones are not for us. */
export function webhookMessage(platform: Platform, accountId: string, item: MessagingItem): Read<IncomingMessage> {
  const msg = item?.message;
  if (!msg || msg.is_deleted) return null;
  const text = str(msg.text) ?? (msg.attachments?.length ? ATTACHMENT_TEXT : null);
  if (!text) return null;
  const sender = str(item.sender?.id);
  const recipient = str(item.recipient?.id);
  const mid = str(msg.mid);
  const createdAt = webhookTime(item.timestamp, 1);
  const missing = [!mid && "message id", !sender && "sender", !recipient && "recipient", !createdAt && "time"].filter(Boolean);
  if (!mid || !sender || !recipient || !createdAt) {
    return { invalid: { platform, accountId, type: "message", externalId: mid, reason: `missing or unreadable: ${missing.join(", ")}`, raw: item } };
  }
  const fromPage = Boolean(msg.is_echo) || sender === accountId;
  return { type: "message", platform, accountId, contactId: fromPage ? recipient : sender, messageId: mid, text, fromPage, createdAt, raw: item };
}

interface ApiComment {
  id: string;
  parentId: string | null;
  author: { id: string | null; name: string | null };
  text: string;
  at: string;
  ownReplies: PageReply[];
  raw: unknown;
}

/** A comment read from the Graph API, with the account's own later answers in its thread. */
export function apiComment(platform: Platform, accountId: string, postId: string, c: ApiComment): IncomingComment {
  const createdAt = new Date(c.at).toISOString();
  const pageReplies = c.ownReplies.filter((r) => r.createdAt >= createdAt);
  return {
    type: "comment",
    platform,
    accountId,
    externalId: c.id,
    postId,
    parentId: c.parentId,
    authorId: c.author.id,
    authorName: c.author.name,
    text: c.text,
    createdAt,
    raw: c.raw,
    ...(pageReplies.length ? { pageReplies } : {}),
  };
}

export const newer = (iso: string, since: number) => new Date(iso).getTime() > since;

export const asReply = (c: { id: string; text?: string; message?: string }, at: string): PageReply => ({
  id: c.id,
  text: c.text ?? c.message ?? "",
  createdAt: new Date(at).toISOString(),
});
