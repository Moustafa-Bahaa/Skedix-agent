import { telegramConfig } from "@/config";
import { randomCode } from "./crypto";
import { callOut } from "./external";

/**
 * Free alerts through a Telegram bot. The owner opens
 * t.me/<bot>?start=<workspace link code>; the bot's webhook stores the chat id.
 */

export function telegramReady() {
  const c = telegramConfig();
  return Boolean(c.botToken && c.botUsername);
}

export function telegramConnectLink(code: string) {
  return `https://t.me/${telegramConfig().botUsername}?start=${encodeURIComponent(code)}`;
}

export async function telegramApi<T = unknown>(method: string, body: object): Promise<T> {
  const res = await callOut("telegram", method, `https://api.telegram.org/bot${telegramConfig().botToken}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    timeoutMs: 15_000,
  });
  const json = (await res.json().catch(() => ({}))) as { ok?: boolean; result?: T; description?: string };
  // The status tells whether trying again can help: 403 is a blocked bot, 429 too many messages.
  if (!json.ok) throw Object.assign(new Error(`Telegram ${method}: ${json.description ?? res.status}`), { status: res.status });
  return json.result as T;
}

export async function sendTelegram(chatId: string, text: string): Promise<void> {
  if (!telegramReady()) return;
  await telegramApi("sendMessage", { chat_id: chatId, text, disable_web_page_preview: true });
}

/** A link works for this long. When it was made is part of the code. */
const LINK_MINUTES = 15;
export const newLinkCode = (now = Date.now()) => `${now.toString(36)}-${randomCode(12)}`;
export function linkIsFresh(code: string, now = Date.now()): boolean {
  const made = parseInt(code.split("-", 1)[0], 36);
  return code.includes("-") && made <= now && now - made <= LINK_MINUTES * 60_000;
}

/** Reads "/start <code>" sent to the bot. */
export function parseStartCommand(update: unknown): { chatId: string; code: string | null } | null {
  const msg = (update as { message?: { chat?: { id?: number | string }; text?: string } })?.message;
  if (!msg?.chat?.id || typeof msg.text !== "string") return null;
  const m = msg.text.trim().match(/^\/start(?:@\w+)?(?:\s+(\S+))?$/);
  if (!m) return null;
  return { chatId: String(msg.chat.id), code: m[1] ?? null };
}
