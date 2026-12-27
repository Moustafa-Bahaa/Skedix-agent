import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { apiError, readBody, requireApi } from "@/lib/auth";
import { KnowledgeInput } from "@/modules/knowledge/item";
import { removeKnowledge, updateKnowledge } from "@/modules/knowledge/manage";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };
const Body = z.strictObject({ version: z.number().int().min(1), item: KnowledgeInput });

export async function PUT(req: NextRequest, ctx: Ctx) {
  try {
    const { ws, user } = await requireApi({ admin: true });
    const { version, item } = await readBody(req, Body);
    return NextResponse.json(await updateKnowledge(ws, (await ctx.params).id, version, item, user.id));
  } catch (err) {
    return apiError(err);
  }
}

export async function DELETE(_req: NextRequest, ctx: Ctx) {
  try {
    const { ws, user } = await requireApi({ admin: true });
    await removeKnowledge(ws, (await ctx.params).id, user.id);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return apiError(err);
  }
}
