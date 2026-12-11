import { after, NextResponse } from "next/server";
import { generateWeeklyReport } from "@/lib/agent";
import { env } from "@/lib/env";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** "Generate now" button: answers at once, then writes the report. */
export async function POST() {
  const brandId = env().BRAND_ID;
  after(async () => {
    try {
      await generateWeeklyReport(brandId);
    } catch (err) {
      console.error("[report] manual report failed:", (err as Error).message);
    }
  });
  return NextResponse.json({ queued: true });
}
