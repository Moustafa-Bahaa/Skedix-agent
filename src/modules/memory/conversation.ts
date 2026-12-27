import { recentMessages } from "@/lib/db";
import type { ConversationRow, MessageRow } from "@/shared/types";

/** One earlier message, as the model sees it. */
export interface Turn {
  fromPage: boolean;
  text: string;
}

export const turn = (m: MessageRow): Turn => ({ fromPage: m.direction === "out", text: m.text });

/** Conversation memory: what was said before in this chat or comment thread, oldest first. */
export async function conversationMemory(conv: ConversationRow, msg: MessageRow): Promise<Turn[]> {
  return (await recentMessages(conv.id, 12)).filter((m) => m.id !== msg.id).map(turn);
}
