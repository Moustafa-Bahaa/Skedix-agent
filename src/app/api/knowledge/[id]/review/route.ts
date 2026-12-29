import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { apiError, readBody, requireApi } from "@/lib/auth";
import { reviewKnowledge, REVIEWS } from "@/modules/knowledge/manage";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };
const Body = z.strictObject({ version: z.number().int().min(1), review: z.enum(REVIEWS) });

/** Says that an item is still right, approves it, puts it away or brings it back. */
export async function POST(req: NextRequest, ctx: Ctx) {
  try {
    const { ws, user } = await requireApi({ admin: true });
    const { version, review } = await readBody(req, Body);
    const { terms: _t, ...row } = await reviewKnowledge(ws, (await ctx.params).id, version, review, user.id);
    return NextResponse.json(row);
  } catch (err) {
    return apiError(err);
  }
}
