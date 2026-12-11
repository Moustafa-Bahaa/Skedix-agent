import { NextResponse, type NextRequest } from "next/server";
import { apiError, requireApi } from "@/lib/auth";
import { env } from "@/lib/env";
import { telegramApi, telegramReady } from "@/lib/telegram";

export const runtime = "nodejs";

/** Points the bot at this app (run once after the bot variables are set). */
export async function POST(req: NextRequest) {
  try {
    await requireApi({ admin: true });
    const e = env();
    if (!telegramReady() || !e.TELEGRAM_WEBHOOK_SECRET) {
      return NextResponse.json({ error: "Telegram variables are missing" }, { status: 400 });
    }
    await telegramApi("setWebhook", {
      url: `${req.nextUrl.origin}/api/telegram/webhook`,
      secret_token: e.TELEGRAM_WEBHOOK_SECRET,
      allowed_updates: ["message"],
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return apiError(err);
  }
}
