import type { ConversationRow, MessageRow } from "@/shared/types";

/** Which earlier messages the model gets to see. Pure. */

/** One earlier message, as the model sees it. */
export interface Turn {
  fromPage: boolean;
  text: string;
}

export const turn = (m: Pick<MessageRow, "direction" | "text">): Turn => ({ fromPage: m.direction === "out", text: m.text });

/** The newest that fit in both. Older ones rarely matter, and every one costs and is somebody's words. */
export const WINDOW = { turns: 8, chars: 2400, each: 400 };

/**
 * Oldest first, without the message being answered. A row of another workspace or conversation, or one the
 * person deleted, never gets through: the query leaves them out already, and this doesn't count on it.
 */
export function historyWindow(rows: MessageRow[], conv: Pick<ConversationRow, "id" | "workspace_id">, msg: Pick<MessageRow, "id">, limits = WINDOW): Turn[] {
  const mine = rows.filter((m) => m.conversation_id === conv.id && m.workspace_id === conv.workspace_id && m.id !== msg.id && !m.deleted_at && m.text.trim());
  const out: Turn[] = [];
  let chars = 0;
  for (const m of mine.reverse()) {
    const t = turn(m);
    t.text = t.text.slice(0, limits.each);
    chars += t.text.length;
    if (out.length >= limits.turns || chars > limits.chars) break;
    out.unshift(t);
  }
  return out;
}
