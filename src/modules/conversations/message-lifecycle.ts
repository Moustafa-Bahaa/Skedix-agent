import type { ConversationStatus } from "../../shared/types";

/**
 * What a message that is only read later (recovery, not wired yet) may change in a chat. Pure rules: the caller locks
 * and re-reads the rows. Whether work already begun is still good is decided in the database (lib/message-work.ts).
 */
export interface MessageVersion {
  id: string;
  at: string;
  direction: "in" | "out";
  deleted: boolean;
}
export interface ConversationVersion {
  status: ConversationStatus;
  latest: MessageVersion | null;
  unsettledSend: boolean;
}
export type MessageOrder = "older" | "equal" | "newer" | "invalid";
function millis(at: string): number {
  // Use canonical millisecond UTC strings; database adapters must normalize first.
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(at)) return NaN;
  const n = Date.parse(at);
  return Number.isFinite(n) && new Date(n).toISOString() === at ? n : NaN;
}
export function compareMessageTime(incoming: string, latest: string | null): MessageOrder {
  const a = millis(incoming), b = latest === null ? null : millis(latest);
  if (!Number.isFinite(a) || (b !== null && !Number.isFinite(b))) return "invalid";
  return b === null || a > b ? "newer" : a < b ? "older" : "equal";
}
const settled = (status: ConversationStatus) => status === "replied" || status === "auto_replied" || status === "done";

/** Historical or uncertain-order messages are never a new agent dispatch.
 * Equal timestamps have no reliable order, even if IDs sort differently.
 * This is a conservative state decision; it does not prove source coverage.
 */
export function decideHistoricalMessage(current: ConversationVersion | null, message: MessageVersion) {
  const order = compareMessageTime(message.at, current?.latest?.at ?? null);
  if (message.deleted || order === "invalid") return { store: false, order, status: current?.status ?? null, replacePreview: false, dispatch: false } as const;
  let status = current?.status ?? (message.direction === "in" ? "needs_owner" : "replied");
  if (current && order === "newer" && !current.unsettledSend && settled(current.status) && message.direction === "in") status = "needs_owner";
  return { store: true, order, status, replacePreview: order === "newer", dispatch: false } as const;
}
