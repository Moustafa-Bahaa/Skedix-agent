import { NextResponse } from "next/server";
import { apiError, requireApi } from "@/lib/auth";
import { randomCode } from "@/lib/crypto";
import { updateWorkspace } from "@/lib/db";
import { telegramConnectLink, telegramReady } from "@/lib/telegram";

export const runtime = "nodejs";

/** POST: a fresh one-time link that connects this workspace to the person's Telegram. DELETE: stop alerts. */
export async function POST() {
  try {
    const { ws } = await requireApi({ admin: true });
    if (!telegramReady()) return NextResponse.json({ error: "بوت تليجرام لسه متظبطش", code: "telegram_not_ready" }, { status: 400 });
    const code = randomCode(12);
    await updateWorkspace(ws.id, { telegram_link_code: code });
    return NextResponse.json({ url: telegramConnectLink(code) });
  } catch (err) {
    return apiError(err);
  }
}

export async function DELETE() {
  try {
    const { ws } = await requireApi({ admin: true });
    await updateWorkspace(ws.id, { telegram_chat_id: null, telegram_link_code: null });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return apiError(err);
  }
}
