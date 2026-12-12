import { NextResponse, type NextRequest } from "next/server";
import { isCronAuthorized } from "@/lib/cron-auth";
import { env } from "@/lib/env";
import { syncAll } from "@/lib/sync";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Reads new comments on every connected channel (see lib/sync.ts).
 * Called every minute by a scheduler with "Authorization: Bearer <CRON_SECRET>".
 */
export async function GET(req: NextRequest) {
  if (!isCronAuthorized(req.headers.get("authorization"), env().CRON_SECRET)) {
    return new NextResponse("Unauthorized", { status: 401 });
  }
  const out = await syncAll();
  console.log("[cron] sync", JSON.stringify(out));
  return NextResponse.json(out);
}
