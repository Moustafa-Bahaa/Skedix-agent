import { NextResponse } from "next/server";
import { env } from "@/lib/env";
import { reportQueue } from "@/lib/queue";

export const runtime = "nodejs";

/** "Generate now" button: queues a report; the worker writes it. */
export async function POST() {
  await reportQueue().add("manual", { brandId: env().BRAND_ID }, { removeOnComplete: 50, removeOnFail: 50 });
  return NextResponse.json({ queued: true });
}
