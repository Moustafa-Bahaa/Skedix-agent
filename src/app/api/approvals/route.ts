import { NextResponse } from "next/server";
import { env } from "@/lib/env";
import { listInbox } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(await listInbox(env().BRAND_ID));
}
