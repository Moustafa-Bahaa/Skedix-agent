import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { apiError, requireApi } from "@/lib/auth";
import { importPhase1 } from "@/lib/db";
import { AppError } from "@/shared/errors";

export const runtime = "nodejs";
export const maxDuration = 60;

const Body = z.object({ brandId: z.string().regex(/^[a-z0-9-]+$/) });

/** Copies the comments saved by the first version (one page per deploy) into this workspace. */
export async function POST(req: NextRequest) {
  try {
    const { ws } = await requireApi({ admin: true });
    const parsed = Body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: "Bad request", code: "invalid_request" }, { status: 400 });
    // Those comments carry a brand name, not a workspace id: only the workspace of that name may take them.
    if (parsed.data.brandId !== ws.slug) throw new AppError(403, "الكومنتات دي مش تبع مساحة العمل دي");
    return NextResponse.json({ imported: await importPhase1(ws.id, parsed.data.brandId) });
  } catch (err) {
    return apiError(err);
  }
}
