import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { apiError, requireApi } from "@/lib/auth";
import { requireAi } from "@/lib/processing-mode";
import { limitRate } from "@/lib/rate-limit";
import { traced } from "@/lib/route";
import { assist } from "@/modules/copilot/assist";
import { hideSpam, markSpam, redraft, reopenConversation, sendOwnerReply, setConversationDone, settleUnknownSend } from "@/modules/approvals/owner-actions";
import { assign, markRead } from "@/modules/inbox/team";

export const runtime = "nodejs";
export const maxDuration = 60;

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("reply"), text: z.string().min(1).max(2000), draftId: z.string().uuid().optional() }),
  z.object({ action: z.literal("done") }),
  z.object({ action: z.literal("hide") }),
  z.object({ action: z.literal("redraft") }),
  z.object({ action: z.literal("spam") }),
  z.object({ action: z.literal("reopen") }),
  z.object({ action: z.literal("assign"), to: z.uuid().nullable() }),
  z.object({ action: z.literal("read"), upTo: z.iso.datetime({ offset: true }).nullable() }),
  z.object({ action: z.literal("assist") }),
  z.object({ action: z.literal("settle"), how: z.enum(["check", "was_sent", "not_sent"]) }),
]);

export const POST = traced("conversation", async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
  try {
    const { ws, user, role } = await requireApi();
    const { id } = await ctx.params;
    const parsed = Body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: "Bad request", code: "invalid_request" }, { status: 400 });
    const b = parsed.data;
    if (b.action === "assist" || b.action === "redraft") {
      requireAi();
      await limitRate(b.action, ws.id);
    }
    if (b.action === "reply") {
      const r = await sendOwnerReply(ws, id, b.text, b.draftId, user.id, role);
      return NextResponse.json(r, { status: "pending" in r ? 202 : 200 }); // 202: nothing was sent, an admin decides
    }
    if (b.action === "settle") return NextResponse.json(await settleUnknownSend(ws, id, b.how, user.id));
    if (b.action === "assist") return NextResponse.json(await assist(ws, id, user.id));
    if (b.action === "assign") await assign(ws, id, b.to, user.id);
    if (b.action === "read") await markRead(ws, id, b.upTo);
    if (b.action === "done") await setConversationDone(ws, id);
    if (b.action === "hide") await hideSpam(ws, id, user.id);
    if (b.action === "redraft") return NextResponse.json(await redraft(ws, id));
    if (b.action === "spam") await markSpam(ws, id);
    if (b.action === "reopen") await reopenConversation(ws, id);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return apiError(err);
  }
});
