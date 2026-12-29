/** Reads the notice that a private message was deleted. Not an IncomingEvent: see modules/events/deletions.ts. */
import type { DeletionRead, Platform } from "@/shared/types";

const object = (v: unknown): Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {};
const id = (v: unknown): string | null =>
  typeof v === "string" && v.length > 0 && v.length <= 1000 && v.trim() === v && !/[\u0000-\u001f\u007f]/.test(v) ? v : null;

/** Only the known messaging[] envelope, after signature verification by the caller.
 * No raw payload, message body or attachment is returned, including on invalid input.
 * Field/value test deliveries are not accepted here; real compatibility is still a gate.
 */
export function readMessageDeletion(platform: Platform, accountId: string, item: unknown, now = Date.now()): DeletionRead {
  const envelope = object(item);
  const message = object(envelope.message);
  if (message.is_deleted === undefined || message.is_deleted === false) return { kind: "not_deletion" };
  if (message.is_deleted !== true) return { kind: "invalid", reason: "flag" };
  const account = id(accountId), sender = id(object(envelope.sender).id), recipient = id(object(envelope.recipient).id), mid = id(message.mid);
  if ((platform !== "instagram" && platform !== "facebook") || !account || !sender || !recipient || !mid || (sender === account) === (recipient === account)) {
    return { kind: "invalid", reason: "identity" };
  }
  const own = sender === account;
  if (message.is_echo !== undefined && message.is_echo !== own) return { kind: "invalid", reason: "direction" };
  const stamp = typeof envelope.timestamp === "number" || typeof envelope.timestamp === "string" ? String(envelope.timestamp) : "";
  if (!Number.isFinite(now) || !/^[1-9]\d{12}$/.test(stamp) || Number(stamp) > now + 86_400_000) return { kind: "invalid", reason: "time" };
  return { kind: "deletion", event: { type: "message_deleted", platform, accountId: account,
    contactId: own ? recipient : sender, messageId: mid, direction: own ? "out" : "in", occurredAt: new Date(Number(stamp)).toISOString() } };
}
