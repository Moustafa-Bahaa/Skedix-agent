import { listContactConversations, messagesOf } from "@/lib/db";
import type { ChannelRow, ConversationRow, MessageRow, WorkspaceRow } from "@/shared/types";
import { turn, type Turn } from "./conversation";

/**
 * Customer memory: what this workspace already knows about the person who wrote. Read from
 * the conversations themselves, never copied, so deleting those deletes this too.
 */
export interface CustomerMemory {
  name: string | null;
  /** This one included. At most 50 are looked at. */
  conversations: number;
  firstSeen: string | null;
  lastWroteAt: string | null;
  categories: Record<string, number>;
  /** Their latest other conversations, newest first. */
  earlier: { at: string; category: string | null; turns: Turn[] }[];
}

const LOOK_BACK_MS = 90 * 86400_000;

const min = (xs: string[]) => xs.reduce<string | null>((a, b) => (a && Date.parse(a) <= Date.parse(b) ? a : b), null);
const max = (xs: string[]) => xs.reduce<string | null>((a, b) => (a && Date.parse(a) >= Date.parse(b) ? a : b), null);

export async function customerMemory({ ws, channel, conv, msg }: { ws: WorkspaceRow; channel: ChannelRow; conv: ConversationRow; msg: MessageRow }): Promise<CustomerMemory> {
  // Someone else may write in a comment thread; we only have the id of the person who started it.
  const stranger = conv.kind === "comment" && Boolean(msg.author_name && conv.contact_name && msg.author_name !== conv.contact_name);
  if (stranger || !conv.contact_id) {
    return { name: msg.author_name ?? conv.contact_name, conversations: 1, firstSeen: msg.created_at, lastWroteAt: msg.created_at, categories: {}, earlier: [] };
  }
  // What was said in private must never colour a public answer.
  const known = await listContactConversations(ws.id, channel.id, conv.contact_id, conv.kind === "comment" ? ["comment"] : ["comment", "message"]);
  const categories: Record<string, number> = {};
  for (const c of known) if (c.category) categories[c.category] = (categories[c.category] ?? 0) + 1;
  const recent = known.filter((c) => c.id !== conv.id && c.last_inbound_at && Date.now() - Date.parse(c.last_inbound_at) < LOOK_BACK_MS).slice(0, 3);
  const messages = recent.length ? await messagesOf(recent.map((c) => c.id), 30) : [];
  return {
    name: conv.contact_name,
    conversations: known.length,
    firstSeen: min(known.map((c) => c.created_at)),
    lastWroteAt: max(known.flatMap((c) => c.last_inbound_at ?? [])),
    categories,
    earlier: recent.map((c) => ({ at: c.last_inbound_at!, category: c.category, turns: messages.filter((m) => m.conversation_id === c.id).slice(-4).map(turn) })),
  };
}
