import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { joinWaitlist } from "@/lib/db";
import { limitRate, visitor } from "@/lib/rate-limit";
import { traced } from "@/lib/route";
import { AppError } from "@/shared/errors";
import { log } from "@/shared/log";

export const runtime = "nodejs";

const Body = z.object({
  email: z.string().trim().toLowerCase().email().max(200),
  page: z.string().trim().max(300).optional(),
  business: z.string().trim().max(60).optional(),
  // Honeypot: people never see this field, bots fill it.
  website: z.string().max(0).optional(),
});

/** Public: the waitlist form on the home page. */
export const POST = traced("waitlist", async (req: NextRequest) => {
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "اكتب إيميل صحيح", code: "invalid_email" }, { status: 400 });
  const { email, page, business } = parsed.data;
  try {
    await limitRate("waitlist", visitor(req));
    const added = await joinWaitlist({ email, page: page || null, business: business || null });
    return NextResponse.json({ ok: true, already: !added });
  } catch (err) {
    if (err instanceof AppError) return NextResponse.json({ error: err.message, code: err.errorCode }, { status: err.status });
    log.error("[waitlist]", err);
    return NextResponse.json({ error: "حصلت مشكلة، جرّب تاني بعد شوية", code: "internal" }, { status: 500 });
  }
});
