import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { draftCaptions } from "@/lib/ai/caption";
import { apiError, requireApi } from "@/lib/auth";
import { brandOf } from "@/lib/brand";
import { saveCaptionDraft } from "@/lib/db";
import { requireAi } from "@/lib/processing-mode";
import { limitRate } from "@/lib/rate-limit";
import { traced } from "@/lib/route";

export const runtime = "nodejs";
export const maxDuration = 60;

const Body = z.object({
  topic: z.string().min(3).max(500),
  details: z.string().max(2000).optional(),
  format: z.enum(["reel", "post", "carousel"]).optional(),
  variants: z.number().int().min(1).max(3).optional(),
});

export const POST = traced("captions", async (req: NextRequest) => {
  try {
    const { ws } = await requireApi();
    const parsed = Body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: "Bad request", code: "invalid_request" }, { status: 400 });
    requireAi();
    await limitRate("captions", ws.id);
    const { data, model } = await draftCaptions(brandOf(ws), parsed.data);
    const saved = await saveCaptionDraft(ws, parsed.data, data, model);
    return NextResponse.json({ id: saved.id, ...data });
  } catch (err) {
    return apiError(err);
  }
});
