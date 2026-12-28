import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { apiError, requireApi } from "@/lib/auth";
import { findConversation } from "@/lib/db";
import { CommentGoneError, markSpam, sendOwnerReply, setConversationDone } from "@/modules/approvals/owner-actions";
import { personalizeReply } from "@/modules/conversations/rules";
import { type ErrorCode, type ErrorParams, publicError } from "@/shared/errors";

export const runtime = "nodejs";
export const maxDuration = 60;

const BULK_MAX = 30;
/** Pause between replies, so Meta doesn't read a burst of identical replies as spam. */
const GAP_MS = 1200;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("reply"), ids: z.array(z.string().uuid()).min(1).max(BULK_MAX), text: z.string().min(1).max(2000) }),
  z.object({ action: z.literal("done"), ids: z.array(z.string().uuid()).min(1).max(200) }),
  z.object({ action: z.literal("spam"), ids: z.array(z.string().uuid()).min(1).max(200) }),
]);

function said(err: unknown) {
  const { message, code, params } = publicError(err, "bulk");
  return { error: message, code, params };
}

/** Replies to, or closes, several conversations at once. Each one is handled on its own; failures are reported. */
export async function POST(req: NextRequest) {
  try {
    const { ws, user, role } = await requireApi();
    const parsed = Body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: "Bad request", code: "invalid_request" }, { status: 400 });
    const b = parsed.data;
    const deadline = Date.now() + 50_000;
    const done: string[] = [];
    /** Not sent: each waits for an admin, as one reply would. */
    const pending: string[] = [];
    const failed: { id: string; error: string; code: ErrorCode; params?: ErrorParams }[] = [];
    const gone: string[] = [];
    const left: string[] = [];

    for (const [i, id] of b.ids.entries()) {
      if (Date.now() > deadline) {
        left.push(...b.ids.slice(i));
        break;
      }
      try {
        if (b.action === "done") await setConversationDone(ws, id);
        else if (b.action === "spam") await markSpam(ws, id);
        else {
          if (done.length || failed.length) await sleep(GAP_MS);
          const conv = await findConversation(ws.id, id);
          const r = await sendOwnerReply(ws, id, personalizeReply(b.text, conv?.contact_name ?? null), undefined, user.id, role);
          if ("pending" in r) {
            pending.push(id);
            continue;
          }
        }
        done.push(id);
      } catch (err) {
        if (err instanceof CommentGoneError) {
          gone.push(id);
          continue;
        }
        failed.push({ id, ...said(err) });
      }
    }
    return NextResponse.json({ done, pending, failed, left, gone });
  } catch (err) {
    return apiError(err);
  }
}
