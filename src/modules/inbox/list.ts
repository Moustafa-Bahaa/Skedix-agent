import { type Focus, listConversations } from "@/lib/db";
import { type Bucket, isStuck, REASON, WAITING } from "@/modules/conversations/rules";
import { isUuid } from "@/shared/text";
import type { ConversationRow, Platform, WorkspaceRow } from "@/shared/types";

/** The list of conversations, a page at a time. Read by the inbox screen and by GET /api/conversations. */

const PAGE = 50;

export interface InboxQuery {
  platform?: Platform;
  kind?: "comment" | "message";
  bucket: Bucket;
  focus?: Focus;
  search?: string;
}

const oneOf = <T extends string>(x: string | null | undefined, all: readonly T[]) => all.find((a) => a === x);

/** From the address: p, k, t, f and q. What it doesn't know it ignores. */
export function inboxQuery(p: Partial<Record<"p" | "k" | "t" | "f" | "q", string | null>>): InboxQuery {
  const focus = oneOf<Focus>(p.f, ["unread", "important", "mine"]);
  const search = p.q?.trim().slice(0, 100) || undefined;
  return {
    platform: oneOf<Platform>(p.p, ["facebook", "instagram"]), kind: oneOf(p.k, ["comment", "message"] as const), focus, search,
    // Searching, or picking a focus, looks everywhere unless a tab was picked.
    bucket: oneOf<Bucket>(p.t, ["wait", "auto", "answered", "closed", "all"]) ?? (search || focus ? "all" : "wait"),
  };
}

/** Where a conversation stands, in one word. The screens have the names. */
export type RowState =
  | "error" | "unknown_send" | "maybe_spam" | "needs_reply" | "stuck" | "waiting_meta" | "queued" | "reading" | "quick_reply" | "auto_reply"
  | "answered_there" | "answered" | "no_words" | "done" | "spam" | "deleted" | "closed" | "moved";

export function stateOf(c: Pick<ConversationRow, "status" | "kind" | "decision_reason" | "last_inbound_at">): RowState {
  const r = c.decision_reason ?? "";
  switch (c.status) {
    case "error":
      return "error";
    case "pending_approval":
    case "needs_owner":
      return r === REASON.sendUnknown ? "unknown_send" : r.startsWith("might be spam") ? "maybe_spam" : "needs_reply";
    case "new":
      return isStuck(c) ? "stuck" : r === REASON.waitingAutomation ? "waiting_meta" : r === REASON.backlog || r.startsWith(REASON.working) ? "queued" : "reading";
    case "auto_replied":
      return r.startsWith(REASON.quickReply) ? "quick_reply" : "auto_reply";
    case "replied":
      return r === REASON.answeredOnPlatform ? "answered_there" : "answered";
    case "done":
      return r === REASON.noWords ? "no_words" : r === REASON.pageMoved ? "moved" : "done";
    default:
      return r.startsWith("spam") || r === REASON.hiddenByOwner ? "spam" : r === REASON.deletedOnPlatform ? "deleted" : "closed";
  }
}

/** What one line of the list needs. */
export interface InboxRow {
  id: string;
  /** With the id, its place in the list. */
  at: string;
  name: string | null;
  platform: Platform;
  kind: "comment" | "message";
  text: string;
  /** The last message was deleted by whoever wrote it, and none before it can stand in. */
  deleted: boolean;
  category: string | null;
  state: RowState;
  /** Someone has to do something about it. */
  open: boolean;
  unread: boolean;
  important: boolean;
  assignedTo: string | null;
}

export function rowOf(c: ConversationRow): InboxRow {
  const open = WAITING.includes(c.status) || isStuck(c);
  return {
    id: c.id, at: c.last_message_at, name: c.contact_name, platform: c.platform, kind: c.kind, text: (c.last_message_text ?? "").slice(0, 200), category: c.category, state: stateOf(c),
    deleted: c.kind === "message" && !c.last_message_text && Boolean(c.context_rev),
    open, unread: Boolean(c.unread), important: c.priority === 2 && (open || c.status === "new"), assignedTo: c.assigned_to ?? null,
  };
}

export interface InboxPage {
  rows: InboxRow[];
  /** There are older ones than the last row. */
  more: boolean;
}

/** `after`: the last row already seen. The next page starts right below it, whatever came in meanwhile. */
export async function inboxPage(ws: WorkspaceRow, userId: string, q: InboxQuery, after?: { at: string; id: string }): Promise<InboxPage> {
  const rows = await listConversations(ws.id, { ...q, userId, after, limit: PAGE + 1 });
  return { rows: rows.slice(0, PAGE).map(rowOf), more: rows.length > PAGE };
}

/** The place after a row, as the address carries it: "time_id". Null when it isn't one. */
export function placeOf(cursor: string | null): { at: string; id: string } | null {
  const [at, id] = (cursor ?? "").split("_");
  return at && id && isUuid(id) && /^\d{4}-\d\d-\d\d[T ][\d:.]+(?:Z|[+-]\d\d(?::?\d\d)?)$/.test(at) && !Number.isNaN(Date.parse(at)) ? { at, id } : null;
}
