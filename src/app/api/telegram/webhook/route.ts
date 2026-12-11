import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { findWorkspaceByLinkCode, updateWorkspace } from "@/lib/db";
import { env } from "@/lib/env";
import { parseStartCommand, sendTelegram } from "@/lib/telegram";

export const runtime = "nodejs";

function secretOk(given: string | null, expected: string) {
  if (!expected || !given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Telegram calls this for every message to the bot. Only "/start <code>" does something. */
export async function POST(req: NextRequest) {
  const e = env();
  if (!secretOk(req.headers.get("x-telegram-bot-api-secret-token"), e.TELEGRAM_WEBHOOK_SECRET)) {
    return new NextResponse("Forbidden", { status: 403 });
  }
  const cmd = parseStartCommand(await req.json().catch(() => null));
  if (!cmd) return NextResponse.json({ ok: true });
  const ws = cmd.code ? await findWorkspaceByLinkCode(cmd.code) : null;
  if (!ws) {
    await sendTelegram(cmd.chatId, "افتح البوت من زرار «اربط تليجرام» في الإعدادات عشان نعرف أنهي حساب ده.").catch(() => {});
    return NextResponse.json({ ok: true });
  }
  await updateWorkspace(ws.id, { telegram_chat_id: cmd.chatId, telegram_link_code: null });
  await sendTelegram(cmd.chatId, `تمام، هبعتلك هنا طلبات الشغل والشكاوى اللي بتوصل لـ ${ws.name}.`).catch(() => {});
  return NextResponse.json({ ok: true });
}
