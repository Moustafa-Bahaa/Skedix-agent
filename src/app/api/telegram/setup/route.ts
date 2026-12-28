import { NextResponse, type NextRequest } from "next/server";
import { telegramConfig } from "@/config";
import { apiError, requireApi } from "@/lib/auth";
import { telegramApi, telegramReady } from "@/lib/telegram";

export const runtime = "nodejs";

/** Points the bot at this app (run once after the bot variables are set). */
export async function POST(req: NextRequest) {
  try {
    await requireApi({ admin: true });
    const { webhookSecret } = telegramConfig();
    if (!telegramReady() || !webhookSecret) {
      return NextResponse.json({ error: "Telegram variables are missing", code: "not_configured" }, { status: 400 });
    }
    await telegramApi("setWebhook", {
      url: `${req.nextUrl.origin}/api/telegram/webhook`,
      secret_token: webhookSecret,
      allowed_updates: ["message"],
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return apiError(err);
  }
}
