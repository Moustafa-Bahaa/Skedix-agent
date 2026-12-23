import { after, NextResponse } from "next/server";
import { apiError, requireApi } from "@/lib/auth";
import { generateWeeklyReport } from "@/modules/analytics/weekly-report";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** "Generate now" button: answers at once, then writes the report. */
export async function POST() {
  try {
    const { ws } = await requireApi();
    after(async () => {
      try {
        await generateWeeklyReport(ws);
      } catch (err) {
        console.error(`[report] manual report for ${ws.slug} failed:`, (err as Error).message);
      }
    });
    return NextResponse.json({ queued: true });
  } catch (err) {
    return apiError(err);
  }
}
