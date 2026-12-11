import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { draftWeeklyPlan } from "@/lib/ai/weekly-plan";
import { loadBrand } from "@/lib/brand";
import { saveWeeklyPlan } from "@/lib/db";
import { env } from "@/lib/env";
import { getRecentPosts } from "@/lib/meta/graph";

export const runtime = "nodejs";
export const maxDuration = 60;

const Body = z.object({ ideas: z.string().max(2000).optional() });

export async function POST(req: NextRequest) {
  const parsed = Body.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: "Bad request" }, { status: 400 });
  try {
    const brandId = env().BRAND_ID;
    const posts = await getRecentPosts(30);
    const { data, model } = await draftWeeklyPlan(loadBrand(brandId), posts, parsed.data.ideas);
    const saved = await saveWeeklyPlan(brandId, data, model);
    return NextResponse.json({ id: saved.id, ...data });
  } catch (err) {
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}
