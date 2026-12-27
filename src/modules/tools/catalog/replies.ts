import { z } from "zod";
import { insertDraft, updateDraft } from "@/lib/db";
import { autoKey, sendOnce } from "@/lib/outbound";
import { isGone } from "@/shared/errors";
import type { Platform } from "@/shared/types";
import { maySendReply } from "../reply-policy";
import type { ToolScope } from "../scope";
import { defineTool, type Done } from "../tool";

/**
 * Tools that answer a person where others can see it. One tool per place, one way of
 * sending: through lib/outbound.ts, once, and only past the policy gate.
 */

const Sent = z.discriminatedUnion("status", [
  /** unknown: it may have arrived. superseded: the owner got there first. gone: deleted on the platform. */
  z.object({ status: z.enum(["sent", "unknown", "superseded", "gone"]) }),
  /** Not sent: a draft waits instead. */
  z.object({ status: z.literal("held"), draftId: z.string(), reason: z.string() }),
]);

function replyTool<const N extends string>(name: N, description: string, fits: (s: ToolScope) => boolean) {
  return defineTool({
    name,
    description: `${description} Only the owner's approved words go out, and only while automatic replies are on.`,
    input: z.strictObject({ text: z.string().min(1).max(8000) }),
    output: Sent,
    permissions: ["reply:send"],
    risk: "high",
    approval: "unless_policy_allows",
    unfit: (s) => (fits(s) ? null : `this is a ${s.channel.platform} ${s.conv.kind}`),
    policy: (s, { text }) => maySendReply(s, text),
    run: (s, { text }) => send(s, text),
  });
}

const comment = (platform: Platform) => (s: ToolScope) => s.conv.kind === "comment" && s.channel.platform === platform;

export const replyToFacebookComment = replyTool("reply_to_facebook_comment", "Answers a Facebook comment in public.", comment("facebook"));
export const replyToInstagramComment = replyTool("reply_to_instagram_comment", "Answers an Instagram comment in public.", comment("instagram"));
export const replyToPrivateMessage = replyTool("reply_to_private_message", "Answers a private message on Facebook or Instagram.", (s) => s.conv.kind === "message");

async function send({ ws, channel, conv, msg, ownerActed }: ToolScope, text: string): Promise<Done<z.infer<typeof Sent>>> {
  const draft = await insertDraft({ conversation_id: conv.id, message_id: msg.id, text, model: "approved-text", confidence: 1 });
  const drop = () => updateDraft(draft.id, { status: "rejected", decided_at: new Date().toISOString() });
  try {
    const out = await sendOnce({
      ws, channel, conv, target: msg, kind: "auto_reply", key: autoKey(msg.id), text, draftId: draft.id,
      stillWanted: async () => !(await ownerActed()),
    });
    if (out.status === "sent" || out.status === "unknown") return { output: { status: out.status }, detail: out.status };
    if (out.status === "superseded" || (await ownerActed())) {
      await drop();
      return { output: { status: "superseded" }, detail: "superseded" };
    }
    return {
      output: { status: "held", draftId: draft.id, reason: "another reply is unsettled, or this was answered automatically before" },
      detail: `held: ${out.status}`,
    };
  } catch (err) {
    if (conv.kind !== "comment" || !isGone(err)) throw err;
    await drop();
    return { output: { status: "gone" }, detail: "deleted on the platform" };
  }
}
