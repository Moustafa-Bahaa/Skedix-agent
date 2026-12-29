import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { apiError, readBody, requireApi } from "@/lib/auth";
import { datesOf, DocumentInput } from "@/modules/knowledge/item";
import { readDocument, removeDocument, saveDocument } from "@/modules/knowledge/manage";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };
const Body = z.strictObject({ version: z.number().int().min(1), document: DocumentInput });

export async function GET(_req: NextRequest, ctx: Ctx) {
  try {
    const { ws } = await requireApi();
    const doc = await readDocument(ws, (await ctx.params).id);
    return NextResponse.json({ ...doc, dates: datesOf(doc) });
  } catch (err) {
    return apiError(err);
  }
}

export async function PUT(req: NextRequest, ctx: Ctx) {
  try {
    const { ws, user } = await requireApi({ admin: true });
    const { version, document } = await readBody(req, Body);
    return NextResponse.json(await saveDocument(ws, document, user.id, { id: (await ctx.params).id, version }));
  } catch (err) {
    return apiError(err);
  }
}

export async function DELETE(_req: NextRequest, ctx: Ctx) {
  try {
    const { ws, user } = await requireApi({ admin: true });
    await removeDocument(ws, (await ctx.params).id, user.id);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return apiError(err);
  }
}
