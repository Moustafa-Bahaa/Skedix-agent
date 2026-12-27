import { createHmac, timingSafeEqual } from "node:crypto";
import type { IncomingEvent, InvalidEvent, Platform } from "@/shared/types";
import { facebookWebhook } from "./adapters/facebook";
import { instagramWebhook } from "./adapters/instagram";
import { obj, str, type WebhookEntry } from "./adapters/shared";

/** Verifies X-Hub-Signature-256 against the raw request body. */
export function verifySignature(rawBody: string, header: string | null, appSecret: string): boolean {
  if (!header || !header.startsWith("sha256=")) return false;
  const expected = createHmac("sha256", appSecret).update(rawBody, "utf8").digest("hex");
  const given = header.slice("sha256=".length);
  if (given.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(given, "hex"), Buffer.from(expected, "hex"));
}

const ADAPTERS: Record<string, { platform: Platform; read: typeof facebookWebhook }> = {
  page: { platform: "facebook", read: facebookWebhook },
  instagram: { platform: "instagram", read: instagramWebhook },
};

/**
 * Turns a Meta webhook payload into new comments and private messages, in order.
 * Comment edits and removals, comments without text, and the account's own comments are
 * left out (otherwise the agent would answer its own replies). Echoes of private messages
 * are kept so the thread shows them. What should have been an event but can't be read
 * comes back as `invalid`: one bad item never holds up the others.
 */
export function readWebhook(payload: unknown): { events: IncomingEvent[]; invalid: InvalidEvent[] } {
  const out: { events: IncomingEvent[]; invalid: InvalidEvent[] } = { events: [], invalid: [] };
  const p = obj(payload) as { object?: string; entry?: WebhookEntry[] };
  const adapter = Object.hasOwn(ADAPTERS, p.object ?? "") ? ADAPTERS[p.object as string] : null;
  if (!adapter || !Array.isArray(p.entry)) return out;
  for (const entry of p.entry) {
    const accountId = str(entry?.id);
    if (!accountId) continue;
    for (const r of adapter.read(accountId, { changes: list(entry.changes), messaging: list(entry.messaging) })) {
      if (!r) continue;
      if ("invalid" in r) out.invalid.push(r.invalid);
      else out.events.push(r);
    }
  }
  return out;
}

const list = <T>(v: T[] | undefined): T[] => (Array.isArray(v) ? v : []);
