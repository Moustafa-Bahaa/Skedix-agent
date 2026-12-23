import { NextResponse } from "next/server";
import { apiError, requireApi } from "@/lib/auth";
import { findOwnChannel, updateChannel } from "@/lib/db";
import { NotFoundError } from "@/shared/errors";

export const runtime = "nodejs";

/** Disconnects a channel: its token is deleted and new events from it are ignored. History stays. */
export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { ws } = await requireApi({ admin: true });
    const { id } = await ctx.params;
    const ch = await findOwnChannel(ws.id, id);
    if (!ch) throw new NotFoundError();
    await updateChannel(ch.id, { status: "disconnected", access_token: null });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return apiError(err);
  }
}
