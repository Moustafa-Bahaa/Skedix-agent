import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { joinWaitlist } from "@/lib/db";

export const runtime = "nodejs";

const Body = z.object({
  email: z.string().trim().toLowerCase().email().max(200),
  page: z.string().trim().max(300).optional(),
  business: z.string().trim().max(60).optional(),
  // Honeypot: people never see this field, bots fill it.
  website: z.string().max(0).optional(),
});

/** Public: the waitlist form on the home page. */
export async function POST(req: NextRequest) {
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "اكتب إيميل صحيح" }, { status: 400 });
  const { email, page, business } = parsed.data;
  try {
    const added = await joinWaitlist({ email, page: page || null, business: business || null });
    return NextResponse.json({ ok: true, already: !added });
  } catch (err) {
    console.error("[waitlist]", err);
    return NextResponse.json({ error: "حصلت مشكلة، جرّب تاني بعد شوية" }, { status: 500 });
  }
}
