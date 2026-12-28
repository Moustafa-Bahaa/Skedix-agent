import { NextResponse, type NextRequest } from "next/server";
import { telegramConfig } from "@/config";
import { sameText } from "@/lib/crypto";
import { findWorkspaceByLinkCode, updateWorkspace } from "@/lib/db";
import { traced } from "@/lib/route";
import { linkIsFresh, parseStartCommand, sendTelegram } from "@/lib/telegram";

export const runtime = "nodejs";

/** Telegram calls this for every message to the bot. Only "/start <code>" does something. */
export const POST = traced("telegram", async (req: NextRequest) => {
  if (!sameText(req.headers.get("x-telegram-bot-api-secret-token"), telegramConfig().webhookSecret)) {
    return new NextResponse("Forbidden", { status: 403 });
  }
  const cmd = parseStartCommand(await req.json().catch(() => null));
  if (!cmd) return NextResponse.json({ ok: true });
  const ws = cmd.code && linkIsFresh(cmd.code) ? await findWorkspaceByLinkCode(cmd.code) : null;
  if (!ws) {
    await sendTelegram(cmd.chatId, "افتح البوت من زرار «اربط تليجرام» في الإعدادات عشان نعرف أنهي حساب ده.").catch(() => {});
    return NextResponse.json({ ok: true });
  }
  await updateWorkspace(ws.id, { telegram_chat_id: cmd.chatId, telegram_link_code: null });
  await sendTelegram(cmd.chatId, `تمام، هبعتلك هنا طلبات الشغل والشكاوى اللي بتوصل لـ ${ws.name}.`).catch(() => {});
  return NextResponse.json({ ok: true });
});
