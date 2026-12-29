import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { apiError, readBody, requireApi } from "@/lib/auth";
import { reviewDocument } from "@/modules/knowledge/manage";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };
const Body = z.strictObject({ version: z.number().int().min(1), review: z.enum(["approve", "archive", "restore"]) });

export async function POST(req: NextRequest, ctx: Ctx) {
  try {
    const { ws, user } = await requireApi({ admin: true });
    const { version, review } = await readBody(req, Body);
    const { content: _c, ...doc } = await reviewDocument(ws, (await ctx.params).id, version, review, user.id);
    return NextResponse.json(doc);
  } catch (err) {
    return apiError(err);
  }
}
