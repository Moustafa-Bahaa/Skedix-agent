import { NextResponse } from "next/server";
import { apiError, requireApi } from "@/lib/auth";
import { traced } from "@/lib/route";
import { refreshFromPlatform } from "@/modules/jobs/refresh";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** Like the scheduler's own route: a job that was taken must get to its end. */
export const maxDuration = 300;

/** The open inbox asks whether new comments are being read. They almost always are, by the scheduler, and then this ends at once. */
export const POST = traced("inbox", async () => {
  try {
    const { ws } = await requireApi();
    return NextResponse.json(await refreshFromPlatform(ws));
  } catch (err) {
    return apiError(err);
  }
});
