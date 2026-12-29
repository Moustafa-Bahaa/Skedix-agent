import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { draftWeeklyPlan } from "@/lib/ai/weekly-plan";
import { apiError, requireApi } from "@/lib/auth";
import { brandOf } from "@/lib/brand";
import { listChannels, saveWeeklyPlan } from "@/lib/db";
import { requireAi } from "@/lib/processing-mode";
import { limitRate } from "@/lib/rate-limit";
import { traced } from "@/lib/route";
import { getRecentPosts } from "@/modules/integrations";

export const runtime = "nodejs";
export const maxDuration = 60;

const Body = z.object({ ideas: z.string().max(2000).optional() });

export const POST = traced("plan", async (req: NextRequest) => {
  try {
    const { ws } = await requireApi();
    const parsed = Body.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) return NextResponse.json({ error: "Bad request", code: "invalid_request" }, { status: 400 });
    requireAi();
    await limitRate("plan", ws.id);
    const posts = await getRecentPosts(await listChannels(ws.id), 30);
    const { data, model } = await draftWeeklyPlan(brandOf(ws), posts, parsed.data.ideas);
    const saved = await saveWeeklyPlan(ws, data, model);
    return NextResponse.json({ id: saved.id, ...data });
  } catch (err) {
    return apiError(err);
  }
});
