import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { draftCaptions } from "@/lib/ai/caption";
import { loadBrand } from "@/lib/brand";
import { saveCaptionDraft } from "@/lib/db";
import { env } from "@/lib/env";

export const runtime = "nodejs";
export const maxDuration = 60;

const Body = z.object({
  topic: z.string().min(3).max(500),
  details: z.string().max(2000).optional(),
  format: z.enum(["reel", "post", "carousel"]).optional(),
  variants: z.number().int().min(1).max(3).optional(),
});

export async function POST(req: NextRequest) {
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Bad request" }, { status: 400 });
  try {
    const brandId = env().BRAND_ID;
    const { data, model } = await draftCaptions(loadBrand(brandId), parsed.data);
    const saved = await saveCaptionDraft(brandId, parsed.data, data, model);
    return NextResponse.json({ id: saved.id, ...data });
  } catch (err) {
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}
