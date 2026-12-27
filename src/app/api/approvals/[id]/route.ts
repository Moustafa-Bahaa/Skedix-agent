import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { apiError, readBody, requireApi } from "@/lib/auth";
import { approve, cancel, reject } from "@/modules/approvals/decisions";

export const runtime = "nodejs";
export const maxDuration = 60;

const note = z.string().trim().max(500).nullable().default(null);
const Body = z.discriminatedUnion("decision", [
  /** The fingerprint of the request as the person saw it. */
  z.strictObject({ decision: z.literal("approve"), fingerprint: z.string().regex(/^[0-9a-f]{64}$/) }),
  z.strictObject({ decision: z.literal("reject"), note }),
  z.strictObject({ decision: z.literal("cancel"), note }),
]);

/** Decides one request. Approving carries it out at once; the answer says how that ended. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { ws, user, role } = await requireApi();
    const { id } = await ctx.params;
    const b = await readBody(req, Body);
    const by = { id: user.id, role };
    if (b.decision === "approve") return NextResponse.json(await approve(ws, id, b.fingerprint, by));
    return NextResponse.json(await (b.decision === "reject" ? reject : cancel)(ws, id, b.note, by));
  } catch (err) {
    return apiError(err);
  }
}
