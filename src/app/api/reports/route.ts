import { after, NextResponse } from "next/server";
import { apiError, requireApi } from "@/lib/auth";
import { requireAi } from "@/lib/processing-mode";
import { limitRate } from "@/lib/rate-limit";
import { traced } from "@/lib/route";
import { generateWeeklyReport } from "@/modules/analytics/weekly-report";
import { log } from "@/shared/log";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** "Generate now" button: answers at once, then writes the report. */
export const POST = traced("report", async () => {
  try {
    const { ws } = await requireApi();
    requireAi();
    await limitRate("report", ws.id);
    after(async () => {
      try {
        await generateWeeklyReport(ws);
      } catch (err) {
        log.error(`[report] manual report for ${ws.slug} failed:`, err);
      }
    });
    return NextResponse.json({ queued: true });
  } catch (err) {
    return apiError(err);
  }
});
