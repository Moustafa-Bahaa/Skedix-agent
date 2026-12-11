import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { dismissComment, rejectReply, sendApprovedReply } from "@/lib/agent";

export const runtime = "nodejs";

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("approve"), text: z.string().max(2000).optional() }),
  z.object({ action: z.literal("reject") }),
  z.object({ action: z.literal("dismiss") }), // id is a comment id
]);

/** id = reply draft id (approve / reject) or comment id (dismiss). */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Bad request" }, { status: 400 });

  try {
    const b = parsed.data;
    if (b.action === "approve") return NextResponse.json(await sendApprovedReply(id, b.text));
    if (b.action === "reject") await rejectReply(id);
    if (b.action === "dismiss") await dismissComment(id);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}
