import { NextResponse } from "next/server";
import { apiError, requireApi } from "@/lib/auth";
import { findOwnChannel, logAction, releaseChannel } from "@/lib/db";
import { NotFoundError } from "@/shared/errors";
import { log } from "@/shared/log";

export const runtime = "nodejs";

/** Disconnects a channel: its token is deleted and new events from it are ignored. History stays. Another workspace may connect it from now on. */
export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { ws, user } = await requireApi({ admin: true });
    const { id } = await ctx.params;
    const ch = await findOwnChannel(ws.id, id);
    if (!ch) throw new NotFoundError();
    if (await releaseChannel(ws.id, ch.id)) await logAction(ws, "channel_disconnected", ch.id, { actor: user.id, page: ch.name, platform: ch.platform }).catch((e) => log.error("[audit]", e));
    return NextResponse.json({ ok: true });
  } catch (err) {
    return apiError(err);
  }
}
