import { createHmac, timingSafeEqual } from "node:crypto";
import type { DeletionRead, IncomingEvent, InvalidEvent, Platform } from "@/shared/types";
import { facebookWebhook } from "./adapters/facebook";
import { diagnoseInstagramMessageChange, instagramWebhook } from "./adapters/instagram";
import { readMessageDeletion } from "./adapters/message-deletion";
import { obj, str, type WebhookEntry } from "./adapters/shared";

/** Verifies X-Hub-Signature-256 against the raw request body. */
export function verifySignature(rawBody: string, header: string | null, appSecret: string): boolean {
  const given = header?.match(/^sha256=([0-9a-f]{64})$/i)?.[1];
  if (!given) return false;
  const expected = createHmac("sha256", appSecret).update(rawBody, "utf8").digest("hex");
  return timingSafeEqual(Buffer.from(given, "hex"), Buffer.from(expected, "hex"));
}

const ADAPTERS: Record<string, { platform: Platform; read: typeof facebookWebhook }> = {
  page: { platform: "facebook", read: facebookWebhook },
  instagram: { platform: "instagram", read: instagramWebhook },
};

/** Fixed request-scoped counters. Outcomes partition items; platform/shape and reason
 * counters are dimensions, not additional outcomes. No external IDs or text are retained.
 */
export function webhookDiagnostics() {
  return { items: 0, recognized: 0, invalid: 0, ignored: 0, unsupported: 0, diagnosticOnly: 0,
    unknownObject: 0, malformedEnvelope: 0, missingAccount: 0,
    instagramComments: 0, facebookComments: 0, instagramMessages: 0, facebookMessages: 0,
    changesMessages: 0, changesSeconds: 0, changesMilliseconds: 0,
    invalidTime: 0, invalidAccount: 0, standby: 0, otherArrayItems: 0 };
}
export type WebhookDiagnostics = ReturnType<typeof webhookDiagnostics>;

export interface WebhookRead {
  events: IncomingEvent[];
  invalid: InvalidEvent[];
  deletions: { platform: Platform; accountId: string; read: Exclude<DeletionRead, { kind: "not_deletion" }> }[];
}

/**
 * Turns a Meta webhook payload into new comments and private messages, in order.
 * Comment edits and removals, comments without text, and the account's own comments are
 * left out (otherwise the agent would answer its own replies). Echoes of private messages
 * are kept so the thread shows them. What should have been an event but can't be read
 * comes back as `invalid`: one bad item never holds up the others. Notices that a private message
 * was deleted come back in `deletions`; whether anything is done with them is the caller's decision.
 */
export function readWebhook(payload: unknown, d = webhookDiagnostics()): WebhookRead {
  const out: WebhookRead = { events: [], invalid: [], deletions: [] };
  const p = obj(payload) as { object?: string; entry?: WebhookEntry[] };
  if (typeof p.object !== "string" || !Array.isArray(p.entry)) { d.malformedEnvelope++; return out; }
  const adapter = Object.hasOwn(ADAPTERS, p.object) ? ADAPTERS[p.object] : null;
  if (!adapter) { d.unknownObject++; return out; }
  const instagram = adapter.platform === "instagram";
  const add = (r: ReturnType<typeof facebookWebhook>[number], ignored: "ignored" | "unsupported") => {
    if (!r) { d[ignored]++; return; }
    if ("invalid" in r) {
      d.invalid++;
      if (r.invalid.reason.includes("time")) d.invalidTime++;
      if (r.invalid.reason.includes("sender") || r.invalid.reason.includes("recipient")) d.invalidAccount++;
      out.invalid.push(r.invalid);
      return;
    }
    d.recognized++;
    out.events.push(r);
  };
  for (const entry of p.entry) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) { d.malformedEnvelope++; continue; }
    const changes = list(entry.changes);
    const messaging = list(entry.messaging);
    if ((entry.changes !== undefined && !Array.isArray(entry.changes)) ||
        (entry.messaging !== undefined && !Array.isArray(entry.messaging))) d.malformedEnvelope++;
    const accountId = str(entry.id);
    if (!accountId) d.missingAccount++;
    d.items += changes.length + messaging.length;
    // Count unsupported entry arrays without exposing their names or inspecting their content.
    for (const [key, value] of Object.entries(entry)) {
      if (key === "changes" || key === "messaging") continue;
      if (key === "standby" && !Array.isArray(value)) { d.malformedEnvelope++; continue; }
      if (!Array.isArray(value)) continue;
      d.items += value.length;
      d.unsupported += value.length;
      if (key === "standby") d.standby += value.length;
      else d.otherArrayItems += value.length;
    }
    for (const change of changes) {
      if (instagram && change?.field === "messages") {
        d.instagramMessages++; d.changesMessages++;
        const result = diagnoseInstagramMessageChange(accountId, change.value);
        if (result === "validSeconds" || result === "validMilliseconds") {
          d.diagnosticOnly++;
          if (result === "validSeconds") d.changesSeconds++;
          else d.changesMilliseconds++;
        } else if (result === "unsupported") d.unsupported++;
        else {
          d.invalid++;
          if (result === "invalidTime") d.invalidTime++;
          if (result === "invalidAccount") d.invalidAccount++;
        }
        continue;
      }
      if (change?.field !== (instagram ? "comments" : "feed")) { d.unsupported++; continue; }
      if (!instagram && obj(change.value).item !== "comment") { d.unsupported++; continue; }
      if (instagram) d.instagramComments++; else d.facebookComments++;
      if (!accountId) { d.invalid++; d.invalidAccount++; continue; }
      add(adapter.read(accountId, { changes: [change] })[0], "ignored");
    }
    for (const item of messaging) {
      if (instagram) d.instagramMessages++; else d.facebookMessages++;
      if (!accountId) { d.invalid++; d.invalidAccount++; continue; }
      // Existing adapters decide which documented messaging[] events can enter the engine.
      const gone = readMessageDeletion(adapter.platform, accountId, item);
      if (gone.kind !== "not_deletion") out.deletions.push({ platform: adapter.platform, accountId, read: gone });
      const unsupported = !item?.message || item.message.is_deleted;
      add(adapter.read(accountId, { messaging: [item] })[0], unsupported ? "unsupported" : "ignored");
    }
  }
  return out;
}

const list = <T>(v: T[] | undefined): T[] => (Array.isArray(v) ? v : []);
