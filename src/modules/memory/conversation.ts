import { recentMessages } from "@/lib/db";
import type { ConversationRow, MessageRow } from "@/shared/types";
import { historyWindow, type Turn } from "./window";

export { turn, type Turn } from "./window";

/** Conversation memory: what was said before in this chat or comment thread, oldest first. */
export const conversationMemory = async (conv: ConversationRow, msg: MessageRow): Promise<Turn[]> => historyWindow(await recentMessages(conv.id, 12), conv, msg);
