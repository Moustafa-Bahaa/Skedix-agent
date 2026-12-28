import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { apiError, currentUser, WORKSPACE_COOKIE } from "@/lib/auth";
import { seedBrand } from "@/lib/brand";
import { createWorkspace, listMyWorkspaces, slugTaken } from "@/lib/db";
import { limitRate } from "@/lib/rate-limit";
import { mayStart } from "@/lib/signups";
import { AppError } from "@/shared/errors";

export const runtime = "nodejs";

const Body = z.object({
  name: z.string().trim().min(2).max(60),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9-]{2,40}$/, "الاسم المختصر: حروف إنجليزي صغيرة وأرقام وشرطة بس"),
});

/** Creates a workspace (one client) owned by the signed-in person, and switches to it. */
export async function POST(req: NextRequest) {
  try {
    const user = await currentUser();
    if (!user) throw new AppError(401, "Sign in first", "sign_in_required");
    if (!mayStart(user, (await listMyWorkspaces(user.id)).length)) throw new AppError(403, "التسجيل مقفول دلوقتي لحد الإطلاق.", "signups_closed");
    const parsed = Body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Bad request", code: parsed.error.issues[0]?.path[0] === "slug" ? "slug_invalid" : "invalid_request" }, { status: 400 });
    const { name, slug } = parsed.data;
    await limitRate("workspace", user.id);
    if (await slugTaken(slug)) return NextResponse.json({ error: "الاسم المختصر ده مستخدم، جرب واحد تاني", code: "slug_taken" }, { status: 409 });
    const ws = await createWorkspace({ name, slug, brand: seedBrand(slug, name), ownerId: user.id });
    const res = NextResponse.json({ id: ws.id });
    res.cookies.set(WORKSPACE_COOKIE, ws.id, { httpOnly: true, sameSite: "lax", secure: true, path: "/", maxAge: 31536000 });
    return res;
  } catch (err) {
    return apiError(err);
  }
}
