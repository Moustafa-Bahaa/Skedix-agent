import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/** For the host's health check. Touches nothing else, so it costs no Redis commands. */
export function GET() {
  return NextResponse.json({ ok: true });
}
