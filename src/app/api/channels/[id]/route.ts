import { NextResponse } from "next/server";
import { apiError, HttpError, requireApi } from "@/lib/auth";
import { getChannel, updateChannel } from "@/lib/db";

export const runtime = "nodejs";

/** Disconnects a channel: its token is deleted and new events from it are ignored. History stays. */
export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { ws } = await requireApi({ admin: true });
    const { id } = await ctx.params;
    const ch = await getChannel(id);
    if (ch.workspace_id !== ws.id) throw new HttpError(404, "Not found");
    await updateChannel(id, { status: "disconnected", access_token: null });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return apiError(err);
  }
}
