import { z } from "zod";
import { storable } from "@/shared/text";
import type { ChannelRow, EventRow, IncomingEvent } from "@/shared/types";

/**
 * The one shape every incoming comment and private message has, whatever platform it came
 * from and however it reached us. Pure: no database, no network.
 *
 * The stored row (EventRow) adds what is only known later: the conversation and message it
 * became, its status, and the raw payload.
 */

export type EventSource = EventRow["source"];

/** Platform ids are opaque, but never empty, endless or full of control characters. */
const Id = z.string().min(1).max(1000).regex(/^[^\u0000-\u001f\u007f]+$/, "has control characters");
const MAX_CONTENT = 20_000;
const DAY_MS = 86400_000;

const When = z.iso.datetime().refine((t) => Date.parse(t) <= Date.now() + DAY_MS, "is in the future");

export const NormalizedEventSchema = z.object({
  workspaceId: z.string().min(1),
  channelId: z.string().min(1),
  platform: z.enum(["facebook", "instagram"]),
  type: z.enum(["comment", "message"]),
  /** "out": the account wrote it itself (an echo of a private message). */
  direction: z.enum(["in", "out"]),
  externalId: Id,
  /** What ties events into one conversation: the top comment, or the other person in a private chat. */
  threadKey: Id,
  postId: Id.nullable(),
  parentId: Id.nullable(),
  sender: z.object({ id: Id.nullable(), name: z.string().max(500).nullable() }),
  /** The person on the other side: the sender, except for echoes. */
  contactId: Id.nullable(),
  content: z.string().min(1).max(MAX_CONTENT),
  occurredAt: When,
  /** Replies the account had already written when the event was read (sync only). */
  ownReplies: z.array(z.object({ id: Id, text: z.string(), createdAt: z.string() })).optional(),
});
export type NormalizedEvent = z.infer<typeof NormalizedEventSchema>;

/** An event as an adapter read it, placed in the workspace and channel it belongs to. */
export function normalize(ev: IncomingEvent, channel: Pick<ChannelRow, "id" | "workspace_id" | "platform">): NormalizedEvent {
  const base = { workspaceId: channel.workspace_id, channelId: channel.id, platform: channel.platform, content: storable(ev.text), occurredAt: ev.createdAt };
  if (ev.type === "comment") {
    return {
      ...base,
      type: "comment",
      direction: "in",
      externalId: ev.externalId,
      threadKey: ev.parentId ?? ev.externalId, // replies to a comment join the top comment's thread
      postId: ev.postId,
      parentId: ev.parentId,
      sender: { id: ev.authorId, name: ev.authorName && storable(ev.authorName).slice(0, 500) },
      contactId: ev.authorId,
      ...(ev.pageReplies?.length ? { ownReplies: ev.pageReplies.map((r) => ({ ...r, text: storable(r.text) })) } : {}),
    };
  }
  return {
    ...base,
    type: "message",
    direction: ev.fromPage ? "out" : "in",
    externalId: ev.messageId,
    threadKey: ev.contactId,
    postId: null,
    parentId: null,
    sender: { id: ev.fromPage ? ev.accountId : ev.contactId, name: null },
    contactId: ev.contactId,
  };
}

/** Why an event can't be processed, or null when it is fine. Never repeats what the person wrote. */
export function invalidReason(event: NormalizedEvent): string | null {
  const r = NormalizedEventSchema.safeParse(event);
  return r.success ? null : r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ").slice(0, 500);
}
