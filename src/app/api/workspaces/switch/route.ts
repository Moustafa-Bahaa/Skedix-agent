import { NextResponse, type NextRequest } from "next/server";
import { apiError, currentUser, WORKSPACE_COOKIE } from "@/lib/auth";
import { memberRole } from "@/lib/db";
import { AppError } from "@/shared/errors";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  try {
    const user = await currentUser();
    if (!user) throw new AppError(401, "Sign in first", "sign_in_required");
    const { id } = ((await req.json().catch(() => ({}))) ?? {}) as { id?: string };
    if (!id || !(await memberRole(id, user.id))) throw new AppError(403, "Not a member of this workspace", "not_a_member");
    const res = NextResponse.json({ ok: true });
    res.cookies.set(WORKSPACE_COOKIE, id, { httpOnly: true, sameSite: "lax", secure: true, path: "/", maxAge: 31536000 });
    return res;
  } catch (err) {
    return apiError(err);
  }
}
