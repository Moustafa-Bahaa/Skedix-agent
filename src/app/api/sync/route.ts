import { NextResponse } from "next/server";
import { apiError, requireApi } from "@/lib/auth";
import { traced } from "@/lib/route";
import { syncWorkspace } from "@/lib/sync";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Reads new comments for the signed-in user's current workspace. Called by the open inbox. */
export const POST = traced("inbox", async () => {
  try {
    const { ws } = await requireApi();
    const results = await syncWorkspace(ws);
    return NextResponse.json({ results, handled: results.reduce((n, r) => n + r.handled, 0) });
  } catch (err) {
    return apiError(err);
  }
});
