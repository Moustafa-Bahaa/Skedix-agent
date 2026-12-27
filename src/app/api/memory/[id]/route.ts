import { NextResponse, type NextRequest } from "next/server";
import { apiError, requireApi } from "@/lib/auth";
import { removeNote } from "@/modules/memory/notes";

export const runtime = "nodejs";

export async function DELETE(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { ws, user } = await requireApi({ admin: true });
    await removeNote(ws, (await ctx.params).id, user.id);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return apiError(err);
  }
}
