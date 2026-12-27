import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { apiError, readBody, requireApi } from "@/lib/auth";
import { cancelJob, retryJob } from "@/modules/jobs/manage";

export const runtime = "nodejs";

const Body = z.strictObject({ action: z.enum(["retry", "cancel"]) });

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { ws, user } = await requireApi({ admin: true });
    const { action } = await readBody(req, Body);
    return NextResponse.json(await (action === "retry" ? retryJob : cancelJob)(ws, (await ctx.params).id, user.id));
  } catch (err) {
    return apiError(err);
  }
}
