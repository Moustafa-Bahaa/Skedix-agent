import { NextResponse, type NextRequest } from "next/server";
import { apiError, requireApi } from "@/lib/auth";
import { inboxPage, inboxQuery, placeOf } from "@/modules/inbox/list";
import { AppError } from "@/shared/errors";

export const runtime = "nodejs";

/** Older conversations of the inbox: the same filters as the screen's address, and `after` for where to go on. */
export async function GET(req: NextRequest) {
  try {
    const { ws, user } = await requireApi();
    const p = req.nextUrl.searchParams;
    const after = placeOf(p.get("after"));
    if (!after) throw new AppError(400, "after: missing or not a place in the list", "invalid_request");
    return NextResponse.json(await inboxPage(ws, user.id, inboxQuery({ p: p.get("p"), k: p.get("k"), t: p.get("t"), f: p.get("f"), q: p.get("q") }), after));
  } catch (err) {
    return apiError(err);
  }
}
