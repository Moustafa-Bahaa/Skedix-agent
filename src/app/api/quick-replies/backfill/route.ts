import { NextResponse } from "next/server";
import { backfillQuickReplies } from "@/lib/agent";
import { apiError, requireApi } from "@/lib/auth";

export const runtime = "nodejs";
export const maxDuration = 60;

/** Sends the quick replies to comments from the last day that were closed before the rule existed. */
export async function POST() {
  try {
    const { ws } = await requireApi({ admin: true });
    return NextResponse.json(await backfillQuickReplies(ws));
  } catch (err) {
    return apiError(err);
  }
}
